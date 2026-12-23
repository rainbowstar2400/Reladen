// packages/shared/types/profile-notes.ts
// 住人について、数字や単語では表せないことを補う文。
// ルールは数字・単語・誰かだけを見て、ここの文はセリフを書くAIだけが読む。

import { z } from "zod";

export const NOTE_MAX_LENGTH = 80;
export const ABOUT_MAX_LENGTH = 400;
export const MAX_PEOPLE = 10;
export const PLAYER_CALL_MAX_LENGTH = 20;

/** その子の話し方をつかむために、セリフを尋ねる場面 */
export const LINE_SITUATIONS = {
  // 口調プリセットの例文と同じ質問。書かれていなければ、口調の例文を使う
  usual: "「今日はいい感じ」と言うなら",
  silly: "友達が変なことをしていたら",
  startled: "急に驚かされたら",
  disagree: "相手の決めたことに、賛成できないとき",
} as const;
export type LineSituation = keyof typeof LINE_SITUATIONS;

const note = (max: number) => z.string().trim().max(max);

export const profileNotesSchema = z.object({
  /** この子について */
  about: note(ABOUT_MAX_LENGTH).optional(),
  /** 管理人（プレイヤー）の呼び方。本人が聞きに来て決まる。なければ「管理人さん」 */
  playerCall: note(PLAYER_CALL_MAX_LENGTH).optional(),
  /** 性格の数字がどう表に出るか。書いてあれば、既定の説明の代わりにAIへ伝える */
  traits: z.object({
    sociability: note(NOTE_MAX_LENGTH),
    empathy: note(NOTE_MAX_LENGTH),
    stubbornness: note(NOTE_MAX_LENGTH),
    activity: note(NOTE_MAX_LENGTH),
    expressiveness: note(NOTE_MAX_LENGTH),
  }).partial().optional(),
  /** この子なら、なんて言うか（場面ごとのセリフ） */
  lines: z.object({
    usual: note(NOTE_MAX_LENGTH),
    silly: note(NOTE_MAX_LENGTH),
    startled: note(NOTE_MAX_LENGTH),
    disagree: note(NOTE_MAX_LENGTH),
  }).partial().optional(),
  /** 話に出てきそうなもの（interests の単語）ごとのひとこと */
  topics: z.record(z.string(), note(NOTE_MAX_LENGTH)).optional(),
  /** 話によく出てきそうな人 */
  people: z.array(z.object({ id: z.string().uuid(), note: note(NOTE_MAX_LENGTH) })).max(MAX_PEOPLE).optional(),
});
export type ProfileNotes = z.infer<typeof profileNotesSchema>;

/** 保存された値を読む。壊れていても会話を止めず、ないものとして扱う */
export function parseProfileNotes(value: unknown): ProfileNotes {
  const parsed = profileNotesSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : {};
}
