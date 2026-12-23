import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { Week } from "@/lib/hours";

import { Hours } from "./Hours";
import { OpenLabel, OpenLine } from "./OpenLabel";

// When a place is open (decision F.35): the line on cards, and the place page's section.

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>).replace(/&#x27;/g, "'");
const text = (out: string) => out.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const LUNCH: Week = [[690, 870]]; // Monday 11:30 to 14:30
const monday = (hour: number) => new Date(Date.UTC(2027, 0, 4, hour + 5));

describe("the open or closed line", () => {
  it("says it in words, with a mark that is not the only sign", () => {
    const open = html(<OpenLine hours={LUNCH} now={monday(12)} />);
    expect(text(open)).toContain("Open until 2:30 PM");
    expect(open).toContain("text-match");
    expect(open).toMatch(/<span aria-hidden="true"/);
    const closed = html(<OpenLine hours={LUNCH} now={monday(9)} />);
    expect(text(closed)).toContain("Closed, opens 11:30 AM");
    expect(closed).not.toContain("text-match");
  });

  it("in the server's page keeps its room but says nothing about now, which may be kept for hours", () => {
    const out = html(<OpenLabel hours={LUNCH} />);
    expect(out).toMatch(/^<p [^>]*>\u00a0/);
    expect(out).not.toMatch(/Open|Closed|AM|PM/);
    // Shown only where scripts are off.
    expect(out).toMatch(/class="hidden noscript:inline">Hours are on this place's page\.</);
  });

  it("isn't there for a place whose hours aren't known, in any form", () => {
    expect(html(<OpenLabel hours={null} />)).toBe("");
    expect(html(<OpenLabel hours={undefined} />)).toBe(""); // an answer from an older deploy
  });

  it("is there for a place that never opens", () => {
    expect(text(html(<OpenLine hours={[]} now={monday(12)} />))).toContain("Closed");
  });
});

describe("the place page's hours", () => {
  it("has the week as a table that needs no scripts, and where it comes from", () => {
    const out = html(<Hours hours={LUNCH} written="Mo 11:30-14:30" />);
    expect(out.match(/<th scope="row"/g)).toHaveLength(7);
    expect(text(out)).toContain("Monday 11:30 AM to 2:30 PM Tuesday Closed");
    expect(out).toMatch(/<caption[^>]*>Opening hours by day<\/caption>/);
    expect(text(out)).toContain("From OpenStreetMap, the public map that volunteers edit.");
    expect(text(out)).toContain("can be out of date, and often differ on holidays");
    expect(out).toContain('href="#features"');
  });

  it("shows hours it couldn't read as they are written, as text, and says so", () => {
    const out = html(<Hours hours={null} written={'May-Sep: Mo 10:00+ "<b>ask</b>"'} />);
    expect(out).toContain("May-Sep: Mo 10:00+ &quot;&lt;b&gt;ask&lt;/b&gt;&quot;");
    expect(text(out)).toContain("bostonbites can't be sure what they mean");
    expect(out).not.toContain("<table");
    const long = html(<Hours hours={null} written={"x".repeat(255)} />);
    expect(long).toContain(`${"x".repeat(200)}\u2026`);
    expect(long).not.toContain("x".repeat(201));
  });

  it("says when there are none, which is most places", () => {
    expect(text(html(<Hours hours={null} written={null} />))).toBe(
      "Hours aren't listed. bostonbites takes them from OpenStreetMap, and has none for this place.",
    );
  });
});
