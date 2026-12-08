import path from "node:path";

import type { NextConfig } from "next";

// The repo root, so the app can read the shared config/*.json files later on.
const repoRoot = path.join(__dirname, "..");

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Keep `next dev` from writing extra files into the repo.
  agentRules: false,
  experimental: { agentUpgrade: false },
  outputFileTracingRoot: repoRoot,
  turbopack: {
    root: repoRoot,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
