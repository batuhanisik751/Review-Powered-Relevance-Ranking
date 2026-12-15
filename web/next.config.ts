import { copyFileSync, mkdirSync, realpathSync } from "node:fs";
import path from "node:path";

import type { NextConfig } from "next";

import models from "../config/models.json";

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

/**
 * The files of the live model only: the one config/models.json names as default, which
 * index builds use too. Any other model fetched into web/models (an experiment's) stays
 * out, or each search function would pass Vercel's 250 MB limit (decision 8.5).
 */
export function modelTraceGlob(): string {
  const live = models.models.find((m) => m.key === models.default);
  if (!live) throw new Error(`config/models.json: default ${models.default} isn't listed`);
  return `./models/${live.repo}/**/*`;
}

/**
 * The names web/models goes by in traced paths: models, and the folder it links to when
 * it is a link inside web/ (scripts/local_storage.sh links it to models.nosync, out of
 * iCloud's sync), since the tracer reports real paths.
 */
export function modelDirNames(webDir: string): string[] {
  try {
    const real = path.relative(realpathSync(webDir), realpathSync(path.join(webDir, "models")));
    if (real !== "models" && real !== "" && !real.startsWith("..") && !path.isAbsolute(real)) {
      return ["models", real];
    }
  } catch {
    // No web/models yet (npm run fetch-model makes it).
  }
  return ["models"];
}

/**
 * Every other model fetched into web/models: lib/embed.ts builds the folder's path from
 * process.cwd(), so the tracer takes the whole folder. These excludes never match the
 * live model, so they can't undo its include (Next applies excludes after includes).
 */
function otherModelGlobs(): string[] {
  const dirs = modelDirNames(__dirname);
  return models.models
    .filter((m) => m.key !== models.default)
    .flatMap((m) => dirs.map((dir) => `./${dir}/${m.repo}/**/*`));
}

const EMBEDDING_FILES = [
  modelTraceGlob(),
  "./node_modules/onnxruntime-node/package.json",
  "./node_modules/onnxruntime-node/dist/**/*",
  "./node_modules/onnxruntime-node/bin/napi-v6/linux/x64/**/*",
  "./node_modules/onnxruntime-common/package.json",
  "./node_modules/onnxruntime-common/dist/cjs/**/*",
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Keep `next dev` from writing extra files into the repo.
  agentRules: false,
  experimental: { agentUpgrade: false },
  outputFileTracingRoot: repoRoot,
  // transformers.js loads onnxruntime-node through createRequire, which tracing can't
  // follow, so every route that embeds a query lists it (Linux x64 binaries only:
  // Vercel's runtime) and the model files (npm run fetch-model): the search API and the
  // results page, which calls search() on the server. Decision 3.3.
  outputFileTracingIncludes: {
    "/api/v1/search": EMBEDDING_FILES,
    "/search": EMBEDDING_FILES,
  },
  outputFileTracingExcludes: { "*": otherModelGlobs() },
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
