import { describe, expect, it } from 'vitest';
import { matchesReportFilters, type ReportFilters } from '@/lib/reports/report-filter';

const none: ReportFilters = { date: '', charA: '', charB: '', category: '', changeKind: '' };
const conversation = {
  at: '2026-12-22T08:18:05.000Z', a: 'mio', b: 'souta', category: 'conversation' as const, chips: [{ kind: '好感度' }],
};
const consult = {
  at: '2026-12-22T01:45:22.000Z', a: 'souta', category: 'consult' as const, chips: [{ kind: '信頼度' }],
};
const match = (filters: Partial<ReportFilters>) =>
  [conversation, consult].filter((item) => matchesReportFilters(item, { ...none, ...filters }));

describe('matchesReportFilters', () => {
  it('種類で会話と相談を絞り込む', () => {
    expect(match({})).toEqual([conversation, consult]);
    expect(match({ category: 'conversation' })).toEqual([conversation]);
    expect(match({ category: 'consult' })).toEqual([consult]);
  });

  it('他の条件と組み合わせられる', () => {
    expect(match({ charA: 'souta', category: 'consult' })).toEqual([consult]);
    expect(match({ charA: 'mio', category: 'consult' })).toEqual([]);
    expect(match({ category: 'consult', changeKind: '信頼度' })).toEqual([consult]);
  });

  it('日付は UTC ではなく端末の時刻で判定する（日本では朝9時前の出来事が前日扱いにならない）', () => {
    const earlyMorning = { ...conversation, at: new Date(2026, 11, 22, 8, 30).toISOString() };
    const lateNight = { ...conversation, at: new Date(2026, 11, 22, 23, 30).toISOString() };
    for (const item of [earlyMorning, lateNight]) {
      expect(matchesReportFilters(item, { ...none, date: '2026-12-22' })).toBe(true);
      expect(matchesReportFilters(item, { ...none, date: '2026-12-21' })).toBe(false);
    }
  });
});
