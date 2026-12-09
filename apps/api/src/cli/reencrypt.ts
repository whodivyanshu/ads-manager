/**
 * Re-encrypts stored provider tokens with the current ENCRYPTION_KEY after a key rotation.
 *   node dist/cli/reencrypt.js        (production bundle)
 *   pnpm --filter @adcontrol/api secrets:reencrypt
 * Rotation: set the new key as ENCRYPTION_KEY with a new ENCRYPTION_KEY_ID, move the old one to
 * ENCRYPTION_PREVIOUS_KEYS ("oldId:oldKey"), restart, run this, then remove the old key.
 */
import { connections, createAppContext, loadEnv } from "@adcontrol/core";

async function main() {
  const ctx = createAppContext(loadEnv(), { role: "cli" });
  try {
    const { checked, reencrypted } = await connections.reencryptStoredTokens(ctx);
    console.log(`✔ checked ${checked} stored token(s); re-encrypted ${reencrypted} with key "${ctx.env.ENCRYPTION_KEY_ID}"`);
  } finally {
    await ctx.close();
  }
}

main().catch((err) => {
  console.error(`✖ ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
