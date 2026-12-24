import { describe, expect, it } from 'vitest';
import { compareResidentName, matchesResidentName } from '@repo/shared/logic/resident-name';

const aoi = { name: '葵', yomigana: 'あおい' };

describe('住人の名前で探す', () => {
  it.each(['葵', 'あお', 'アオイ', ' あおい '])('「%s」で見つかる', (term) => {
    expect(matchesResidentName(aoi, term)).toBe(true);
  });

  it('当てはまらない文字では見つからない', () => {
    expect(matchesResidentName(aoi, 'かえで')).toBe(false);
  });

  it('何も入力していなければ、全員が当てはまる', () => {
    expect(matchesResidentName(aoi, '')).toBe(true);
  });

  it('よみがながない住人は、名前だけで探す', () => {
    expect(matchesResidentName({ name: '葵', yomigana: null }, '葵')).toBe(true);
    expect(matchesResidentName({ name: '葵' }, 'あおい')).toBe(false);
  });
});

describe('名前順に並べる', () => {
  const sort = (list: Array<{ name: string; yomigana?: string | null }>) =>
    [...list].sort(compareResidentName).map((r) => r.name);

  it('よみがなの五十音順に並べる', () => {
    expect(sort([
      { name: '湊', yomigana: 'みなと' },
      { name: '楓', yomigana: 'カエデ' },
      aoi,
    ])).toEqual(['葵', '楓', '湊']);
  });

  it('よみがながない住人は、名前をよみがなの代わりに使う', () => {
    expect(sort([{ name: '湊', yomigana: 'みなと' }, { name: 'さくら' }, aoi])).toEqual(['葵', 'さくら', '湊']);
  });
});
