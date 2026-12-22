/** 実行環境のタイムゾーンに関わらず、日本時間の日時の各要素を返す */
export function getJstParts(date: Date): { year: number; month: number; day: number; hour: number } {
  const jst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
  return {
    year: jst.getUTCFullYear(),
    month: jst.getUTCMonth() + 1,
    day: jst.getUTCDate(),
    hour: jst.getUTCHours(),
  };
}
