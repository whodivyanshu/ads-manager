import { auth, safeEqual, type AppContext } from "@adcontrol/core";
import { AppError, ERROR_CODES } from "@adcontrol/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ROLE_RANK, type Role } from "./types";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function sessionCookieName(ctx: Pick<AppContext, "env">) {
  // __Host- prefix pins the cookie to this host, path=/ and Secure (browsers refuse it otherwise).
  return ctx.env.COOKIE_SECURE ? "__Host-adc_session" : "adc_session";
}

export function setSessionCookie(ctx: Pick<AppContext, "env">, reply: FastifyReply, token: string, expiresAt: Date) {
  reply.setCookie(sessionCookieName(ctx), token, {
    httpOnly: true,
    secure: ctx.env.COOKIE_SECURE,
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export function clearSessionCookie(ctx: Pick<AppContext, "env">, reply: FastifyReply) {
  reply.clearCookie(sessionCookieName(ctx), { path: "/", secure: ctx.env.COOKIE_SECURE, httpOnly: true, sameSite: "lax" });
}

function allowedOrigins(ctx: Pick<AppContext, "env">): Set<string> {
  const origins = new Set<string>();
  try {
    origins.add(new URL(ctx.env.APP_URL).origin);
  } catch {
    /* validated at startup */
  }
  return origins;
}

/**
 * Session + CSRF + role enforcement for every route.
 *  - Session: opaque random token in an HttpOnly cookie; only its SHA-256 hash is stored.
 *  - CSRF: unsafe methods must send the per-session token in `x-csrf-token` and, when the browser sends
 *    Origin, it must be the app origin (SameSite=Lax is a second layer).
 *  - Roles: viewer < analyst < admin < owner. Writes default to admin unless a route lowers it.
 */
export function registerAuth(app: FastifyInstance, ctx: AppContext) {
  const origins = allowedOrigins(ctx);
  app.decorateRequest("auth", null);

  app.addHook("preHandler", async (req: FastifyRequest) => {
    const config = req.routeOptions.config ?? {};
    const unsafe = !SAFE_METHODS.has(req.method);

    if (unsafe) {
      const origin = req.headers.origin;
      if (origin && origin !== "null" && !origins.has(origin)) {
        throw new AppError(ERROR_CODES.CSRF, "Cross-origin request rejected", 403);
      }
      if (!origin && req.headers["sec-fetch-site"] === "cross-site") {
        throw new AppError(ERROR_CODES.CSRF, "Cross-site request rejected", 403);
      }
    }

    const token = req.cookies[sessionCookieName(ctx)];
    req.auth = token ? await auth.getSession(ctx, token) : null;

    if (config.public) return;
    if (!req.auth) throw new AppError(ERROR_CODES.UNAUTHENTICATED, "Sign in required", 401);

    if (unsafe) {
      const header = req.headers["x-csrf-token"];
      if (typeof header !== "string" || !safeEqual(header, req.auth.csrfToken)) {
        throw new AppError(ERROR_CODES.CSRF, "Missing or invalid CSRF token — reload the page and try again", 403);
      }
    }

    const required: Role = config.role ?? (unsafe ? "admin" : "viewer");
    const rank = ROLE_RANK[req.auth.user.role as Role] ?? 0;
    if (rank < ROLE_RANK[required]) {
      throw new AppError(ERROR_CODES.FORBIDDEN, `This action needs the ${required} role or higher`, 403);
    }
  });
}
