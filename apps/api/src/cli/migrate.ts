/**
 * Applies database migrations (and the idempotent seed) for deployments that ship the bundled API only.
 *   node dist/cli/migrate.js [--seed]
 * Migrations are read from MIGRATIONS_DIR, or the repository's packages/database/migrations.
 */
import { seed } from "@adcontrol/database/seed";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

function migrationsDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    process.env.MIGRATIONS_DIR,
    path.resolve(process.cwd(), "packages/database/migrations"),
    path.resolve(process.cwd(), "../../packages/database/migrations"),
    path.resolve(here, "../../../../packages/database/migrations"),
    path.resolve(here, "../../../packages/database/migrations"),
  ].filter((p): p is string => Boolean(p));
  const found = candidates.find((p) => existsSync(path.join(p, "meta", "_journal.json")));
  if (!found) throw new Error(`Migrations folder not found. Set MIGRATIONS_DIR. Tried:\n  ${candidates.join("\n  ")}`);
  return found;
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const dir = migrationsDir();
    await migrate(drizzle(sql), { migrationsFolder: dir });
    console.log(`✔ migrations applied from ${dir}`);
  } finally {
    await sql.end({ timeout: 5 });
  }
  if (process.argv.includes("--seed")) await seed(url);
}

main().catch((err) => {
  console.error(`✖ migration failed: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
