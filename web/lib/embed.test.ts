import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { defaultModel, EmbedUnavailable, embedQuery, modelRoot, modelSpec } from "./embed";

// Vectors the Python index's Embedder wrote for 50 query strings, one file per model
// (uv run python -m engine.index.parity --model <key>). Each model needs
// `npm run fetch-model <key>` first; the default model's test never skips.
type Fixture = { model: string; revision: string; strings: string[]; vectors: number[][] };
const FIXTURES = fileURLToPath(new URL("../../tests/fixtures/embeddings/", import.meta.url));
const fixtures = readdirSync(FIXTURES)
  .filter((name) => /^parity-.+\.json$/.test(name))
  .sort()
  .map((name) => JSON.parse(readFileSync(path.join(FIXTURES, name), "utf8")) as Fixture);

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
  it("every parity fixture names a configured model, and the default has one", () => {
    expect(fixtures.map((f) => f.model)).toContain(defaultModel().key);
    for (const f of fixtures) expect(modelSpec(f.model)?.revision, f.model).toBe(f.revision);
  });

  it("an unknown model is EmbedUnavailable", async () => {
    await expect(embedQuery("pizza", "no-such-model")).rejects.toBeInstanceOf(EmbedUnavailable);
  });

  for (const fixture of fixtures) {
    const spec = modelSpec(fixture.model)!;
    const present = existsSync(path.join(modelRoot(), spec.repo, "onnx", "model.onnx"));
    const skip = !present && fixture.model !== defaultModel().key;
    const name = skip
      ? `embedQuery matches the Python index model (${fixture.model}): skipped, run npm run fetch-model ${fixture.model}`
      : `embedQuery matches the Python index model (${fixture.model})`;
    it.skipIf(skip)(name, async () => {
      const cosines: number[] = [];
      for (const [i, text] of fixture.strings.entries()) {
        const vector = await embedQuery(text, fixture.model);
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
    }, 120_000);
  }
});
