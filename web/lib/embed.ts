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

export function modelRoot(): string {
  return process.env.MODEL_DIR ?? path.join(process.cwd(), "models");
}

let loading: Promise<FeatureExtractionPipeline> | null = null;

function load(spec: ModelSpec): Promise<FeatureExtractionPipeline> {
  if (loading) return loading;
  const root = modelRoot();
  if (!existsSync(path.join(root, spec.repo, "onnx", "model.onnx"))) {
    throw new EmbedUnavailable(`model files missing under ${root}; run npm run fetch-model`);
  }
  env.localModelPath = root;
  env.allowLocalModels = true;
  env.allowRemoteModels = false;
  loading = pipeline("feature-extraction", spec.repo, { dtype: "fp32", device: "cpu" }).catch(
    (err: unknown) => {
      loading = null;
      throw err;
    },
  );
  return loading;
}

// Python's tokenizers truncates the text and then adds [CLS] ... [SEP]; transformers.js
// truncates after adding them, which drops the final [SEP]. Keep the first max - 1
// tokens and the last one, as Python does.
function truncateLikePython(t: Tensor, max: number): Tensor {
  const n = t.dims[1];
  if (n <= max) return t;
  return cat([t.slice(null, [0, max - 1]), t.slice(null, [n - 1, n])], 1);
}

export async function embedQuery(text: string): Promise<Float32Array> {
  const spec = defaultModel();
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
