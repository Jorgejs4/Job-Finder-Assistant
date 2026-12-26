import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Las fuentes del PDF se leen del disco en el servidor y Next.js no las detecta solo.
  outputFileTracingIncludes: { "/api/documents/[id]/pdf": ["./assets/fonts/**/*"] },
};
export default nextConfig;
