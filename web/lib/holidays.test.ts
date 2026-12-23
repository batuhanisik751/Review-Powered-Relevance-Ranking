import { describe, expect, it } from "vitest";

import { isHoliday } from "./holidays";

describe("days on which hours often differ", () => {
  const days = (year: number) => {
    const out: string[] = [];
    for (const d = new Date(Date.UTC(year, 0, 1)); d.getUTCFullYear() === year; d.setUTCDate(d.getUTCDate() + 1)) {
      if (isHoliday(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())) out.push(d.toISOString().slice(5, 10));
    }
    return out;
  };

  it("are the state's legal holidays and the two eves", () => {
    expect(days(2027)).toEqual([
      "01-01", // New Year's Day
      "01-18", // third Monday of January
      "02-15", // third Monday of February
      "04-19", // third Monday of April
      "05-31", // last Monday of May
      "06-19",
      "07-04", // a Sunday, so...
      "07-05", // ...the Monday after counts too
      "09-06", // first Monday of September
      "10-11", // second Monday of October
      "11-11",
      "11-25", // fourth Thursday of November
      "12-24",
      "12-25",
      "12-31",
    ]);
  });

  it("find a last Monday that is the month's fourth, and a holiday kept on a Monday", () => {
    // 2028: May has five Mondays, 2026: four; 2022-12-25 was a Sunday.
    expect(days(2028)).toContain("05-29");
    expect(days(2026)).toContain("05-25");
    expect(days(2022).filter((d) => d.startsWith("12"))).toEqual(["12-24", "12-25", "12-26", "12-31"]);
  });
});
