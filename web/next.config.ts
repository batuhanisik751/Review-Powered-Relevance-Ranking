import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";

import type { NextConfig } from "next";

// The repo root, so the app can read the shared config/*.json files later on.
const repoRoot = path.join(__dirname, "..");

// MapLibre's worker, served from public/ (lib/site/map.ts, MAP_WORKER_PATH). MapLibre 6
// looks for it beside its own file, which the bundler moves; the worker imports nothing,
// so a plain copy works. Done here so dev, build and start all have it, whatever command
// runs them. Where the file system is read-only, the copy from the build is already there.
try {
  const publicDir = path.join(__dirname, "public");
  mkdirSync(publicDir, { recursive: true });
  copyFileSync(
    path.join(__dirname, "node_modules", "maplibre-gl", "dist", "maplibre-gl-worker.mjs"),
    path.join(publicDir, "maplibre-gl-worker.mjs"),
  );
} catch (err) {
  console.warn("maplibre worker not copied:", (err as Error).message);
}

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
