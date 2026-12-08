import type { Actor } from "@adcontrol/core";
import { AppError, ERROR_CODES } from "@adcontrol/shared";
import { analyticsFiltersSchema } from "@adcontrol/validation";
import type { FastifyRequest } from "fastify";
import type { z } from "zod";

/** Validates input with a Zod schema; failures become a 400 with per-field issues. */
export function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const r = schema.safeParse(value ?? {});
  if (!r.success) {
    throw new AppError(
      ERROR_CODES.VALIDATION,
      r.error.issues[0] ? `${r.error.issues[0].path.join(".") || "input"}: ${r.error.issues[0].message}` : "Invalid request",
      400,
      r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    );
  }
  return r.data;
}

export function ok<T>(data: T, meta?: Record<string, unknown>) {
  return meta ? { data, meta } : { data };
}

export function actorOf(req: FastifyRequest): Actor {
  const user = req.auth?.user;
  if (!user) throw new AppError(ERROR_CODES.UNAUTHENTICATED, "Sign in required", 401);
  return { type: "user", userId: user.id, label: user.email, ip: req.ip };
}

export function userIdOf(req: FastifyRequest): string {
  const id = req.auth?.user.id;
  if (!id) throw new AppError(ERROR_CODES.UNAUTHENTICATED, "Sign in required", 401);
  return id;
}

/** Global dashboard filters from a query string (date preset/range, brands, platforms, accounts, campaigns, currency). */
export function filtersOf(req: FastifyRequest) {
  return parse(analyticsFiltersSchema, req.query);
}

export function idParam(req: FastifyRequest, name = "id"): string {
  const v = (req.params as Record<string, string | undefined>)[name];
  if (!v || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) {
    throw new AppError(ERROR_CODES.VALIDATION, `Invalid ${name}`, 400);
  }
  return v;
}

export function query(req: FastifyRequest): Record<string, string | undefined> {
  return (req.query ?? {}) as Record<string, string | undefined>;
}

export const boolQuery = (v: string | undefined) => v === "1" || v === "true" || v === "yes";

export function intQuery(v: string | undefined, def: number, min: number, max: number): number {
  const n = v === undefined ? def : Number.parseInt(v, 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

/** Removes credential-bearing query parameters before a URL is logged. */
export function redactUrl(url: string): string {
  const i = url.indexOf("?");
  if (i < 0) return url;
  const params = new URLSearchParams(url.slice(i + 1));
  for (const key of [...params.keys()]) {
    if (/^(code|state|token|access_token|refresh_token|client_secret|id_token)$/i.test(key)) params.set(key, "[redacted]");
  }
  return `${url.slice(0, i)}?${params.toString()}`;
}
