import { sessions, users } from "@adcontrol/database";
import { AppError, ERROR_CODES } from "@adcontrol/shared";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import type { AppContext } from "../context";
import { DUMMY_PASSWORD_HASH, hashPassword, verifyPassword } from "../crypto/password";
import { randomToken, sha256 } from "../crypto/tokens";

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: string;
}

export interface AuthenticatedSession {
  sessionId: string;
  user: SessionUser;
  csrfToken: string;
  expiresAt: Date;
}

export async function countUsers(ctx: Pick<AppContext, "db">): Promise<number> {
  const [row] = (await ctx.db.select({ n: sql<number>`count(*)::int` }).from(users)) as [{ n: number }];
  return row.n;
}

export async function createUser(ctx: Pick<AppContext, "db">, input: { email: string; name: string; password: string; role?: "owner" | "admin" | "analyst" | "viewer" }) {
  const passwordHash = await hashPassword(input.password);
  const [user] = await ctx.db
    .insert(users)
    .values({ email: input.email.toLowerCase().trim(), name: input.name, passwordHash, role: input.role ?? "owner" })
    .onConflictDoNothing({ target: users.email })
    .returning({ id: users.id, email: users.email, name: users.name, role: users.role });
  if (!user) throw new AppError(ERROR_CODES.CONFLICT, "A user with this email already exists", 409);
  return user;
}

/** Verifies credentials with lockout after repeated failures. Always spends similar time for unknown users. */
export async function authenticate(ctx: Pick<AppContext, "db">, email: string, password: string): Promise<SessionUser> {
  const [user] = await ctx.db.select().from(users).where(eq(users.email, email.toLowerCase().trim())).limit(1);
  if (!user) {
    await verifyPassword(password, DUMMY_PASSWORD_HASH).catch(() => false);
    throw new AppError(ERROR_CODES.UNAUTHENTICATED, "Invalid email or password", 401);
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    throw new AppError(ERROR_CODES.RATE_LIMITED, "Too many failed attempts. Try again later.", 429);
  }
  const ok = await verifyPassword(password, user.passwordHash);
  if (!ok) {
    const failures = user.failedLoginCount + 1;
    await ctx.db
      .update(users)
      .set({
        failedLoginCount: failures >= MAX_FAILED_LOGINS ? 0 : failures,
        lockedUntil: failures >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
      })
      .where(eq(users.id, user.id));
    throw new AppError(ERROR_CODES.UNAUTHENTICATED, "Invalid email or password", 401);
  }
  await ctx.db.update(users).set({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() }).where(eq(users.id, user.id));
  return { id: user.id, email: user.email, name: user.name, role: user.role };
}

export async function createSession(
  ctx: Pick<AppContext, "db">,
  userId: string,
  meta: { ip?: string | null; userAgent?: string | null; ttlHours: number },
): Promise<{ token: string; csrfToken: string; expiresAt: Date }> {
  const token = randomToken(32);
  const csrfToken = randomToken(24);
  const expiresAt = new Date(Date.now() + meta.ttlHours * 3600_000);
  await ctx.db.insert(sessions).values({
    userId,
    tokenHash: sha256(token),
    csrfToken,
    ipAddress: meta.ip ?? null,
    userAgent: meta.userAgent?.slice(0, 500) ?? null,
    expiresAt,
  });
  return { token, csrfToken, expiresAt };
}

export async function getSession(ctx: Pick<AppContext, "db">, token: string): Promise<AuthenticatedSession | null> {
  if (!token || token.length < 20) return null;
  const rows = await ctx.db
    .select({ session: sessions, user: { id: users.id, email: users.email, name: users.name, role: users.role } })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, sha256(token)), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  if (Date.now() - row.session.lastSeenAt.getTime() > 5 * 60_000) {
    await ctx.db.update(sessions).set({ lastSeenAt: new Date() }).where(eq(sessions.id, row.session.id));
  }
  return { sessionId: row.session.id, user: row.user, csrfToken: row.session.csrfToken, expiresAt: row.session.expiresAt };
}

export async function revokeSession(ctx: Pick<AppContext, "db">, sessionId: string) {
  await ctx.db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, sessionId));
}

export async function changePassword(ctx: Pick<AppContext, "db">, userId: string, currentPassword: string, newPassword: string) {
  const [user] = await ctx.db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user || !(await verifyPassword(currentPassword, user.passwordHash))) {
    throw new AppError(ERROR_CODES.UNAUTHENTICATED, "Current password is incorrect", 401);
  }
  await ctx.db.update(users).set({ passwordHash: await hashPassword(newPassword) }).where(eq(users.id, userId));
  // Revoke every other session.
  await ctx.db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
}
