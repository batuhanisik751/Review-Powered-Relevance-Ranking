import { describe, expect, it } from "vitest";

import { holidayAt, hoursLabel, isOpen, minuteOfWeek, quarterOf, type Week, weekFrom, weekTable } from "./hours";

const [MO, TU, WE, TH, FR, SA, SU] = [0, 1, 2, 3, 4, 5, 6].map((d) => d * 1440);
const h = (hour: number, minute = 0) => hour * 60 + minute;
const daily = (start: number, end: number): Week => [0, 1, 2, 3, 4, 5, 6].map((d) => [d * 1440 + start, d * 1440 + end]);
const ALWAYS: Week = [[0, 10080]];

/** A moment by Boston's clock. In January the city is 5 hours behind UTC. 2027-01-04 is a Monday, and
 *  no day of that week is a holiday. */
const jan = (day: number, hour: number, minute = 0) => new Date(Date.UTC(2027, 0, day, hour + 5, minute));

describe("the week a place is open", () => {
  it("reads Postgres's ranges, and tells never open from unknown", () => {
    expect(weekFrom("{[0,60),[480,900)}")).toEqual([[0, 60], [480, 900]]);
    expect(weekFrom("{}")).toEqual([]);
    expect(weekFrom(null)).toBeNull();
    expect(weekFrom(undefined)).toBeNull();
  });

  it("counts the minutes from Monday 00:00 by Boston's clock, whatever the machine's zone", () => {
    expect(minuteOfWeek(jan(4, 0))).toBe(0);
    expect(minuteOfWeek(jan(4, 9, 41))).toBe(h(9, 41));
    expect(minuteOfWeek(jan(10, 23, 59))).toBe(10079);
    // Summer time: 16:00 UTC is noon in July.
    expect(minuteOfWeek(new Date("2027-07-05T16:00:00Z"))).toBe(h(12));
  });

  it("follows the clock through both of the year's changes", () => {
    // 2027-03-14, a Sunday: 01:59 EST is followed by 03:00 EDT.
    expect(minuteOfWeek(new Date("2027-03-14T06:59:00Z"))).toBe(SU + h(1, 59));
    expect(minuteOfWeek(new Date("2027-03-14T07:00:00Z"))).toBe(SU + h(3));
    // 2027-11-07, a Sunday: 01:30 comes twice.
    expect(minuteOfWeek(new Date("2027-11-07T05:30:00Z"))).toBe(SU + h(1, 30));
    expect(minuteOfWeek(new Date("2027-11-07T06:30:00Z"))).toBe(SU + h(1, 30));
  });

  it("cuts a moment to its quarter hour", () => {
    expect(quarterOf(jan(4, 9, 0))).toBe(h(9));
    expect(quarterOf(jan(4, 9, 14))).toBe(h(9));
    expect(quarterOf(jan(4, 9, 15))).toBe(h(9, 15));
    expect(quarterOf(jan(10, 23, 59))).toBe(10065);
  });

  it("is open from the first minute to just before the last", () => {
    const week: Week = [[MO + h(8), MO + h(17)]];
    expect([h(7, 59), h(8), h(16, 59), h(17)].map((m) => isOpen(week, m))).toEqual([false, true, true, false]);
    expect(isOpen([], 0)).toBe(false);
    expect(isOpen(ALWAYS, 10079)).toBe(true);
  });
});

describe("the label", () => {
  const at = (week: Week, when: Date) => hoursLabel(week, when);

  it("says until when a place is open", () => {
    expect(at(daily(h(11), h(22)), jan(5, 12))).toEqual({ open: true, text: "Open until 10 PM" });
    expect(at(daily(h(7), h(14, 30)), jan(5, 12)).text).toBe("Open until 2:30 PM");
    expect(at(daily(h(7), h(12)), jan(5, 9)).text).toBe("Open until noon");
    expect(at(daily(h(17), h(24)), jan(5, 18)).text).toBe("Open until midnight");
  });

  it("carries a late night past midnight, and Sunday's into Monday", () => {
    const week: Week = [[0, h(1, 30)], [FR + h(17), SA + h(2)], [SU + h(18), 10080]];
    expect(at(week, jan(8, 23)).text).toBe("Open until 2 AM"); // Friday
    expect(at(week, jan(9, 1)).text).toBe("Open until 2 AM"); // Saturday, early
    expect(at(week, jan(10, 20)).text).toBe("Open until 1:30 AM"); // Sunday
    expect(at(week, jan(4, 1)).text).toBe("Open until 1:30 AM"); // Monday, early
  });

  it("says when a closed place opens next: today, tomorrow, on a day, or next week", () => {
    const week: Week = [[MO + h(8), MO + h(9)], [WE + h(17), WE + h(22)]];
    expect(at(week, jan(6, 12))).toEqual({ open: false, text: "Closed, opens 5 PM" });
    expect(at(week, jan(5, 12)).text).toBe("Closed, opens 5 PM tomorrow");
    expect(at(week, jan(4, 12)).text).toBe("Closed, opens 5 PM Wed");
    expect(at(week, jan(7, 12)).text).toBe("Closed, opens 8 AM Mon");
    expect(at(week, jan(10, 12)).text).toBe("Closed, opens 8 AM tomorrow"); // Sunday to Monday
    expect(at([[MO + h(8), MO + h(9)]], jan(4, 12)).text).toBe("Closed, opens 8 AM next Mon");
  });

  it("knows around the clock and never", () => {
    expect(at(ALWAYS, jan(5, 3))).toEqual({ open: true, text: "Open 24 hours" });
    expect(at([[MO, SA]], jan(5, 3)).text).toBe("Open 24 hours"); // Tuesday of a week open Monday to Friday
    expect(at([[MO, SA]], jan(8, 20)).text).toBe("Open until midnight");
    expect(at([], jan(5, 3))).toEqual({ open: false, text: "Closed" });
  });

  it("promises less on a holiday", () => {
    // 2026-12-25, a Friday.
    const noon = new Date("2026-12-25T17:00:00Z");
    expect(at(daily(h(11), h(22)), noon)).toEqual({ open: true, text: "Usually open until 10 PM" });
    expect(at(ALWAYS, noon).text).toBe("Usually open 24 hours");
    expect(at(daily(h(17), h(22)), noon)).toEqual({ open: false, text: "Usually closed now" });
    // The evening before Thanksgiving: the next opening falls on the holiday.
    const eve = new Date("2027-11-25T01:00:00Z"); // Wednesday 8 PM
    expect(at(daily(h(8), h(17)), eve).text).toBe("Closed, usually opens 8 AM tomorrow");
  });
});

it("a holiday is one by Boston's date, not UTC's", () => {
  expect(holidayAt(new Date("2026-12-24T04:30:00Z"))).toBe(false); // still the 23rd in Boston
  expect(holidayAt(new Date("2026-12-24T05:30:00Z"))).toBe(true);
  expect(holidayAt(new Date("2026-12-26T04:30:00Z"))).toBe(true); // still the 25th
});

describe("the week as a table", () => {
  const rows = (week: Week) => weekTable(week).map((r) => `${r.day}: ${r.hours}`);

  it("gives each day its hours, Monday first", () => {
    const week: Week = [
      [MO + h(11, 30), MO + h(14, 30)],
      [MO + h(17), MO + h(22)],
      [TU + h(7), TU + h(24)],
      [TH, FR],
      [FR + h(17), SA + h(2)],
    ];
    expect(rows(week)).toEqual([
      "Monday: 11:30 AM to 2:30 PM, 5 PM to 10 PM",
      "Tuesday: 7 AM to midnight",
      "Wednesday: Closed",
      "Thursday: Open 24 hours",
      "Friday: 5 PM to 2 AM",
      "Saturday: Closed",
      "Sunday: Closed",
    ]);
  });

  it("puts Sunday's late night on Sunday", () => {
    const table = rows([[0, h(1)], [SU + h(18), 10080]]);
    expect(table[0]).toBe("Monday: Closed");
    expect(table[6]).toBe("Sunday: 6 PM to 1 AM");
  });

  it("splits what lasts longer than a day at midnight", () => {
    const table = rows([[FR + h(17), SU + h(2)]]);
    expect(table.slice(4)).toEqual(["Friday: 5 PM to midnight", "Saturday: Open 24 hours", "Sunday: midnight to 2 AM"]);
    expect(new Set(rows(ALWAYS).map((r) => r.split(": ")[1]))).toEqual(new Set(["Open 24 hours"]));
    expect(rows([])).toEqual(expect.arrayContaining(["Monday: Closed", "Sunday: Closed"]));
  });
});
