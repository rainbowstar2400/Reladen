// packages/shared/gpt/prompts/speaking-character.ts
// 相談や独り言など、1人の住人が話す文章に共通で渡す、その子の情報

import type { SpeechProfile, Traits } from "@repo/shared/types/conversation-generation";
import type { ProfileNotes } from "@repo/shared/types/profile-notes";
import { formatCharacterLines } from "@repo/shared/gpt/prompts/character-lines";
import { formatSpeechProfileLines } from "@repo/shared/gpt/prompts/speech-profile-lines";
import { formatTraitDescriptions, formatMbtiDescription } from "./trait-descriptions";

/** 1人の住人が話す文章を作るときに渡す情報 */
export type SpeakingCharacter = {
  name: string;
  gender?: string | null;
  age?: number | null;
  mbti?: string | null;
  occupation?: string | null;
  firstPerson?: string | null;
  traits: Partial<Traits>;
  speechProfile?: SpeechProfile | null;
  notes?: ProfileNotes;
  /** ほかの住人の呼び方 */
  calls?: { name: string; call: string }[];
};

/** 一人称・口調・呼び方・性格・背景を、プロンプトに載せる文にする */
export function formatSpeakingCharacter(c: SpeakingCharacter): string {
  const attrs = [c.gender, c.age ? `${c.age}歳` : null, c.occupation].filter(Boolean).join("・");
  return [
    `話す人: ${c.name}${attrs ? `（${attrs}）` : ""}`,
    c.firstPerson ? `一人称: 「${c.firstPerson}」（使うなら必ずこれ）` : null,
    ...(c.speechProfile ? formatSpeechProfileLines(c.speechProfile, Boolean(c.notes?.lines?.usual)) : []),
    ...formatCharacterLines(c.notes),
    c.calls?.length
      ? `ほかの人の呼び方（必ずこの通りに呼ぶ）: ${c.calls.map(({ name, call }) => `${name}のことは「${call}」`).join("、")}`
      : null,
    `性格: ${formatTraitDescriptions(c.traits, c.notes?.traits)}`,
    c.mbti ? `MBTI: ${formatMbtiDescription(c.mbti)}` : null,
    c.notes?.about ? `この人について（書き手だけが知っている背景。本人は口にしない）: ${c.notes.about}` : null,
  ].filter(Boolean).join("\n");
}
