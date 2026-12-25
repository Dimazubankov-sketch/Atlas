import { z } from "zod";
const schema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    PORT: z.coerce.number().default(4000),
    APP_URL: z.url().default("http://localhost:5173"),
    DATABASE_URL: z.string().min(1),
    ATLAS_OWNER_KEY: z.string().min(24),
    // Set to "true" only behind a reverse proxy that sets X-Forwarded-For.
    TRUST_PROXY: z.enum(["true", "false"]).default("false"),
    // GitHub App (docs/GITHUB_APP.md). Without these the GitHub section says it is not configured.
    GITHUB_APP_SLUG: z.string().optional(),
    GITHUB_CLIENT_ID: z.string().optional(),
    GITHUB_CLIENT_SECRET: z.string().optional(),
    GITHUB_URL: z.url().default("https://github.com"),
    GITHUB_API_URL: z.url().default("https://api.github.com"),
    // 32 random bytes, base64. Encrypts stored GitHub tokens. Losing it only means users connect GitHub again.
    ATLAS_SECRET_KEY: z.string().optional(),
    /** The commit this build was made from (set in the image). /api/health reports it, so a release can be confirmed. */
    ATLAS_VERSION: z
      .string()
      .regex(/^[A-Za-z0-9._-]{1,64}$/)
      .default("dev"),
    /** A closed preview with test data (docs/PREVIEW.md): a visible label in the interface and no search indexing. */
    ATLAS_PREVIEW: z.enum(["true", "false"]).default("false"),
  })
  .refine(
    (c) =>
      !c.GITHUB_CLIENT_ID ||
      (c.GITHUB_CLIENT_SECRET && c.GITHUB_APP_SLUG && c.ATLAS_SECRET_KEY),
    {
      message:
        "GITHUB_CLIENT_ID needs GITHUB_CLIENT_SECRET, GITHUB_APP_SLUG and ATLAS_SECRET_KEY",
    },
  )
  // The GitHub address is only changed for the local stand-in (github/fake-github.ts): never in production.
  .refine(
    (c) =>
      c.NODE_ENV !== "production" ||
      (c.GITHUB_URL === "https://github.com" &&
        c.GITHUB_API_URL === "https://api.github.com"),
    {
      message: "GITHUB_URL and GITHUB_API_URL cannot be changed in production",
    },
  )
  .refine(
    (c) =>
      !c.ATLAS_SECRET_KEY ||
      Buffer.from(c.ATLAS_SECRET_KEY, "base64").length === 32,
    {
      message:
        "ATLAS_SECRET_KEY must be 32 bytes, base64 (openssl rand -base64 32)",
    },
  )
  .refine(
    (c) => c.NODE_ENV !== "production" || c.APP_URL.startsWith("https://"),
    "HTTPS required",
  );
export type Config = ReturnType<typeof loadConfig>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const c = schema.parse(env);
  const appUrl = new URL(c.APP_URL);
  return {
    env: c.NODE_ENV,
    port: c.PORT,
    appOrigin: appUrl.origin,
    secureCookies: appUrl.protocol === "https:",
    databaseUrl: c.DATABASE_URL,
    ownerKey: c.ATLAS_OWNER_KEY,
    trustProxy: c.TRUST_PROXY === "true",
    revision: c.ATLAS_VERSION,
    preview: c.ATLAS_PREVIEW === "true",
    github: c.GITHUB_CLIENT_ID
      ? {
          appSlug: c.GITHUB_APP_SLUG!,
          clientId: c.GITHUB_CLIENT_ID,
          clientSecret: c.GITHUB_CLIENT_SECRET!,
          webUrl: c.GITHUB_URL.replace(/\/$/, ""),
          apiUrl: c.GITHUB_API_URL.replace(/\/$/, ""),
          secretKey: Buffer.from(c.ATLAS_SECRET_KEY!, "base64"),
          /** Not the real GitHub (local stand-in): the interface says so on every GitHub screen. */
          testMode: c.GITHUB_URL !== "https://github.com",
        }
      : null,
  };
}
