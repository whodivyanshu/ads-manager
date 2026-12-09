import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/server.ts", "src/cli/create-user.ts", "src/cli/migrate.ts", "src/cli/reencrypt.ts"],
  format: ["esm"],
  platform: "node",
  target: "node22",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  splitting: false,
  // Bundle workspace packages (they ship TypeScript sources); every npm package stays external and is
  // resolved from node_modules at runtime (bundling CommonJS libraries into ESM breaks their require() calls).
  noExternal: [/^@adcontrol\//],
  skipNodeModulesBundle: true,
});
