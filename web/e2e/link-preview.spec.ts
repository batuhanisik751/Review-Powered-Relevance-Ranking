import { expect, test, type APIRequestContext } from "@playwright/test";

import { countedByRule } from "../lib/site/rate-limit.mjs";

// What an app shows beside a shared link (decision F.41): it reads these tags from the page's
// <head>, where Next puts them for the robots it knows by name.

const LINKEDIN = { "user-agent": "LinkedInBot/1.0 (compatible; Mozilla/5.0; +http://www.linkedin.com)" };

async function tags(request: APIRequestContext, path: string): Promise<Record<string, string>> {
  const html = await (await request.get(path, { headers: LINKEDIN })).text();
  const head = html.slice(0, html.indexOf("</head>"));
  const found = [...head.matchAll(/<meta (?:property|name)="((?:og|twitter):[^"]+)" content="([^"]*)"/g)];
  return Object.fromEntries(found.map(([, name, content]) => [name, content.replaceAll("&amp;", "&")]));
}

for (const [path, title, description] of [
  ["/", "bostonbites", /plain words/],
  ["/about", "About · bostonbites", /open data/],
  ["/list", "A shared list · bostonbites", /picked by someone you know/],
  ["/neighborhoods/downtown", "Downtown · bostonbites", /Downtown, Boston/],
  ["/place/overture:e2e-03", / · bostonbites$/, /\w/],
] as const) {
  test(`a link to ${path} shows its own title, a description and the picture`, async ({ request }) => {
    const seen = await tags(request, path);
    expect(seen["og:title"]).toMatch(title);
    expect(seen["og:description"]).toMatch(description);
    expect(seen["og:site_name"]).toBe("bostonbites");
    expect(seen["og:image"]).toMatch(/^https:\/\/bostonbites\.vercel\.app\/_next\/static\//);
    expect(seen["og:image:alt"]).toMatch(/bostonbites/);
    expect(seen["twitter:card"]).toBe("summary_large_image");
    expect(seen["twitter:title"]).toBe(seen["og:title"]);
    expect(seen["twitter:image"]).toBe(seen["og:image"]);
  });
}

test("the picture is the size its tags say, small enough to load, and free of the rate limit", async ({ request }) => {
  const seen = await tags(request, "/");
  const { pathname } = new URL(seen["og:image"]);
  expect(countedByRule(pathname)).toBe(false);
  const res = await request.get(pathname);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("image/png");
  const png = await res.body();
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  expect([seen["og:image:width"], seen["og:image:height"]]).toEqual(["1200", "630"]);
  expect(png.length).toBeLessThan(300_000);
});
