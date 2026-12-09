import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { expect, it, vi } from "vitest";

// Its own file: embed.ts keeps the loaded model in module state, and each test file gets
// fresh modules.
it("missing model files are EmbedUnavailable", async () => {
  const empty = mkdtempSync(path.join(tmpdir(), "rprr-no-model-"));
  vi.stubEnv("MODEL_DIR", empty);
  try {
    const { EmbedUnavailable, embedQuery } = await import("./embed");
    await expect(embedQuery("pizza")).rejects.toBeInstanceOf(EmbedUnavailable);
    await expect(embedQuery("pizza")).rejects.toThrow("npm run fetch-model");
  } finally {
    vi.unstubAllEnvs();
    rmSync(empty, { recursive: true });
  }
});
