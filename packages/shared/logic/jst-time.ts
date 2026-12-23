// packages/shared/logic/jst-time.ts
// 日本時間での時間帯・季節・日付の言い方

function jstParts(now: Date) {
  const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  return { month: jst.getUTCMonth() + 1, day: jst.getUTCDate(), hour: jst.getUTCHours() };
}

export function getTimeOfDay(now: Date): string {
  const { hour } = jstParts(now);
  if (hour >= 6 && hour < 11) return '朝';
  if (hour >= 11 && hour < 16) return '昼';
  if (hour >= 16 && hour < 20) return '夕方';
  return '夜';
}

export function getSeasonOfMonth(month: number): string {
  if (month >= 3 && month <= 5) return '春';
  if (month >= 6 && month <= 8) return '夏';
  if (month >= 9 && month <= 11) return '秋';
  return '冬';
}

/** 例: 12月24日（冬）の夜 */
export function describeNow(now: Date): string {
  const { month, day } = jstParts(now);
  return `${month}月${day}日（${getSeasonOfMonth(month)}）の${getTimeOfDay(now)}`;
}
