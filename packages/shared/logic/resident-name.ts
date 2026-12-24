// packages/shared/logic/resident-name.ts
// 住人の名前での検索と並び替え。よみがながあれば、それも使う

export type NamedResident = { name: string; yomigana?: string | null };

/** カタカナをひらがなに揃える。半角カタカナも直す */
export function toHiragana(text: string): string {
  return text.normalize("NFKC").replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

/** 比べるために、ひらがなに揃え、空白を除く */
function normalize(text: string): string {
  return toHiragana(text).replace(/\s+/g, "");
}

/** 名前かよみがなに、探している文字が入っているか。何も入力していなければ全員が当てはまる */
export function matchesResidentName(resident: NamedResident, term: string): boolean {
  const target = normalize(term);
  return [resident.name, resident.yomigana ?? ""].some((text) => normalize(text).includes(target));
}

/** 名前順（よみがなの五十音順）。よみがながなければ、名前をそのまま使う */
export function compareResidentName(a: NamedResident, b: NamedResident): number {
  const key = (r: NamedResident) => normalize(r.yomigana ?? "") || normalize(r.name);
  return key(a).localeCompare(key(b), "ja-JP") || a.name.localeCompare(b.name, "ja-JP");
}
