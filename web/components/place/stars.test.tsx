import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { RatingSummaryLine, Stars } from "./Stars";

// A place's visitor rating, in words, with stars as a picture beside them (decision F.25).

const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const text = (out: string) => out.replace(/<[^>]+>/g, "");

describe("RatingSummaryLine", () => {
  it("from 3 ratings: the average and count in words, the stars hidden from screen readers", () => {
    const out = html(<RatingSummaryLine summary={{ count: 12, average: 4.25 }} />);
    expect(text(out)).toBe("4.3 out of 5 from 12 ratings by bostonbites visitors");
    expect(out).toMatch(/<span[^>]*aria-hidden="true"[^>]*class="[^"]*text-star/);
  });

  it("with 1 or 2 ratings: how many so far, and that the average shows from 3", () => {
    expect(text(html(<RatingSummaryLine summary={{ count: 1, average: 5 }} />))).toBe(
      "1 rating so far; the average shows from 3.",
    );
    expect(text(html(<RatingSummaryLine summary={{ count: 2, average: 4 }} />))).toBe(
      "2 ratings so far; the average shows from 3.",
    );
  });

  it("with none: no ratings yet", () => {
    expect(text(html(<RatingSummaryLine summary={{ count: 0, average: null }} />))).toBe("No ratings yet.");
  });

  it("renders nothing when the summary couldn't be read", () => {
    expect(html(<RatingSummaryLine summary={null} />)).toBe("");
  });
});

describe("Stars", () => {
  it("fills whole stars, a half star and empty ones to the value", () => {
    const out = html(<Stars value={3.5} />);
    expect(out.match(/data-star="full"/g)).toHaveLength(3);
    expect(out.match(/data-star="half"/g)).toHaveLength(1);
    expect(out.match(/data-star="empty"/g)).toHaveLength(1);
  });
});
