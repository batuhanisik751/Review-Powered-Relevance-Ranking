import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Build output behind the iCloud-safe link (scripts/local_storage.sh).
    ".next.nosync/**",
    // MapLibre's minified worker, copied in when Next starts (next.config.ts).
    "public/maplibre-gl-worker.mjs",
  ]),
]);

export default eslintConfig;
