/** Days on which a place's usual hours often don't hold, so the site says so (decision F.37):
 *  - Massachusetts' legal holidays (M.G.L. c. 4, s. 7, cl. 18): five dates, each also kept on the
 *    Monday after when it is a Sunday, and six Mondays. The two it gives Suffolk County alone
 *    (March 17, June 17) are left out: the same law keeps offices open on them.
 *  - Thanksgiving, which that law names without a date: the fourth Thursday of November (5 U.S.C. 6103).
 *  - December 24 and 31. No law names them; many places close early. */

const MONDAY = 1;
const THURSDAY = 4;

const DATES = [[1, 1], [6, 19], [7, 4], [11, 11], [12, 25]];
const EVES = [[12, 24], [12, 31]];
/** [month, weekday, which one of the month's]. */
const WEEKDAYS = [[1, MONDAY, 3], [2, MONDAY, 3], [4, MONDAY, 3], [9, MONDAY, 1], [10, MONDAY, 2], [11, THURSDAY, 4]];
const MEMORIAL_MONTH = 5; // its last Monday, so one with fewer than 7 days of the month after it

const has = (dates: number[][], month: number, day: number) => dates.some(([m, d]) => m === month && d === day);

/** Whether hours often differ on this calendar day. month is 1 to 12. */
export function isHoliday(year: number, month: number, day: number): boolean {
  if (has(DATES, month, day) || has(EVES, month, day)) return true;
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  if (weekday === MONDAY) {
    const sunday = new Date(Date.UTC(year, month - 1, day - 1));
    if (has(DATES, sunday.getUTCMonth() + 1, sunday.getUTCDate())) return true;
    if (month === MEMORIAL_MONTH && day + 7 > 31) return true;
  }
  return WEEKDAYS.some(([m, w, nth]) => m === month && w === weekday && Math.ceil(day / 7) === nth);
}
