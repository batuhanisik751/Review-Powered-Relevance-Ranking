import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";

import { formatDay, sourceName } from "@/lib/site/format";

import { Announcer } from "./Announcer";
import { SiteFooter } from "./SiteFooter";
import { SiteHeader } from "./SiteHeader";
import { SiteShell } from "./SiteShell";
import { ThemeToggleView } from "./ThemeToggle";

const DATES = { osm: "2026-12-08", overture: "2026-11-18" };

describe("site chrome", () => {
  it("layout has a skip link first and one main landmark", () => {
    const html = renderToStaticMarkup(
      <SiteShell dates={DATES}>
        <p>content</p>
      </SiteShell>,
    );
    const firstLink = html.match(/<a [^>]*>/)?.[0] ?? "";
    expect(firstLink).toContain('href="#main"');
    expect(html).toContain("Skip to results and content");
    expect(html.match(/<main/g)).toHaveLength(1);
    expect(html).toContain('<main id="main"');
    expect(html).toMatch(/<header[\s>]/);
    expect(html).toMatch(/<footer[\s>]/);
  });

  it("header links home, to the neighborhoods, the saved places and the two other pages", () => {
    const html = renderToStaticMarkup(<SiteHeader />);
    expect(html).toContain('href="/"');
    expect(html).toContain("bostonbites");
    expect(html).toContain('href="/neighborhoods"');
    expect(html).toContain('href="/saved"');
    expect(html).toContain('href="/how-it-works"');
    expect(html).toContain('href="/about"');
    expect(html).toMatch(/<nav [^>]*aria-label="Site"/);
  });

  it("header is the harbor band, the same on every page (decision F.23)", () => {
    const html = renderToStaticMarkup(<SiteHeader />);
    expect(html).toMatch(/<header class="band[ "]/);
  });

  it("header has the night mode button", () => {
    const html = renderToStaticMarkup(<SiteHeader />);
    expect(html).toMatch(/<button[^>]*type="button"[^>]*>[\s\S]*Night mode[\s\S]*<\/button>/);
  });

  it("header's order is the same for the Tab key as on the screen, where phones put the links last", () => {
    const html = renderToStaticMarkup(<SiteHeader />);
    expect(html.indexOf("<button")).toBeLessThan(html.indexOf("<nav"));
    expect(html).not.toMatch(/class="[^"]*\border-(first|last|\d)/);
  });

  it("night mode button says whether night mode is on, once the page knows", () => {
    const noop = () => {};
    const on = renderToStaticMarkup(<ThemeToggleView dark={true} onToggle={noop} />);
    const off = renderToStaticMarkup(<ThemeToggleView dark={false} onToggle={noop} />);
    const unknown = renderToStaticMarkup(<ThemeToggleView dark={null} onToggle={noop} />);
    expect(on).toContain('aria-pressed="true"');
    expect(off).toContain('aria-pressed="false"');
    expect(unknown).not.toMatch(/ aria-pressed="/);
    // Without scripts it can't work, so it takes no space (the layout's noscript style).
    expect(on).toContain("js-only");
    // The icon is decoration; the button's name is its words.
    expect(on).toMatch(/<svg[^>]*aria-hidden="true"/);
  });

  it("footer lists each source's date", () => {
    const html = renderToStaticMarkup(<SiteFooter dates={DATES} />);
    expect(html).toContain("Data as of");
    expect(html).toContain("OpenStreetMap: Dec 8, 2026");
    expect(html).toContain("Overture Maps Places: Nov 18, 2026");
  });

  it("footer renders without dates", () => {
    const html = renderToStaticMarkup(<SiteFooter dates={null} />);
    expect(html).not.toContain("Data as of");
    expect(html).toMatch(/<footer[\s>]/);
  });

  it("footer credits OpenStreetMap under the ODbL", () => {
    const html = renderToStaticMarkup(<SiteFooter dates={null} />);
    expect(html).toContain("© OpenStreetMap contributors");
    expect(html).toContain("ODbL");
    expect(html).toContain('href="/about#data"');
  });
});

describe("formatDay", () => {
  const tz = process.env.TZ;
  afterEach(() => {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  });

  it("never shifts the day", () => {
    process.env.TZ = "America/Los_Angeles";
    expect(formatDay("2026-01-01")).toBe("Jan 1, 2026");
    process.env.TZ = "Pacific/Kiritimati";
    expect(formatDay("2026-12-31")).toBe("Dec 31, 2026");
  });

  it("leaves text that isn't a date alone", () => {
    expect(formatDay("soon")).toBe("soon");
  });
});

describe("sourceName", () => {
  it("names sources as config/sources.json does, and falls back to the id", () => {
    expect(sourceName("osm")).toBe("OpenStreetMap");
    expect(sourceName("overture")).toBe("Overture Maps Places");
    expect(sourceName("wikivoyage")).toBe("Wikivoyage");
    expect(sourceName("other")).toBe("other");
  });
});

describe("Announcer", () => {
  it("is an empty polite live region in the server's page, so later words are a change", () => {
    const out = renderToStaticMarkup(<Announcer />);
    expect(out).toBe('<p role="status" aria-live="polite" class="sr-only" data-announcer="true"></p>');
  });
});
