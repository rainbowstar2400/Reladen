// packages/shared/gpt/prompts/character-lines.ts
// 作者が書いた「この子なら、なんて言う？」の答えを、言い方の見本としてプロンプトに載せる

import { LINE_SITUATIONS, type LineSituation, type ProfileNotes } from "@repo/shared/types/profile-notes";

/** 書かれていなければ空の配列を返す */
export function formatCharacterLines(notes: ProfileNotes | null | undefined): string[] {
  const answers = (Object.keys(LINE_SITUATIONS) as LineSituation[])
    .filter((key) => notes?.lines?.[key])
    .map((key) => `- ${LINE_SITUATIONS[key]}: 「${notes?.lines?.[key]}」`);
  if (answers.length === 0) return [];
  return [
    "この人が実際に言うセリフ（話し方をつかむための見本。口調の説明と食い違うときは、こちらに合わせる。同じ文はそのまま使わない。「笑」などの記号は表情を表すもので、セリフには書かない）:",
    ...answers,
  ];
}
