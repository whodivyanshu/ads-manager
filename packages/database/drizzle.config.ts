import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/schema/index.ts",
  out: "./migrations",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgres://adcontrol:adcontrol@localhost:5432/adcontrol",
  },
  strict: true,
  verbose: true,
});
