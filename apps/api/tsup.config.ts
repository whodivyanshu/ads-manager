import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/server.ts", "src/cli/create-user.ts", "src/cli/migrate.ts"],
  format: ["esm"],
  platform: "node",
  target: "node22",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  splitting: false,
  // Bundle workspace packages (they ship TypeScript sources); keep npm dependencies external.
  noExternal: [/^@adcontrol\//],
});
