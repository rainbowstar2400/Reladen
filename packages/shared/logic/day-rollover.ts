// packages/shared/logic/day-rollover.ts
// 設定の「1日の区切り」に従って、日付を判定する

/** 設定で選べる区切りの時刻（日本時間） */
export const DAY_ROLLOVERS = ["00:00", "04:00", "05:00", "06:00", "07:00", "08:00"] as const;
export type DayRollover = (typeof DAY_ROLLOVERS)[number];
export const DEFAULT_DAY_ROLLOVER: DayRollover = "05:00";

const HOUR_MS = 60 * 60 * 1000;

function logicalDay(date: Date, rollover: DayRollover): number {
  const shifted = date.getTime() + (9 - Number(rollover.slice(0, 2))) * HOUR_MS;
  return Math.floor(shifted / (24 * HOUR_MS));
}

/** 2つの時刻が、区切りの時刻で分けた同じ「1日」に入るか */
export function isSameLogicalDay(a: Date, b: Date, rollover: DayRollover): boolean {
  return logicalDay(a, rollover) === logicalDay(b, rollover);
}

/** 次に「1日」が切り替わる時刻 */
export function nextRollover(now: Date, rollover: DayRollover): Date {
  const offset = (9 - Number(rollover.slice(0, 2))) * HOUR_MS;
  return new Date((logicalDay(now, rollover) + 1) * 24 * HOUR_MS - offset);
}
