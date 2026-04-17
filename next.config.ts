import path from "node:path";

import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: [
    "serialport",
    "@serialport/parser-readline",
    "@prisma/client",
    "@prisma/adapter-pg",
    "pg",
    "prisma",
  ],
  turbopack: {
    root: path.join(__dirname),
  },
};

export default nextConfig;
