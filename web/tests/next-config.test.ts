import { mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import models from "../../config/models.json";
import config, { modelDirNames, modelTraceGlob } from "../next.config";
import { runtimeImports } from "./imports";

const liveRepo = models.models.find((m) => m.key === models.default)!.repo;

// transformers.js loads onnxruntime-node through createRequire, which file tracing can't
// follow (decision 3.3). Every route whose server code embeds a query must list the
// files, or on Vercel it loses dense search.
describe("next.config", () => {
  it("traces the embedding runtime and model for every route that searches", () => {
    const includes = config.outputFileTracingIncludes ?? {};
    const api = includes["/api/v1/search"];
    expect(api).toContain(modelTraceGlob());
    expect(api).toContain("./node_modules/onnxruntime-node/dist/**/*");
    // The results page calls search() on the server too.
    expect(includes["/search"]).toEqual(api);
  });

  // Next matches these keys anywhere in a route's path, so a redirect at
  // /neighborhoods/<area>/search was packed with the model, 140 MB of function for nothing.
  it("packs the model into no route but those two", () => {
    const keys = Object.keys(config.outputFileTracingIncludes ?? {});
    const app = path.join(__dirname, "..", "app");
    const routes = readdirSync(app, { recursive: true, encoding: "utf8" })
      .filter((f) => /(^|\/)(page|route)\.tsx?$/.test(f))
      .map((f) => `/${path.dirname(f)}`);
    const packed = routes.filter((route) => keys.some((key) => route.includes(key)));
    expect(packed.sort()).toEqual(["/api/v1/search", "/search"]);
  });

  // Every model fetched into web/models would otherwise ship, and two of them put each
  // search function over Vercel's 250 MB limit (decision 8.5).
  it("traces only the live model, the one config/models.json names as default", () => {
    expect(modelTraceGlob()).toBe(`./models/${liveRepo}/**/*`);
    const api = config.outputFileTracingIncludes?.["/api/v1/search"] ?? [];
    expect(api.filter((glob) => glob.startsWith("./models/"))).toEqual([modelTraceGlob()]);
  });
});

// lib/embed.ts builds the model folder's path from process.cwd(), so the tracer takes the
// whole folder for any route that imports it. Excluding the other models leaves only the
// live one, and an exclude that never matches the live model can't undo the include.
describe("outputFileTracingExcludes", () => {
  it("drops every model but the live one from every route", () => {
    const others = models.models
      .filter((m) => m.key !== models.default)
      .flatMap((m) => modelDirNames(__dirname.replace(/\/tests$/, "")).map((dir) => `./${dir}/${m.repo}/**/*`));
    expect(others.length).toBeGreaterThan(0);
    expect(config.outputFileTracingExcludes?.["*"]).toEqual(others);
  });
});

// scripts/local_storage.sh makes web/models a link to models.nosync, out of iCloud's sync,
// and the tracer reports the real paths, so the excludes must name that folder too.
describe("modelDirNames", () => {
  const webDir = () => mkdtempSync(path.join(os.tmpdir(), "rprr-web-"));

  it("adds the folder web/models links to", () => {
    const dir = webDir();
    mkdirSync(path.join(dir, "models.nosync"));
    symlinkSync("models.nosync", path.join(dir, "models"));
    expect(modelDirNames(dir)).toEqual(["models", "models.nosync"]);
  });

  it("is models alone for a real folder, or none yet", () => {
    const real = webDir();
    mkdirSync(path.join(real, "models"));
    expect(modelDirNames(real)).toEqual(["models"]);
    expect(modelDirNames(webDir())).toEqual(["models"]);
  });
});

// Only the search page and the search API may load the embedding code. The footer is on
// every page and reads lib/site/data.ts, so that module must not import the search
// engine, or every function carries transformers.js and the model folder (decision 8.5).
describe("the pages' data module", () => {
  it("doesn't import the search engine or the embedding code", () => {
    // cached.ts is what the footer and place pages read (docs/PLAN.md 9.0).
    for (const file of ["data.ts", "cached.ts"]) {
      const src = readFileSync(path.join(__dirname, "..", "lib", "site", file), "utf8");
      const forbidden = runtimeImports(src).filter((m) => /lib\/search\/search|lib\/embed|search-data/.test(m));
      expect(forbidden, file).toEqual([]);
    }
  });

  // A line-based check missed require(), import() and indented or multi-line imports
  // (checklist E76).
  it("finds every form of runtime import, and skips type-only ones", () => {
    const src = [
      'import { a } from "./static";',
      "  import {",
      "    b,",
      '  } from "./indented";',
      'import type { C } from "./type-only";',
      'import { type D } from "./inline-type";',
      'export { e } from "./re-export";',
      'export type { F } from "./type-re-export";',
      'const g = await import("./dynamic");',
      'const h = require("./required");',
      'import "./side-effect";',
    ].join("\n");
    expect(runtimeImports(src).sort()).toEqual(
      ["./dynamic", "./indented", "./inline-type", "./re-export", "./required", "./side-effect", "./static"].sort(),
    );
  });
});

// web/models is git-ignored, so Vercel's build must fetch the model (sha256-pinned)
// before it builds.
describe("vercel.json", () => {
  it("fetches the model before the build", () => {
    const file = path.join(__dirname, "..", "vercel.json");
    const vercel = JSON.parse(readFileSync(file, "utf8"));
    expect(vercel.buildCommand).toBe("npm run fetch-model && next build");
  });

  // Decision F.15: each deployment keeps a copy of the model-sized search function, so only
  // main deploys; branches get no preview build.
  it("deploys main only", () => {
    const file = path.join(__dirname, "..", "vercel.json");
    const vercel = JSON.parse(readFileSync(file, "utf8"));
    expect(vercel.git?.deploymentEnabled).toEqual({ "*": false, main: true });
  });
});
