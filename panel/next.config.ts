import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  {
    key: "Content-Security-Policy",
    value: "default-src 'self'; img-src 'self' https://avatars.githubusercontent.com https://github.com https://*.githubusercontent.com data:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'self' https://github.com",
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
