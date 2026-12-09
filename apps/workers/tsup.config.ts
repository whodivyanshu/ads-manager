import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  platform: "node",
  target: "node22",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  splitting: false,
  // Bundle workspace packages (they ship TypeScript sources); every npm package stays external.
  noExternal: [/^@adcontrol\//],
  skipNodeModulesBundle: true,
});
