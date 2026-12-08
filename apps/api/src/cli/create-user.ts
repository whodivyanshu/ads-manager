/**
 * Creates a user from the command line (e.g. a first owner on a fresh server, or a recovery account).
 *   pnpm user:create --email you@company.com --name "Your Name" --role owner
 * The password is read from ADCONTROL_NEW_PASSWORD or prompted for (never passed as an argument,
 * so it does not end up in shell history or process listings).
 */
import { auth, createAppContext, loadEnv } from "@adcontrol/core";
import { passwordSchema } from "@adcontrol/validation";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";

async function promptHidden(question: string): Promise<string> {
  if (!process.stdin.isTTY) {
    const rl = createInterface({ input: process.stdin });
    for await (const line of rl) {
      rl.close();
      return line;
    }
    return "";
  }
  process.stdout.write(question);
  return new Promise((resolve) => {
    let value = "";
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding("utf8");
    const onData = (ch: string) => {
      if (ch === "\r" || ch === "\n") {
        process.stdin.setRawMode(false);
        process.stdin.pause();
        process.stdin.off("data", onData);
        process.stdout.write("\n");
        resolve(value);
      } else if (ch === "\u0003") {
        process.exit(130);
      } else if (ch === "\u007f") {
        value = value.slice(0, -1);
      } else {
        value += ch;
      }
    };
    process.stdin.on("data", onData);
  });
}

async function main() {
  const { values } = parseArgs({
    options: { email: { type: "string" }, name: { type: "string" }, role: { type: "string", default: "owner" } },
  });
  if (!values.email || !values.name) {
    console.error('Usage: pnpm user:create --email you@company.com --name "Your Name" [--role owner|admin|analyst|viewer]');
    process.exit(1);
  }
  const role = values.role as "owner" | "admin" | "analyst" | "viewer";
  if (!["owner", "admin", "analyst", "viewer"].includes(role)) throw new Error("Invalid role");
  const password = process.env.ADCONTROL_NEW_PASSWORD ?? (await promptHidden("Password (min 12 chars, upper/lower/number): "));
  const pw = passwordSchema.safeParse(password);
  if (!pw.success) throw new Error(pw.error.issues[0]?.message ?? "Weak password");

  const env = loadEnv();
  const ctx = createAppContext(env, { role: "cli" });
  try {
    const user = await auth.createUser(ctx, { email: values.email, name: values.name, password, role });
    console.log(`✔ created ${user.role} ${user.email}`);
  } finally {
    await ctx.close();
  }
}

main().catch((err) => {
  console.error(`✖ ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
