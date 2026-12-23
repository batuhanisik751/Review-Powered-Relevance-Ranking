import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { GET } from "./route";

async function ask(area: string, query: string) {
  const res = await GET(new NextRequest(`https://site.test/neighborhoods/${area}/search${query}`), {
    params: Promise.resolve({ area }),
  });
  return [res.status, res.headers.get("location")];
}

describe("a search from a neighborhood's page", () => {
  it("leads to the plain search with the neighborhood in the words", async () => {
    expect(await ask("north-end", "?q=pizza")).toEqual([307, "/search?q=pizza+in+the+North+End"]);
    expect(await ask("cambridge", "?q=caf%C3%A9+%26+cake")).toEqual([307, "/search?q=caf%C3%A9+%26+cake+in+Cambridge"]);
  });

  it("keeps the words as they are when it can't add it", async () => {
    expect(await ask("nowhere", "?q=pizza")).toEqual([307, "/search?q=pizza"]);
    expect(await ask("north-end", "?q=pizza+in+back+bay")).toEqual([307, "/search?q=pizza+in+back+bay"]);
    expect(await ask("north-end", "")).toEqual([307, "/search?q="]);
  });

  it("only ever leads to the site's own search", async () => {
    expect(await ask("north-end", "?q=//evil.test/%0d%0aSet-Cookie:a")).toEqual([
      307,
      "/search?q=%2F%2Fevil.test%2F%0D%0ASet-Cookie%3Aa+in+the+North+End",
    ]);
  });
});
