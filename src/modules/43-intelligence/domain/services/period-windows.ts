/**
 * Calendar arithmetic on business dates `YYYY-MM-DD` (pure, UTC-based so no time zone can shift a day). The REPORT periods themselves are always resolved by Module 37; this only
 * derives the COMPARISON window and the monthly windows of a trend from a period Module 37 already resolved.
 */
const parse = (d: string): Date => new Date(`${d}T00:00:00Z`);
const format = (d: Date): string => d.toISOString().slice(0, 10);

export const addDays = (date: string, days: number): string => {
  const d = parse(date);
  d.setUTCDate(d.getUTCDate() + days);
  return format(d);
};
export const daysBetweenInclusive = (start: string, end: string): number => Math.round((parse(end).getTime() - parse(start).getTime()) / 86_400_000) + 1;
const lastDayOfMonth = (year: number, month0: number): number => new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
const pad = (n: number): string => String(n).padStart(2, '0');
export const monthKeyOf = (date: string): string => date.slice(0, 7);
export const firstOfMonth = (date: string): string => `${date.slice(0, 7)}-01`;

/** The first day of the month `offset` months away from the month of `date` (offset -1 = previous month). */
export function shiftMonth(date: string, offset: number): string {
  const y = Number(date.slice(0, 4));
  const m0 = Number(date.slice(5, 7)) - 1 + offset;
  const year = y + Math.floor(m0 / 12);
  const month0 = ((m0 % 12) + 12) % 12;
  return `${year}-${pad(month0 + 1)}-01`;
}

export const endOfMonth = (date: string): string => {
  const y = Number(date.slice(0, 4));
  const m0 = Number(date.slice(5, 7)) - 1;
  return `${date.slice(0, 7)}-${pad(lastDayOfMonth(y, m0))}`;
};

export interface DateWindow {
  readonly startDate: string;
  readonly endDate: string;
}

/**
 * The window a period is compared with (methodology, stated in every answer):
 *  - a period that starts on the 1st and ends in the same month (THIS_MONTH, LAST_MONTH, a CUSTOM month or part of one): the SAME days of the previous month
 *    (1st to the same day number, cut at the end of that month). THIS_MONTH (1st..today) is thus compared with the 1st..same day of last month;
 *  - any other dated period: the window of the same number of days that ends the day before it starts;
 *  - a period with no dates (ACROSS_TIME): no comparison (null).
 */
export function comparisonWindowOf(period: { startDate: string | null; endDate: string | null }): DateWindow | null {
  if (period.startDate === null || period.endDate === null) return null;
  const { startDate, endDate } = period;
  if (startDate.endsWith('-01') && monthKeyOf(startDate) === monthKeyOf(endDate)) {
    const previousStart = shiftMonth(startDate, -1);
    const day = Number(endDate.slice(8, 10));
    const lastDay = Number(endOfMonth(previousStart).slice(8, 10));
    return { startDate: previousStart, endDate: `${previousStart.slice(0, 7)}-${pad(Math.min(day, lastDay))}` };
  }
  const length = daysBetweenInclusive(startDate, endDate);
  return { startDate: addDays(startDate, -length), endDate: addDays(startDate, -1) };
}

/** The calendar months of a trend, oldest first, ending with the month of `today`; the current month ends `today` (partial). */
export function monthlyWindows(today: string, months: number): Array<DateWindow & { readonly month: string; readonly partial: boolean }> {
  const out: Array<DateWindow & { month: string; partial: boolean }> = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    const start = shiftMonth(today, -i);
    const isCurrent = i === 0;
    const end = isCurrent ? today : endOfMonth(start);
    out.push({ month: monthKeyOf(start), startDate: start, endDate: end, partial: isCurrent && end !== endOfMonth(start) });
  }
  return out;
}
