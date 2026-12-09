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
  // transformers.js loads onnxruntime-node through createRequire, which tracing can't
  // follow, so the search route lists it (Linux x64 binaries only: Vercel's runtime) and
  // the model files (npm run fetch-model). Decision 3.3.
  outputFileTracingIncludes: {
    "/api/v1/search": [
      "./models/**/*",
      "./node_modules/onnxruntime-node/package.json",
      "./node_modules/onnxruntime-node/dist/**/*",
      "./node_modules/onnxruntime-node/bin/napi-v6/linux/x64/**/*",
      "./node_modules/onnxruntime-common/package.json",
      "./node_modules/onnxruntime-common/dist/cjs/**/*",
    ],
  },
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
