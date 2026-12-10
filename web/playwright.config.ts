import path from "node:path";

import { defineConfig, devices } from "@playwright/test";

import { e2eDatabaseUrl, serverUrl } from "./e2e/db.mjs";

// The end-to-end suites (web/e2e): a production build on 127.0.0.1:3231 against a fresh
// seeded database. PW_CHANNEL=chrome runs them in the installed Google Chrome instead of
// Playwright's own Chromium.
const PORT = 3231;
const REPO_ROOT = path.resolve(__dirname, "..");
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./e2e/test-results",
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], channel: process.env.PW_CHANNEL || undefined },
    },
  ],
  webServer: {
    command: `node e2e/prepare-db.mjs && npm run build && npm run start -- -p ${PORT} -H 127.0.0.1`,
    // Never touches the database, so the probe doesn't depend on the seed.
    url: `${BASE_URL}/api/v1/health`,
    reuseExistingServer: false,
    timeout: 600_000,
    stdout: "ignore",
    stderr: "pipe",
    env: {
      // prepare-db.mjs makes the e2e database on this server; the site then uses only that database.
      TEST_DATABASE_URL: serverUrl(REPO_ROOT).href,
      DATABASE_URL: e2eDatabaseUrl(REPO_ROOT),
      // A fixed key for this throwaway database only, so vote buttons render as in production.
      FEEDBACK_SECRET: "e2e-only-feedback-key-not-a-secret",
      EVAL_MODE: "",
    },
  },
});
