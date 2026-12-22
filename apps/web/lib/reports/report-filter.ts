export type ReportCategory = 'conversation' | 'consult' | 'other';
export type ReportCategoryFilter = '' | 'conversation' | 'consult';

export type ReportFilters = {
  /** YYYY-MM-DD（端末の時刻での日付） */
  date: string;
  charA: string;
  charB: string;
  category: ReportCategoryFilter;
  changeKind: string;
};

type FilterableReportItem = {
  at: string;
  a?: string;
  b?: string;
  category: ReportCategory;
  chips: { kind: string }[];
};

/** ISO 日時（UTC）を、画面に表示している時刻と同じ端末の時刻での日付に直す */
export function toLocalDateKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function matchesReportFilters(item: FilterableReportItem, filters: ReportFilters): boolean {
  const { date, charA, charB, category, changeKind } = filters;
  if (date && toLocalDateKey(item.at) !== date) return false;
  if (charA && item.a !== charA && item.b !== charA) return false;
  if (charB && item.a !== charB && item.b !== charB) return false;
  if (category && item.category !== category) return false;
  if (changeKind && !item.chips.some((chip) => chip.kind === changeKind)) return false;
  return true;
}
