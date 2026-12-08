import type { auth } from "@adcontrol/core";

export type Role = "owner" | "admin" | "analyst" | "viewer";

export const ROLE_RANK: Record<Role, number> = { viewer: 1, analyst: 2, admin: 3, owner: 4 };

declare module "fastify" {
  interface FastifyRequest {
    auth: auth.AuthenticatedSession | null;
  }
  interface FastifyContextConfig {
    /** Route needs no session (login, setup, health, sandbox provider pages). */
    public?: boolean;
    /** Minimum role. Defaults: viewer for safe methods, admin for writes. */
    role?: Role;
  }
}
