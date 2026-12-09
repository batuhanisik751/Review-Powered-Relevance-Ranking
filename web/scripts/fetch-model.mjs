#!/usr/bin/env node
// Puts the default embedding model's files in web/models/<repo>/, checked against the
// sha256 values in config/models.json. Copies them from the Python model cache
// (<DATA_DIR>/models, as engine/config.py: DATA_DIR from the environment or the repo's
// .env, default <repo>/data) when it has them, else downloads the pinned revision from
// Hugging Face.
// Usage: node scripts/fetch-model.mjs [model-key]
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, readFileSync } from "node:fs";
import { copyFile, mkdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const webDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const repoRoot = path.dirname(webDir);

function dataDir() {
  let value = process.env.DATA_DIR;
  const envFile = path.join(repoRoot, ".env");
  if (!value && existsSync(envFile)) value = parseEnv(readFileSync(envFile, "utf8")).DATA_DIR;
  return value ? path.resolve(repoRoot, value) : path.join(repoRoot, "data");
}

async function sha256(file) {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash);
  return hash.digest("hex");
}

async function download(url, dest) {
  const res = await fetch(url, { headers: { "User-Agent": "rprr-web-fetch-model" } });
  if (!res.ok || !res.body) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));
}

async function main() {
  const config = JSON.parse(await readFile(path.join(repoRoot, "config", "models.json"), "utf8"));
  const key = process.argv[2] ?? config.default;
  const spec = config.models.find((m) => m.key === key);
  if (!spec) throw new Error(`unknown model ${key} (see config/models.json)`);
  const cache = path.join(
    dataDir(), "models", `models--${spec.repo.replaceAll("/", "--")}`, "snapshots", spec.revision,
  );
  for (const file of spec.files) {
    const want = spec.sha256?.[file];
    if (!want) throw new Error(`config/models.json has no sha256 for ${spec.key} ${file}`);
    const dest = path.join(webDir, "models", spec.repo, file);
    if (existsSync(dest) && (await sha256(dest)) === want) continue;
    await mkdir(path.dirname(dest), { recursive: true });
    const part = `${dest}.part`;
    const cached = path.join(cache, file);
    if (existsSync(cached)) {
      await copyFile(cached, part);
    } else {
      await download(`https://huggingface.co/${spec.repo}/resolve/${spec.revision}/${file}`, part);
    }
    const got = await sha256(part);
    if (got !== want) {
      await rm(part, { force: true });
      throw new Error(`${spec.key} ${file}: sha256 ${got} does not match config/models.json`);
    }
    await rename(part, dest);
    console.log(`${existsSync(cached) ? "copied" : "downloaded"} ${spec.repo}/${file}`);
  }
}

main().catch((err) => {
  console.error(`fetch-model: ${err.message}`);
  process.exit(1);
});
