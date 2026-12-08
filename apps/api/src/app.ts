import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import type { AppContext } from "@adcontrol/core";
import { AppError, ERROR_CODES } from "@adcontrol/shared";
import Fastify, { LogController } from "fastify";
import { randomUUID } from "node:crypto";
import { registerAuth } from "./lib/auth";
import { errorHandler } from "./lib/errors";
import { redactUrl } from "./lib/http";
import "./lib/types";
import { accountRoutes } from "./routes/accounts.routes";
import { aiRoutes } from "./routes/ai.routes";
import { analyticsRoutes } from "./routes/analytics.routes";
import { authRoutes } from "./routes/auth.routes";
import { automationRoutes } from "./routes/automation.routes";
import { creativeRoutes } from "./routes/creatives.routes";
import { manageRoutes } from "./routes/manage.routes";
import { reportRoutes } from "./routes/reports.routes";
import { systemRoutes } from "./routes/system.routes";

export interface BuildAppOptions {
  /** Disable the Redis-backed rate limiter (unit tests). */
  rateLimit?: boolean;
}

export async function buildApp(ctx: AppContext, opts: BuildAppOptions = {}) {
  const app = Fastify({
    loggerInstance: ctx.logger.child({ component: "http" }),
    // Fastify's built-in request log includes the raw URL; we log our own redacted line instead.
    logController: new LogController({ disableRequestLogging: true }),
    trustProxy: ctx.env.TRUST_PROXY,
    bodyLimit: 2 * 1024 * 1024,
    genReqId: (req) => {
      const incoming = req.headers["x-request-id"];
      return typeof incoming === "string" && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
    },
    routerOptions: { ignoreTrailingSlash: true },
  });

  app.addHook("onRequest", async (req, reply) => {
    reply.header("x-request-id", req.id);
  });
  // Request log without query-string secrets (OAuth codes/state) and without headers.
  app.addHook("onResponse", async (req, reply) => {
    const level = reply.statusCode >= 500 ? "error" : reply.statusCode >= 400 ? "warn" : "info";
    if (req.url.startsWith("/api/health")) return;
    req.log[level](
      { method: req.method, url: redactUrl(req.url), status: reply.statusCode, ms: Math.round(reply.elapsedTime), userId: req.auth?.user.id },
      "request",
    );
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        styleSrc: ["'unsafe-inline'"],
        imgSrc: ["'self'", "data:"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
        baseUri: ["'none'"],
      },
    },
    crossOriginResourcePolicy: { policy: "same-origin" },
    strictTransportSecurity: ctx.env.COOKIE_SECURE ? { maxAge: 31536000, includeSubDomains: true } : false,
  });
  await app.register(cookie);
  await app.register(multipart, {
    limits: { fileSize: ctx.env.MAX_UPLOAD_MB * 1024 * 1024, files: 1, fields: 10, fieldSize: 16 * 1024, parts: 12 },
  });
  if (opts.rateLimit !== false) {
    await app.register(rateLimit, {
      global: true,
      max: ctx.env.RATE_LIMIT_MAX,
      timeWindow: "1 minute",
      redis: ctx.redis,
      nameSpace: "adcontrol:ratelimit:",
      skipOnError: true,
      errorResponseBuilder: (_req, context) =>
        new AppError(ERROR_CODES.RATE_LIMITED, `Too many requests — try again in ${Math.ceil(context.ttl / 1000)}s`, 429),
    });
  }

  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler((req, reply) =>
    reply.status(404).send({ error: { code: ERROR_CODES.NOT_FOUND, message: `No route for ${req.method} ${req.url.split("?")[0]}`, requestId: req.id } }),
  );

  await app.register(
    async (api) => {
      registerAuth(api, ctx);
      await systemRoutes(api, ctx);
      await authRoutes(api, ctx);
      await accountRoutes(api, ctx);
      await analyticsRoutes(api, ctx);
      await manageRoutes(api, ctx);
      await creativeRoutes(api, ctx);
      await automationRoutes(api, ctx);
      await aiRoutes(api, ctx);
      await reportRoutes(api, ctx);
    },
    { prefix: "/api" },
  );

  return app;
}
