import { oauthStates } from "@adcontrol/database";
import { AppError, ERROR_CODES } from "@adcontrol/shared";
import { and, eq, isNull } from "drizzle-orm";
import type { AppContext } from "../context";
import { pkceChallenge, randomToken, sha256 } from "../crypto/tokens";

const STATE_TTL_MINUTES = 15;

export async function createOAuthState(ctx: Pick<AppContext, "db">, input: { platform: "meta" | "google"; userId: string; redirectAfter?: string; pkce?: boolean }) {
  const state = randomToken(32);
  const codeVerifier = input.pkce ? randomToken(48) : null;
  await ctx.db.insert(oauthStates).values({
    stateHash: sha256(state),
    platform: input.platform,
    userId: input.userId,
    codeVerifier,
    redirectAfter: input.redirectAfter ?? null,
    expiresAt: new Date(Date.now() + STATE_TTL_MINUTES * 60_000),
  });
  return { state, codeVerifier, codeChallenge: codeVerifier ? pkceChallenge(codeVerifier) : null };
}

/** Validates and consumes (one-time) an OAuth state value. */
export async function consumeOAuthState(ctx: Pick<AppContext, "db">, platform: "meta" | "google", state: string | undefined, expectedUserId?: string) {
  if (!state || state.length < 20) throw new AppError(ERROR_CODES.CSRF, "Missing OAuth state", 400);
  const [row] = await ctx.db
    .update(oauthStates)
    .set({ consumedAt: new Date() })
    .where(and(eq(oauthStates.stateHash, sha256(state)), isNull(oauthStates.consumedAt)))
    .returning();
  if (!row) throw new AppError(ERROR_CODES.CSRF, "Invalid or already used OAuth state", 400);
  if (row.platform !== platform) throw new AppError(ERROR_CODES.CSRF, "OAuth state platform mismatch", 400);
  if (row.expiresAt < new Date()) throw new AppError(ERROR_CODES.CSRF, "OAuth state expired — start the connection again", 400);
  if (expectedUserId && row.userId !== expectedUserId) throw new AppError(ERROR_CODES.CSRF, "OAuth state belongs to a different session", 400);
  return { userId: row.userId, codeVerifier: row.codeVerifier, redirectAfter: row.redirectAfter };
}
