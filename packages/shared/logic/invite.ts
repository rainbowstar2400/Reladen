// packages/shared/logic/invite.ts
// プレイヤーが住人2人を選んで「誘う」機能の共通ルール

import { z } from "zod";
import { weatherKindEnum } from "@repo/shared/types";
import { getJstParts } from "@repo/shared/logic/jst";

/** 誘うときに書ける文の長さ */
export const INVITE_WISH_MAX_LENGTH = 60;

export const inviteInputSchema = z.object({
  /** 2人にしてほしいこと。セリフの生成にだけ使い、主導者や好感度などのルールには使わない */
  wish: z.string()
    .transform((value) => value.replace(/\s+/g, " ").trim())
    .pipe(z.string().min(1).max(INVITE_WISH_MAX_LENGTH)),
  weather: weatherKindEnum.optional(),
}).strict();
export type InviteInput = z.infer<typeof inviteInputSchema>;

/** 会話イベントに残す記録 */
export type InviteRecord = { wish: string; date: string };

/** 日本時間の日付（YYYY-MM-DD）。誘えるのは1日1回で、日本時間の0時に戻る */
export function inviteDateKey(date: Date): string {
  const { year, month, day } = getJstParts(date);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

type EventLike = { kind?: unknown; deleted?: unknown; payload?: Record<string, any> | null };

/** 今日すでに誘ったか */
export function hasInvitedToday(events: EventLike[], now: Date): boolean {
  const today = inviteDateKey(now);
  return events.some(
    (e) => e.kind === "conversation" && !e.deleted && e.payload?.invite?.date === today,
  );
}
