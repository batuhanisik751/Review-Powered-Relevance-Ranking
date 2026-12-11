#!/usr/bin/env node
// How big each server route's function would be: its own file plus every file its
// .nft.json trace lists, each counted once. Vercel limits a function to 250 MB
// uncompressed (decision 8.5), so CI runs this after the build and fails over the limit.
// It also fails when it finds no traces, or none for a route that must have one (the
// search routes, which carry the model), since then it has measured nothing that matters.
//
//   node scripts/function-size.mjs [--dir .next/server/app] [--limit-mb 250]
//                                  [--require search/page,api/v1/search/route]
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const NFT = ".nft.json";
const REQUIRED = "search/page,api/v1/search/route";

function* nftFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* nftFiles(p);
    else if (entry.name.endsWith(NFT)) yield p;
  }
}

/** Each route under appDir with its function's bytes, largest first. */
export function routeSizes(appDir) {
  const sizes = [];
  for (const trace of nftFiles(appDir)) {
    const own = trace.slice(0, -NFT.length);
    const base = path.dirname(trace);
    const { files } = JSON.parse(readFileSync(trace, "utf8"));
    const unique = new Set([own, ...files.map((f) => path.resolve(base, f))]);
    let bytes = 0;
    for (const f of unique) if (existsSync(f)) bytes += statSync(f).size;
    const route = path.relative(appDir, own).replace(/\.js$/, "").split(path.sep).join("/");
    sizes.push({ route, bytes });
  }
  return sizes.sort((a, b) => b.bytes - a.bytes || a.route.localeCompare(b.route));
}

function main(argv) {
  const webDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const arg = (name, fallback) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : fallback;
  };
  const dir = arg("--dir", path.join(webDir, ".next", "server", "app"));
  const limitMb = Number(arg("--limit-mb", "250"));
  if (!existsSync(dir)) {
    console.error(`${dir} not found; run the build first`);
    return 2;
  }
  const sizes = routeSizes(realpathSync(dir));
  if (sizes.length === 0) {
    console.error(`no .nft.json traces under ${dir}; did the build run with output tracing?`);
    return 2;
  }
  const required = arg("--require", REQUIRED).split(",").filter(Boolean);
  const missing = required.filter((route) => !sizes.some((s) => s.route === route));
  for (const route of missing) console.error(`${route} has no trace under ${dir}, so its size is unknown`);
  const mb = (bytes) => (bytes / 1e6).toFixed(1);
  for (const { route, bytes } of sizes.slice(0, 8)) console.log(`${mb(bytes).padStart(7)} MB  ${route}`);
  const over = sizes.filter((s) => s.bytes > limitMb * 1e6);
  for (const { route, bytes } of over) {
    console.error(`${route} is ${mb(bytes)} MB, over the ${limitMb} MB function limit`);
  }
  return over.length > 0 || missing.length > 0 ? 1 : 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
