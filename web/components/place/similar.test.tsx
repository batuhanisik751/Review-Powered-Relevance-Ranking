import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { SimilarPlace } from "@/lib/site/similar-data";

import { MoreLikeThis } from "./MoreLikeThis";

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);
const text = (out: string) => out.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const similar = (name: string, km: number, hours: SimilarPlace["hours"] = null): SimilarPlace => ({
  place: { key: `overture:${name}`, name, categories: ["bakery"], address: `1 ${name} St` },
  km,
  hours,
});

describe("more like this on a place's page (decision F.40)", () => {
  it("lists the places under a heading, each with a link and how far it is from this one", () => {
    const out = html(<MoreLikeThis places={[similar("Alpha", 0.35), similar("Beta", 3.24)]} />);
    expect(out).toMatch(/<h2[^>]*>More like this<\/h2>/);
    expect([...out.matchAll(/<h3[^>]*><a[^>]*href="([^"]+)"/g)].map((m) => m[1])).toEqual([
      "/place/overture:Alpha",
      "/place/overture:Beta",
    ]);
    expect(text(out)).toMatch(/Alpha .*350 m from here.*Beta .*3\.2 km from here/);
    expect(out.match(/<li/g)).toHaveLength(2);
  });

  it("keeps room for when a place is open only where its hours are known", () => {
    const room = "Hours are on this place's page.";
    expect(text(html(<MoreLikeThis places={[similar("Alpha", 1, [[0, 600]])]} />))).toContain(room);
    expect(text(html(<MoreLikeThis places={[similar("Alpha", 1)]} />))).not.toContain(room);
  });

  it("isn't there when there are none, or they couldn't be read", () => {
    expect(html(<MoreLikeThis places={[]} />)).toBe("");
    expect(html(<MoreLikeThis places={null} />)).toBe("");
  });
});
