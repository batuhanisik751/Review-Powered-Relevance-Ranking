import path from "node:path";

import { defineConfig, devices } from "@playwright/test";

import { e2eDatabaseUrl, serverUrl } from "./e2e/db.mjs";
import { deployedTarget } from "./e2e/deployed";

// The end-to-end suites (web/e2e): a production build on 127.0.0.1:3231 against a fresh
// seeded database. PW_CHANNEL=chrome runs them in the installed Google Chrome instead of
// Playwright's own Chromium. With E2E_BASE_URL set (make e2e-deployed) they run against that
// deployed site instead: no local server, one worker, one retry (e2e/deployed.ts).
const PORT = 3231;
const REPO_ROOT = path.resolve(__dirname, "..");
const DEPLOYED = deployedTarget();
const BASE_URL = DEPLOYED?.baseURL ?? `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./e2e/test-results",
  forbidOnly: !!process.env.CI,
  retries: DEPLOYED ? 1 : process.env.CI ? 1 : 0,
  workers: DEPLOYED ? 1 : undefined,
  reporter: "list",
  use: {
    baseURL: BASE_URL,
    // A trace records every request's headers, the bypass secret included, so deployed runs
    // keep none.
    trace: DEPLOYED ? "off" : "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      testIgnore: /budget\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], channel: process.env.PW_CHANNEL || undefined },
    },
    // The search budget's count is shared by every test that searches, so its check runs on
    // its own once the others are done (e2e/budget.spec.ts).
    {
      name: "budget",
      testMatch: /budget\.spec\.ts/,
      dependencies: ["chromium"],
      use: { ...devices["Desktop Chrome"], channel: process.env.PW_CHANNEL || undefined },
    },
  ],
  webServer: DEPLOYED
    ? undefined
    : {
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
