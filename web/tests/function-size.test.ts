import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { routeSizes } from "../scripts/function-size.mjs";

const SCRIPT = path.join(__dirname, "..", "scripts", "function-size.mjs");

let root: string;
let app: string;

function file(rel: string, bytes: number) {
  const p = path.join(root, rel);
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, Buffer.alloc(bytes));
}

function nft(rel: string, files: string[]) {
  const p = path.join(app, rel);
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify({ version: 1, files }));
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "fnsize-"));
  app = path.join(root, "server", "app");
  file("server/app/search/page.js", 100);
  file("server/app/about/page.js", 50);
  file("shared/model.onnx", 2000);
  file("shared/lib.js", 300);
  nft("search/page.js.nft.json", ["../../../shared/model.onnx", "../../../shared/lib.js", "../../../shared/lib.js"]);
  nft("about/page.js.nft.json", ["../../../shared/lib.js", "../../../shared/missing.js"]);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("routeSizes", () => {
  it("sums each route's own file and the unique files it traces, largest first", () => {
    expect(routeSizes(app)).toEqual([
      { route: "search/page", bytes: 100 + 2000 + 300 },
      { route: "about/page", bytes: 50 + 300 },
    ]);
  });
});

describe("function-size CLI", () => {
  const cli = (args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
  const run = (limitMb: string) => cli(["--dir", app, "--limit-mb", limitMb, "--require", "search/page"]);

  it("passes when every route is under the limit", () => {
    const res = run("0.003");
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("search/page");
  });

  it("fails and names the route that is over the limit", () => {
    const res = run("0.002");
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("search/page");
    expect(res.stderr).not.toContain("about/page");
  });

  // A build that traced nothing, or skipped a search route, would otherwise pass with
  // nothing measured (checklist E72).
  it("fails when it finds no traces at all", () => {
    const bare = path.join(root, "bare");
    mkdirSync(bare);
    const res = cli(["--dir", bare, "--require", "search/page"]);
    expect(res.status).toBe(2);
    expect(res.stderr).toContain("no .nft.json traces");
  });

  it("fails when a search route has no trace, by default", () => {
    const res = cli(["--dir", app, "--limit-mb", "250"]);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("api/v1/search/route has no trace");
    expect(res.stderr).not.toContain("search/page has no trace");
  });
});
