import type { NextConfig } from "next";

// The job page's live output listens on Supabase Realtime when the panel has Supabase.
// Screenshots kept in its Storage bucket load from there with a signed URL.
const supabaseHost = (() => {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  try {
    return url ? new URL(url).host : "";
  } catch {
    return "";
  }
})();
const supabaseOrigin = supabaseHost ? ` wss://${supabaseHost}` : "";
const supabaseImages = supabaseHost ? ` https://${supabaseHost}` : "";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  {
    key: "Content-Security-Policy",
    value: `default-src 'self'; img-src 'self'${supabaseImages} https://avatars.githubusercontent.com https://github.com https://*.githubusercontent.com data:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'${supabaseOrigin}; frame-ancestors 'none'; form-action 'self' https://github.com`,
  },
];

const config: NextConfig = {
  transpilePackages: ["@factory/shared", "@factory/orchestrator"],
  poweredByHeader: false,
  outputFileTracingIncludes: { "/api/join/bundle": ["./.factory/**"], "/api/orchestrator/wait": ["./.factory/**"], "/machines": ["./.factory/**"] },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default config;
