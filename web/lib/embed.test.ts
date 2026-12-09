import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { defaultModel, embedQuery } from "./embed";

// Vectors the Python index's Embedder wrote for 50 query strings
// (uv run python -m engine.index.parity). Needs `npm run fetch-model` first.
const fixture = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../../tests/fixtures/embeddings/parity.json", import.meta.url)),
    "utf8",
  ),
) as { model: string; revision: string; strings: string[]; vectors: number[][] };

function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / Math.sqrt(na * nb);
}

describe("embedQuery", () => {
  it("embedQuery matches the Python index model", async () => {
    const spec = defaultModel();
    expect(fixture.model).toBe(spec.key);
    expect(fixture.revision).toBe(spec.revision);
    const cosines: number[] = [];
    for (const [i, text] of fixture.strings.entries()) {
      const vector = await embedQuery(text);
      expect(vector.length).toBe(spec.dim);
      cosines.push(cosine(vector, fixture.vectors[i]));
    }
    const mean = cosines.reduce((s, c) => s + c, 0) / cosines.length;
    const worst = Math.min(...cosines);
    expect(mean).toBeGreaterThanOrEqual(0.99);
    const label = `worst string: ${JSON.stringify(fixture.strings[cosines.indexOf(worst)])}`;
    expect(worst, label).toBeGreaterThanOrEqual(0.98);
    // Both sides run the same ONNX file, so anything short of ~1 is a real difference
    // (a dropped [SEP] on a long query scored 0.9985, which the plan's bounds allow).
    expect(worst, label).toBeGreaterThanOrEqual(0.9999);
  }, 60_000);
});
