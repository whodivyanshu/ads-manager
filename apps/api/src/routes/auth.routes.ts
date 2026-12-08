import { audit, auth, hashPassword, type AppContext } from "@adcontrol/core";
import { sessions, users } from "@adcontrol/database";
import { AppError, ERROR_CODES, notFound } from "@adcontrol/shared";
import { changePasswordSchema, loginSchema, passwordSchema, setupSchema } from "@adcontrol/validation";
import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { clearSessionCookie, setSessionCookie } from "../lib/auth";
import { actorOf, idParam, ok, parse } from "../lib/http";

const LOGIN_LIMIT = { max: 10, timeWindow: "1 minute" };

export async function authRoutes(app: FastifyInstance, ctx: AppContext) {
  async function startSession(req: FastifyRequest, reply: Parameters<typeof setSessionCookie>[1], user: auth.SessionUser) {
    const s = await auth.createSession(ctx, user.id, { ip: req.ip, userAgent: req.headers["user-agent"] ?? null, ttlHours: ctx.env.SESSION_TTL_HOURS });
    setSessionCookie(ctx, reply, s.token, s.expiresAt);
    return { user, csrfToken: s.csrfToken, expiresAt: s.expiresAt };
  }

  app.get("/auth/setup-status", { config: { public: true } }, async () => ok({ needsSetup: (await auth.countUsers(ctx)) === 0 }));

  /** First-run: creates the owner account. Only possible while no user exists. */
  app.post("/auth/setup", { config: { public: true, rateLimit: LOGIN_LIMIT } }, async (req, reply) => {
    const input = parse(setupSchema, req.body);
    const lock = await ctx.redis.set("adcontrol:lock:setup", "1", "EX", 30, "NX");
    if (!lock) throw new AppError(ERROR_CODES.CONFLICT, "Setup is already in progress", 409);
    try {
      if ((await auth.countUsers(ctx)) > 0) throw new AppError(ERROR_CODES.CONFLICT, "Setup has already been completed — sign in instead", 409);
      const user = await auth.createUser(ctx, { ...input, role: "owner" });
      await audit.recordAudit(ctx, { type: "user", userId: user.id, label: user.email, ip: req.ip }, { resourceType: "user", resourceId: user.id, resourceName: user.email, action: "setup_owner", result: "success" });
      return ok(await startSession(req, reply, user));
    } finally {
      await ctx.redis.del("adcontrol:lock:setup");
    }
  });

  app.post("/auth/login", { config: { public: true, rateLimit: LOGIN_LIMIT } }, async (req, reply) => {
    const input = parse(loginSchema, req.body);
    try {
      const user = await auth.authenticate(ctx, input.email, input.password);
      await audit.recordAudit(ctx, { type: "user", userId: user.id, label: user.email, ip: req.ip }, { resourceType: "session", action: "login", result: "success" });
      return ok(await startSession(req, reply, user));
    } catch (err) {
      await audit.recordAudit(ctx, { type: "system", label: "auth", ip: req.ip }, { resourceType: "session", resourceName: input.email, action: "login", result: "failure", error: err instanceof Error ? err.message : "failed" });
      throw err;
    }
  });

  app.post("/auth/logout", { config: { role: "viewer" } }, async (req, reply) => {
    if (req.auth) await auth.revokeSession(ctx, req.auth.sessionId);
    clearSessionCookie(ctx, reply);
    return ok({ signedOut: true });
  });

  app.get("/auth/me", { config: { public: true } }, async (req) => {
    if (!req.auth) throw new AppError(ERROR_CODES.UNAUTHENTICATED, "Not signed in", 401);
    return ok({ user: req.auth.user, csrfToken: req.auth.csrfToken, expiresAt: req.auth.expiresAt });
  });

  app.post("/auth/password", { config: { role: "viewer", rateLimit: LOGIN_LIMIT } }, async (req, reply) => {
    const input = parse(changePasswordSchema, req.body);
    const user = req.auth!.user;
    await auth.changePassword(ctx, user.id, input.currentPassword, input.newPassword);
    await audit.recordAudit(ctx, actorOf(req), { resourceType: "user", resourceId: user.id, resourceName: user.email, action: "change_password", result: "success" });
    // Every session was revoked; issue a fresh one for this browser.
    return ok(await startSession(req, reply, user));
  });

  // ------------------------------ user management (owner) ------------------------------
  const roleSchema = z.enum(["owner", "admin", "analyst", "viewer"]);

  app.get("/users", { config: { role: "admin" } }, async () => {
    const rows = await ctx.db
      .select({ id: users.id, email: users.email, name: users.name, role: users.role, lastLoginAt: users.lastLoginAt, lockedUntil: users.lockedUntil, createdAt: users.createdAt })
      .from(users)
      .orderBy(asc(users.createdAt));
    return ok(rows);
  });

  app.post("/users", { config: { role: "owner" } }, async (req) => {
    const input = parse(z.object({ email: z.email().max(254), name: z.string().trim().min(1).max(120), password: passwordSchema, role: roleSchema }), req.body);
    const user = await auth.createUser(ctx, input);
    await audit.recordAudit(ctx, actorOf(req), { resourceType: "user", resourceId: user.id, resourceName: user.email, action: "create", result: "success", newValues: { role: user.role } });
    return ok(user);
  });

  app.patch("/users/:id", { config: { role: "owner" } }, async (req) => {
    const id = idParam(req);
    const input = parse(z.object({ role: roleSchema.optional(), name: z.string().trim().min(1).max(120).optional(), password: passwordSchema.optional() }), req.body);
    const [existing] = await ctx.db.select().from(users).where(eq(users.id, id)).limit(1);
    if (!existing) throw notFound("User");
    if (input.role && input.role !== "owner" && existing.role === "owner") {
      const [{ n }] = (await ctx.db.select({ n: sql<number>`count(*)::int` }).from(users).where(and(eq(users.role, "owner"), ne(users.id, id)))) as [{ n: number }];
      if (n === 0) throw new AppError(ERROR_CODES.CONFLICT, "At least one owner must remain", 409);
    }
    const patch: Partial<typeof users.$inferInsert> = {};
    if (input.role) patch.role = input.role;
    if (input.name) patch.name = input.name;
    if (input.password) {
      patch.passwordHash = await hashPassword(input.password);
      patch.failedLoginCount = 0;
      patch.lockedUntil = null;
    }
    await ctx.db.update(users).set(patch).where(eq(users.id, id));
    if (input.password || input.role) {
      await ctx.db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, id), isNull(sessions.revokedAt)));
    }
    await audit.recordAudit(ctx, actorOf(req), {
      resourceType: "user",
      resourceId: id,
      resourceName: existing.email,
      action: "update",
      result: "success",
      previousValues: { role: existing.role, name: existing.name },
      newValues: { role: input.role, name: input.name, passwordReset: Boolean(input.password) },
    });
    return ok({ id, ...patch, passwordHash: undefined });
  });

  app.delete("/users/:id", { config: { role: "owner" } }, async (req) => {
    const id = idParam(req);
    if (id === req.auth!.user.id) throw new AppError(ERROR_CODES.CONFLICT, "You cannot delete your own account", 409);
    const [existing] = await ctx.db.select().from(users).where(eq(users.id, id)).limit(1);
    if (!existing) throw notFound("User");
    if (existing.role === "owner") {
      const [{ n }] = (await ctx.db.select({ n: sql<number>`count(*)::int` }).from(users).where(and(eq(users.role, "owner"), ne(users.id, id)))) as [{ n: number }];
      if (n === 0) throw new AppError(ERROR_CODES.CONFLICT, "At least one owner must remain", 409);
    }
    await ctx.db.delete(users).where(eq(users.id, id));
    await audit.recordAudit(ctx, actorOf(req), { resourceType: "user", resourceId: id, resourceName: existing.email, action: "delete", result: "success" });
    return ok({ deleted: true });
  });
}
