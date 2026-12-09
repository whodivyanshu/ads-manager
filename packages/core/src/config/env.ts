import { z } from "zod";

const bool = (def: boolean) =>
  z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => (v === undefined || v === "" ? def : typeof v === "boolean" ? v : ["1", "true", "yes", "on"].includes(v.toLowerCase())));

const providerMode = z.enum(["live", "sandbox"]);

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    APP_URL: z.string().url().default("http://localhost:3000"),
    API_HOST: z.string().default("0.0.0.0"),
    API_PORT: z.coerce.number().int().default(4000),
    TRUST_PROXY: bool(true),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),

    DATABASE_URL: z.string().min(1),
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
    REDIS_URL: z.string().default("redis://localhost:6379"),

    /** 32-byte key, base64 encoded. Generate with: openssl rand -base64 32 */
    ENCRYPTION_KEY: z.string().min(1),
    ENCRYPTION_KEY_ID: z.string().regex(/^[a-zA-Z0-9_-]{1,16}$/).default("k1"),
    /** Older keys kept for decryption during rotation: "k0:base64key,kx:base64key" */
    ENCRYPTION_PREVIOUS_KEYS: z.string().optional(),

    SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(24 * 90).default(24 * 7),
    COOKIE_SECURE: bool(false),
    RATE_LIMIT_MAX: z.coerce.number().int().default(600),

    META_PROVIDER_MODE: providerMode.default("live"),
    META_APP_ID: z.string().optional(),
    META_APP_SECRET: z.string().optional(),
    META_GRAPH_API_VERSION: z.string().regex(/^v\d+\.\d+$/).default("v27.0"),
    META_OAUTH_SCOPES: z.string().default("ads_read,ads_management,business_management"),
    /** Optional Facebook Login for Business configuration id. */
    META_LOGIN_CONFIG_ID: z.string().optional(),

    GOOGLE_ADS_PROVIDER_MODE: providerMode.default("live"),
    GOOGLE_OAUTH_CLIENT_ID: z.string().optional(),
    GOOGLE_OAUTH_CLIENT_SECRET: z.string().optional(),
    /** Optional: Google sunset developer tokens on 2026-09-09. API access now comes from the Cloud project that owns the OAuth client; the header is still sent when set. */
    GOOGLE_ADS_DEVELOPER_TOKEN: z.string().optional(),
    GOOGLE_ADS_API_VERSION: z.string().regex(/^v\d+$/).default("v26"),
    GOOGLE_ADS_LOGIN_CUSTOMER_ID: z.string().regex(/^\d{10}$/).optional().or(z.literal("").transform(() => undefined)),

    STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
    STORAGE_LOCAL_DIR: z.string().default("./storage"),
    S3_ENDPOINT: z.string().optional(),
    S3_REGION: z.string().default("us-east-1"),
    S3_BUCKET: z.string().optional(),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    S3_FORCE_PATH_STYLE: bool(true),
    MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(4096).default(500),

    ANTHROPIC_API_KEY: z.string().optional(),
    /** Model IDs are deployment configuration (no defaults are baked into the code); see docs/ai-assistant.md. */
    ANTHROPIC_MODEL: z.string().optional(),
    OPENAI_API_KEY: z.string().optional(),
    OPENAI_MODEL: z.string().optional(),
    GEMINI_API_KEY: z.string().optional(),
    GEMINI_MODEL: z.string().optional(),

    FX_RATES_URL: z.string().url().default("https://api.frankfurter.app"),
    SENTRY_DSN: z.string().optional(),
    SANDBOX_STATE_DIR: z.string().default("./.sandbox"),
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(4),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === "production") {
      if (env.META_PROVIDER_MODE === "sandbox" || env.GOOGLE_ADS_PROVIDER_MODE === "sandbox") {
        ctx.addIssue({
          code: "custom",
          message: "Sandbox provider mode simulates advertising data and is not allowed when NODE_ENV=production",
          path: ["META_PROVIDER_MODE"],
        });
      }
      if (!env.COOKIE_SECURE) ctx.addIssue({ code: "custom", message: "COOKIE_SECURE must be true in production", path: ["COOKIE_SECURE"] });
    }
    try {
      const key = Buffer.from(env.ENCRYPTION_KEY, "base64");
      if (key.length !== 32) throw new Error();
    } catch {
      ctx.addIssue({ code: "custom", message: "ENCRYPTION_KEY must be 32 random bytes, base64 encoded (openssl rand -base64 32)", path: ["ENCRYPTION_KEY"] });
    }
    if (env.STORAGE_DRIVER === "s3" && !env.S3_BUCKET) ctx.addIssue({ code: "custom", message: "S3_BUCKET is required when STORAGE_DRIVER=s3", path: ["S3_BUCKET"] });
  });

export type Env = z.infer<typeof envSchema>;

let cached: Env | null = null;

export function loadEnv(source: Record<string, string | undefined> = process.env, opts: { cache?: boolean } = {}): Env {
  // "KEY=" (as in .env.example) means "not set": blank values must not reach the app as empty strings.
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v.trim() !== ""));
  const parsed = envSchema.safeParse(cleaned);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  if (opts.cache !== false) cached = parsed.data;
  return parsed.data;
}

export function getEnv(): Env {
  return cached ?? loadEnv();
}

export function resetEnvCache() {
  cached = null;
}

export function metaRedirectUri(env: Env) {
  return `${env.APP_URL.replace(/\/$/, "")}/api/meta/callback`;
}

export function googleRedirectUri(env: Env) {
  return `${env.APP_URL.replace(/\/$/, "")}/api/google/callback`;
}

export interface ProviderReadiness {
  platform: "meta" | "google";
  mode: "live" | "sandbox";
  configured: boolean;
  missing: string[];
  apiVersion: string;
}

export function providerReadiness(env: Env): ProviderReadiness[] {
  const metaMissing = env.META_PROVIDER_MODE === "sandbox" ? [] : (["META_APP_ID", "META_APP_SECRET"] as const).filter((k) => !env[k]);
  const googleMissing =
    env.GOOGLE_ADS_PROVIDER_MODE === "sandbox"
      ? []
      : (["GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET"] as const).filter((k) => !env[k]);
  return [
    { platform: "meta", mode: env.META_PROVIDER_MODE, configured: metaMissing.length === 0, missing: [...metaMissing], apiVersion: env.META_GRAPH_API_VERSION },
    { platform: "google", mode: env.GOOGLE_ADS_PROVIDER_MODE, configured: googleMissing.length === 0, missing: [...googleMissing], apiVersion: env.GOOGLE_ADS_API_VERSION },
  ];
}
