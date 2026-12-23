import { isHoliday } from "./holidays";

/** When a place is open: [start, end) minutes of the week from Monday 00:00 by its own clock, sorted and
 *  apart, as engine/hours.py reads them (decision F.35). Empty: never open. Null, elsewhere: not known. */
export type Week = [number, number][];

const DAY = 24 * 60;
export const WEEK = 7 * DAY;
export const QUARTER = 15;
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** Every place is in Greater Boston (config/cities.json), and the visitor's own zone may be another. */
const CLOCK = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  hourCycle: "h23",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
});

/** The week in Postgres's words, "{[480,900),[1920,2340)}". */
export function weekFrom(ranges: string | null | undefined): Week | null {
  if (ranges == null) return null;
  return Array.from(ranges.matchAll(/\[(\d+),(\d+)\)/g), ([, start, end]) => [Number(start), Number(end)]);
}

/** The date and the minute of the week by Boston's clock. */
function local(at: Date) {
  const part = Object.fromEntries(CLOCK.formatToParts(at).map(({ type, value }) => [type, Number(value)]));
  const { year, month, day } = part;
  const weekday = (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7; // Monday is 0
  return { year, month, day, minute: weekday * DAY + part.hour * 60 + part.minute };
}

export const minuteOfWeek = (at: Date): number => local(at).minute;

/** The start of the quarter hour `at` is in, as a minute of the week: what a search for places open now is
 *  kept under (decision F.36). */
export const quarterOf = (at: Date): number => Math.floor(minuteOfWeek(at) / QUARTER) * QUARTER;

export const isOpen = (week: Week, minute: number): boolean =>
  week.some(([start, end]) => start <= minute && minute < end);

/** A minute of the week's time: "10 PM", "2:30 PM", "noon", "midnight". */
export function clock(minute: number): string {
  const ofDay = minute % DAY;
  if (ofDay === 0) return "midnight";
  if (ofDay === DAY / 2) return "noon";
  const hour = Math.floor(ofDay / 60);
  const rest = ofDay % 60;
  return `${hour % 12 || 12}${rest ? `:${String(rest).padStart(2, "0")}` : ""} ${hour < 12 ? "AM" : "PM"}`;
}

/** The week with Sunday's late night as one range that ends after the week does. */
function joined(week: Week): Week {
  const last = week.at(-1);
  if (week.length < 2 || !last || week[0][0] !== 0 || last[1] !== WEEK) return week;
  return [...week.slice(1, -1), [last[0], WEEK + week[0][1]]];
}

/** Whether it is a day in Boston when hours often differ (decision F.37). */
export function holidayAt(at: Date): boolean {
  const { year, month, day } = local(at);
  return isHoliday(year, month, day);
}

export type HoursLabel = { open: boolean; text: string };

/** Whether a place is open at a moment and what comes next: "Open until 10 PM", "Closed, opens 8 AM
 *  tomorrow". On a day when hours often differ it says "usually" (decision F.37). */
export function hoursLabel(week: Week, at: Date): HoursLabel {
  if (week.length === 0) return { open: false, text: "Closed" };
  const { year, month, day, minute } = local(at);
  const today = Math.floor(minute / DAY);
  const holiday = (daysAway: number) => {
    const date = new Date(Date.UTC(year, month - 1, day + daysAway));
    return isHoliday(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  };

  // Early on Monday, Sunday's late night is found a week on.
  const ranges = joined(week);
  for (const now of [minute, minute + WEEK]) {
    const range = ranges.find(([start, end]) => start <= now && now < end);
    if (!range) continue;
    const around = (week.length === 1 && week[0][0] === 0 && week[0][1] === WEEK) || range[1] - now >= DAY;
    const hours = around ? "24 hours" : `until ${clock(range[1])}`;
    // Last night's hours, still running, are the day's before.
    const lastNight = !around && Math.floor(range[0] / DAY) < Math.floor(now / DAY);
    return { open: true, text: holiday(0) || (lastNight && holiday(-1)) ? `Usually open ${hours}` : `Open ${hours}` };
  }

  if (holiday(0)) return { open: false, text: "Usually closed now" };
  const next = week.find(([start]) => start > minute)?.[0] ?? week[0][0] + WEEK;
  const away = Math.floor(next / DAY) - today;
  const when = away === 0 ? "" : away === 1 ? " tomorrow" : `${away === 7 ? " next" : ""} ${DAYS[(today + away) % 7].slice(0, 3)}`;
  // "Midnight tomorrow" could be either end of the day.
  const time = next % DAY === 0 ? "12 AM" : clock(next);
  return { open: false, text: `Closed, ${holiday(away) ? "usually opens" : "opens"} ${time}${when}` };
}

/** Each day's hours, Monday first. A night that runs past midnight is the day's it began on; a stretch
 *  longer than a day is cut at each midnight. */
export function weekTable(week: Week): { day: string; hours: string }[] {
  const byDay: Week[] = DAYS.map(() => []);
  for (const [start, end] of joined(week)) {
    const cut = end - start > DAY;
    for (let from = start; from < end; ) {
      const to = cut ? Math.min(end, (Math.floor(from / DAY) + 1) * DAY) : end;
      byDay[Math.floor(from / DAY) % 7].push([from % WEEK, (from % WEEK) + to - from]);
      from = to;
    }
  }
  return DAYS.map((day, i) => {
    const ranges = byDay[i].sort((a, b) => a[0] - b[0]);
    const hours = ranges.map(([start, end]) =>
      start % DAY === 0 && end - start === DAY ? "Open 24 hours" : `${clock(start)} to ${clock(end)}`,
    );
    return { day, hours: hours.join(", ") || "Closed" };
  });
}
