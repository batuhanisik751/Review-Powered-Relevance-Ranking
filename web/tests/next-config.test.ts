import { describe, expect, it } from "vitest";

import config from "../next.config";

// transformers.js loads onnxruntime-node through createRequire, which file tracing can't
// follow (decision 3.3). Every route whose server code embeds a query must list the
// files, or on Vercel it loses dense search.
describe("next.config", () => {
  it("traces the embedding runtime and model for every route that searches", () => {
    const includes = config.outputFileTracingIncludes ?? {};
    const api = includes["/api/v1/search"];
    expect(api).toContain("./models/**/*");
    expect(api).toContain("./node_modules/onnxruntime-node/dist/**/*");
    // The results page calls search() on the server too.
    expect(includes["/search"]).toEqual(api);
  });
});
