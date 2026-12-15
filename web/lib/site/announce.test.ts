import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { announce, ANNOUNCE_DELAY_MS, announcement, subscribeAnnouncement } from "./announce";

describe("announce", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it("empties the live region, then puts the words in, so they arrive as a change", () => {
    announce("Page 1 of 5 for “pizza”");
    expect(announcement()).toBe("");
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS);
    expect(announcement()).toBe("Page 1 of 5 for “pizza”");
  });

  it("the same words again are announced again (the same search twice)", () => {
    const seen: string[] = [];
    const stop = subscribeAnnouncement(() => seen.push(announcement()));
    announce("Nothing matched.");
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS);
    announce("Nothing matched.");
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS);
    stop();
    expect(seen).toEqual(["", "Nothing matched.", "", "Nothing matched."]);
  });

  it("a newer message replaces one still waiting", () => {
    announce("Page 1 of 5");
    announce("Page 2 of 5");
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS);
    expect(announcement()).toBe("Page 2 of 5");
  });
});
