import { existsSync } from "node:fs";
import path from "node:path";

import {
  cat,
  env,
  mean_pooling,
  pipeline,
  type FeatureExtractionPipeline,
  type Tensor,
} from "@huggingface/transformers";

import models from "../../config/models.json";

// Query embedding with the same ONNX file the Python index uses (config/models.json),
// loaded only from web/models (`npm run fetch-model`), never from the network.

type ModelSpec = (typeof models.models)[number];

export class EmbedUnavailable extends Error {}

export function defaultModel(): ModelSpec {
  const spec = models.models.find((m) => m.key === models.default);
  if (!spec) throw new EmbedUnavailable(`default model ${models.default} is not configured`);
  return spec;
}

/** A model from config/models.json by key, or null when it isn't configured. */
export function modelSpec(key: string): ModelSpec | null {
  return models.models.find((m) => m.key === key) ?? null;
}

export function modelRoot(): string {
  return process.env.MODEL_DIR ?? path.join(process.cwd(), "models");
}

function modelFile(spec: ModelSpec): string {
  return path.join(modelRoot(), spec.repo, "onnx", "model.onnx");
}

/** Whether a query can be embedded with this model here: it's configured and its files
 * are on disk. Loads nothing, so /health can ask it on every call. */
export function modelReady(key: string): boolean {
  const spec = modelSpec(key);
  return spec !== null && existsSync(modelFile(spec));
}

// One pipeline per model: an eval run can compare index versions built with different
// models, and each query must be embedded with its version's model.
const loading = new Map<string, Promise<FeatureExtractionPipeline>>();

function load(spec: ModelSpec): Promise<FeatureExtractionPipeline> {
  const cached = loading.get(spec.key);
  if (cached) return cached;
  const root = modelRoot();
  if (!existsSync(modelFile(spec))) {
    const fetch = spec.key === models.default ? "npm run fetch-model" : `npm run fetch-model ${spec.key}`;
    throw new EmbedUnavailable(`model ${spec.key} files missing under ${root}; run ${fetch}`);
  }
  env.localModelPath = root;
  env.allowLocalModels = true;
  env.allowRemoteModels = false;
  const started = pipeline("feature-extraction", spec.repo, { dtype: "fp32", device: "cpu" }).catch(
    (err: unknown) => {
      loading.delete(spec.key);
      throw err;
    },
  );
  loading.set(spec.key, started);
  return started;
}

// Python's tokenizers truncates the text and then adds [CLS] ... [SEP]; transformers.js
// truncates after adding them, which drops the final [SEP]. Keep the first max - 1
// tokens and the last one, as Python does.
function truncateLikePython(t: Tensor, max: number): Tensor {
  const n = t.dims[1];
  if (n <= max) return t;
  return cat([t.slice(null, [0, max - 1]), t.slice(null, [n - 1, n])], 1);
}

/** The query's vector from the given model (config/models.json key), else the default. */
export async function embedQuery(text: string, modelKey?: string): Promise<Float32Array> {
  const spec = modelKey === undefined ? defaultModel() : modelSpec(modelKey);
  if (!spec) throw new EmbedUnavailable(`model ${modelKey} is not in config/models.json`);
  const extractor = await load(spec);
  // The pipeline's own steps, except for truncation: it stops where the Python index's
  // does (models.json max_tokens), not at the tokenizer's model_max_length.
  const encoded = extractor.tokenizer(spec.query_prefix + text, { truncation: false });
  const inputs = Object.fromEntries(
    Object.entries(encoded).map(([name, t]) => [name, truncateLikePython(t as Tensor, spec.max_tokens)]),
  ) as typeof encoded;
  const outputs = await extractor.model(inputs);
  const hidden = outputs.last_hidden_state as Tensor;
  let pooled =
    spec.pooling === "cls" ? hidden.slice(null, 0) : mean_pooling(hidden, inputs.attention_mask);
  if (spec.normalize) pooled = pooled.normalize(2, -1);
  const vector = Float32Array.from(pooled.data as Float32Array);
  if (vector.length !== spec.dim) {
    throw new EmbedUnavailable(`model returned ${vector.length} dimensions, expected ${spec.dim}`);
  }
  return vector;
}
