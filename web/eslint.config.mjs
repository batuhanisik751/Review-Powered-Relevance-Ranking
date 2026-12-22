import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // No prefetching (docs/PLAN.md 9.0): links go through components/site/SiteLink.tsx.
  {
    rules: {
      "no-restricted-imports": [
        "error",
        { paths: [{ name: "next/link", message: "Use SiteLink (components/site/SiteLink.tsx): it never prefetches." }] },
      ],
    },
  },
  // LinkPending takes only useLinkStatus from it, not the link.
  { files: ["components/site/SiteLink.tsx", "components/site/LinkPending.tsx"], rules: { "no-restricted-imports": "off" } },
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
