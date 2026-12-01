import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["pg", "nodemailer"],
  outputFileTracingIncludes: {
    "/api/**": ["./assets/fonts/**/*", "./assets/certificates/*.crt"],
  },
};

export default config;
