import { createAppContext, loadEnv, sandbox } from "@adcontrol/core";
import * as Sentry from "@sentry/node";
import { buildApp } from "./app";

async function main() {
  const env = loadEnv();
  if (env.SENTRY_DSN) {
    Sentry.init({
      dsn: env.SENTRY_DSN,
      environment: env.NODE_ENV,
      sendDefaultPii: false,
      tracesSampleRate: 0,
      beforeSend(event) {
        // Never ship cookies, auth headers or CSRF tokens to Sentry.
        if (event.request) {
          delete event.request.cookies;
          if (event.request.headers) {
            for (const h of Object.keys(event.request.headers)) {
              if (/^(cookie|authorization|x-csrf-token)$/i.test(h)) delete event.request.headers[h];
            }
          }
          if (event.request.query_string) event.request.query_string = "[redacted]";
        }
        return event;
      },
    });
  }

  const usesSandbox = env.META_PROVIDER_MODE === "sandbox" || env.GOOGLE_ADS_PROVIDER_MODE === "sandbox";
  const ctx = createAppContext(env, { role: "api", sandboxFetch: usesSandbox ? sandbox.createSandboxFetch(env) : undefined });
  if (usesSandbox) ctx.logger.warn("SANDBOX provider mode: Meta/Google responses are simulated. Never use this in production.");

  const app = await buildApp(ctx);

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    ctx.logger.info({ signal }, "shutting down api");
    const timer = setTimeout(() => process.exit(1), 15_000);
    try {
      await app.close();
      await ctx.close();
      await Sentry.close(2000);
    } finally {
      clearTimeout(timer);
      process.exit(0);
    }
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("unhandledRejection", (err) => {
    ctx.logger.error({ err }, "unhandled rejection");
    Sentry.captureException(err);
  });

  await app.listen({ host: env.API_HOST, port: env.API_PORT });
  ctx.logger.info({ port: env.API_PORT, meta: env.META_PROVIDER_MODE, google: env.GOOGLE_ADS_PROVIDER_MODE }, "api listening");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
