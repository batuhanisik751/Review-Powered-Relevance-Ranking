import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import About from "@/app/about/page";
import HowItWorks from "@/app/how-it-works/page";
import { PREFER, WEIGHTS } from "@/lib/search/config";
import type { MetricValue, SplitMetrics } from "@/lib/site/data";

import { IntentChart } from "./IntentChart";
import { MetricsTable } from "./MetricsTable";
import { Pipeline } from "./Pipeline";
import { Results } from "./Results";
import { WorstQueries } from "./WorstQueries";

const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const REPO = "https://github.com/batuhanisik751/Review-Powered-Relevance-Ranking";

const m = (mean: number | null, ciLow: number | null = null, ciHigh: number | null = null): MetricValue => ({
  mean,
  ciLow,
  ciHigh,
  n: mean === null ? 0 : 40,
});

const SPLIT: SplitMetrics = {
  split: "dev",
  createdAt: "2026-12-20T21:00:00-05:00",
  gitSha: "abc1234",
  indexVersion: 6,
  queries: 40,
  baseline: "legacy_minilm_location",
  systems: [
    {
      system: "hybrid",
      metrics: {
        "ndcg@10": m(0.612, 0.54, 0.68),
        "mrr@10": m(0.7, 0.61, 0.79),
        "p@5": m(0.5, 0.42, 0.58),
        "recall@50": m(null),
        "judged@10": m(0.95, 0.92, 0.97),
      },
    },
    {
      system: "legacy_minilm_location",
      metrics: {
        "ndcg@10": m(0.401, 0.33, 0.47),
        "mrr@10": m(0.45, 0.37, 0.53),
        "p@5": m(0.3, 0.24, 0.36),
        "recall@50": m(0.2, 0.15, 0.25),
        "judged@10": m(0.91, 0.88, 0.94),
      },
    },
  ],
  byIntent: [
    { intent: "cuisine", queries: 12, systems: { hybrid: 0.734, legacy_minilm_location: 0.512 } },
    { intent: "attribute", queries: 9, systems: { hybrid: 0.601, legacy_minilm_location: 0.288 } },
    { intent: "vibe", queries: 7, systems: { hybrid: 0.455, legacy_minilm_location: 0.391 } },
    { intent: "dish", queries: 8, systems: { hybrid: 0.66, legacy_minilm_location: 0.402 } },
    { intent: "location", queries: 6, systems: { hybrid: 0.581, legacy_minilm_location: 0.477 } },
    { intent: "combined", queries: 0, systems: { hybrid: null, legacy_minilm_location: null } },
  ],
  worst: [
    { queryId: "d07", text: "vegan brunch", ndcg10: 0.1234 },
    { queryId: "d21", text: "quiet cafe with wifi", ndcg10: 0.25 },
  ],
};

describe("Results", () => {
  it("pending metrics show a pending note, not an empty table", () => {
    const out = html(<Results metrics={{ status: "pending" }} />);
    expect(out).toContain("The evaluation runs once the labeled query set is done.");
    expect(out).toContain(`href="${REPO}/blob/main/docs/EVAL.md"`);
    expect(out).not.toContain("<table");
    expect(out).not.toContain("<svg");
  });

  it("ready metrics show each split's table, the comparison with the 2025 system, the chart and the worst queries", () => {
    const out = html(<Results metrics={{ status: "ready", splits: { dev: SPLIT } }} />);
    expect(out).toContain("<table");
    expect(out).toContain("40 dev queries");
    expect(out).toContain("bostonbites scored 0.612 (95% interval 0.540–0.680); the 2025 course system scored 0.401");
    expect(out).toContain('role="img"');
    expect(out).toContain("vegan brunch");
  });
});

describe("MetricsTable", () => {
  it("ready metrics show the table with CIs and dashes for null", () => {
    const out = html(<MetricsTable split={SPLIT} />);
    expect(out).toMatch(/<caption[^>]*>[^<]*nDCG@10/);
    expect(out).toContain("0.612 (0.540–0.680)");
    // hybrid has no Recall@50: a dash, never 0 or NaN.
    expect(out).toContain("—");
    expect(out).not.toContain("NaN");
    expect(out.match(/<th scope="col"/g)).toHaveLength(6);
  });

  it('the baseline row is named "2025 course system"', () => {
    const out = html(<MetricsTable split={SPLIT} />);
    expect(out).toContain('<th scope="row">2025 course system</th>');
    expect(out).not.toContain("legacy_minilm_location</th>");
  });
});

describe("IntentChart", () => {
  it("intent chart has a data table with the same values", () => {
    const out = html(<IntentChart split={SPLIT} />);
    expect(out).toMatch(/<svg[^>]*role="img"[^>]*aria-labelledby="[^"]+"/);
    expect(out).toMatch(/<title id="[^"]+">nDCG@10 by intent/);
    expect(out).toContain("<desc");
    const table = out.slice(out.indexOf("<table"));
    const chart = out.slice(0, out.indexOf("<table"));
    for (const row of SPLIT.byIntent!) {
      for (const value of Object.values(row.systems)) {
        if (value === null) continue;
        expect(table).toContain(`>${value.toFixed(3)}<`);
        expect(chart).toContain(value.toFixed(3));
      }
    }
    // An intent with no scored query has no bar, and the table says why.
    expect(table).toContain("No scored queries");
    expect(chart.match(/<path[^>]*data-value/g)).toHaveLength(10);
  });
});

describe("WorstQueries", () => {
  it("worst queries list text and score", () => {
    const out = html(<WorstQueries split={SPLIT} />);
    expect(out).toContain("<ol");
    expect(out).toContain("“vegan brunch”");
    expect(out).toContain("0.123");
    expect(out.indexOf("vegan brunch")).toBeLessThan(out.indexOf("quiet cafe with wifi"));
  });
});

describe("Pipeline", () => {
  it("the diagram has a text alternative and an ordered list of the same steps", () => {
    const out = html(<Pipeline />);
    expect(out).toMatch(/<svg[^>]*role="img"/);
    const steps = [...out.matchAll(/<li[^>]*><strong[^>]*>([^<]+)<\/strong>/g)].map((x) => x[1]);
    expect(steps.length).toBeGreaterThanOrEqual(4);
    expect(out).toContain("<ol");
    for (const step of steps) expect(out.slice(0, out.indexOf("<ol"))).toContain(`>${step}<`);
  });
});

describe("About on ratings (decision F.25)", () => {
  it("says what a rating stores, that this device's note is never sent, and that ratings aren't verified", () => {
    const text = html(<About />)
      .replace(/<[^>]+>/g, "")
      .replace(/&#x27;/g, "'");
    expect(text).toContain("Ratings store the place, the stars and the time, and nothing about you");
    expect(text).toContain("never sent");
    expect(text).toContain("aren't verified");
  });
});

describe("About on saved places (decisions F.26 and F.27)", () => {
  it("says where the lists are kept, and what a shared link does and doesn't tell the site", () => {
    const text = html(<About />)
      .replace(/<[^>]+>/g, "")
      .replace(/&#x27;/g, "'");
    expect(text).toContain("Your saved places stay in your browser");
    expect(text).toContain("A shared list is in the link itself");
    expect(text).toContain("which it answers and doesn't store");
  });
});

describe("About on fixing a listing (decision F.29)", () => {
  it("says the link sends nothing by itself, and that a note is public", () => {
    const text = html(<About />)
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ");
    expect(text).toContain("is a plain link to OpenStreetMap: the site sends it nothing");
    expect(text).toContain("a note you leave there is public");
  });
});

describe("How it works intro", () => {
  it("says the test searches were graded by a written rubric, as its limits say, not by a person", () => {
    const text = html(<HowItWorks />).replace(/<[^>]+>/g, "");
    expect(text).not.toContain("a person graded");
  });
});

describe("About", () => {
  it("about credits the team, links every source license and the ODbL download, and has the privacy and accessibility notes", () => {
    const out = html(<About />);
    expect(out).toContain("Started as a 2025 course project by Agasti Mhatre, Praveen, Tanmay and the repository&#x27;s maintainer.");
    expect(out).toContain(`href="${REPO}/tree/course-project-2025"`);
    for (const href of [
      "https://cdla.dev/permissive-2-0/",
      "https://www.apache.org/licenses/LICENSE-2.0",
      "https://creativecommons.org/publicdomain/zero/1.0/",
      "https://opensource.foursquare.com/places-notice-txt/",
      "https://www.openstreetmap.org/copyright",
      "https://opendatacommons.org/licenses/odbl/1-0/",
      "https://creativecommons.org/licenses/by-sa/4.0/",
      `${REPO}/releases`,
    ]) {
      expect(out).toContain(`href="${href}"`);
    }
    expect(out).toContain("© OpenStreetMap contributors");
    expect(out).toContain("Overture Maps Foundation, overturemaps.org");
    expect(out).toMatch(/location[^<]*used for that one search only[^<]*never stored or logged/i);
    expect(out).toMatch(/Votes store the query, the place, the vote and the time/);
    expect(out).toContain("OpenFreeMap");
    // DATA_SOURCES §4: the position isn't sent, but the tiles asked for show the area.
    expect(out).toMatch(/after you use your location, the tiles your browser asks for are around you/i);
    expect(out).toContain("WCAG 2.2");
    expect(out).toContain(`href="${REPO}/issues"`);
  });
});

describe("How it works", () => {
  it("explains the relevance score: its three parts, their weights from the config, and what it compares", () => {
    const out = html(<HowItWorks />);
    const start = out.indexOf('id="relevance-score"');
    expect(start).toBeGreaterThanOrEqual(0);
    const section = out.slice(start, out.indexOf("</section>", start));
    for (const part of ["Description match", "Distance", "Features"]) expect(section).toContain(part);
    for (const w of [WEIGHTS.rel, WEIGHTS.dist, WEIGHTS.area.dist, WEIGHTS.attr, WEIGHTS.freeRadiusKm]) {
      expect(section).toContain(String(w));
    }
    expect(section).toMatch(new RegExp(`slider raises that weight to ${PREFER.balanced.dist}, or ${PREFER.closest.dist} at Closest`));
    expect(section).toContain("compares places within one search");
    expect(section).toContain("or first in the only list");
  });
});
