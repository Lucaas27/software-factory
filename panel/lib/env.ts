import "server-only";
import { z } from "zod";

// Every secret the panel uses, read on the server only. On Vercel, mark each as Sensitive.
const schema = z.object({
  GITHUB_APP_ID: z.coerce.number(),
  GITHUB_APP_SLUG: z.string(),
  GITHUB_APP_PRIVATE_KEY: z.string().transform((k) => k.replace(/\\n/g, "\n")),
  GITHUB_APP_INSTALLATION_ID: z.coerce.number(),
  GITHUB_APP_CLIENT_ID: z.string(),
  GITHUB_APP_CLIENT_SECRET: z.string(),
  /** At least 32 random bytes, base64: `openssl rand -base64 32`. */
  SESSION_SECRET: z.string().min(32),
  /** Comma-separated GitHub logins allowed in. */
  FACTORY_OWNER_LOGINS: z.string().transform((s) => s.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean)),
  FACTORY_CONTROL_REPO: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
});

export type Env = z.infer<typeof schema>;
let cached: Env | null = null;
export function env(): Env {
  return (cached ??= schema.parse(process.env));
}
