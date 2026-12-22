// packages/shared/logic/invite.ts
// プレイヤーが住人2人を選んで「誘う」機能の共通ルール

import { z } from "zod";
import { weatherKindEnum } from "@repo/shared/types";
import { DAY_ROLLOVERS, DEFAULT_DAY_ROLLOVER, isSameLogicalDay, type DayRollover } from "@repo/shared/logic/day-rollover";

/** 誘うときに書ける文の長さ */
export const INVITE_WISH_MAX_LENGTH = 60;

export const inviteInputSchema = z.object({
  /** 2人にしてほしいこと。セリフの生成にだけ使い、主導者や好感度などのルールには使わない */
  wish: z.string()
    .transform((value) => value.replace(/\s+/g, " ").trim())
    .pipe(z.string().min(1).max(INVITE_WISH_MAX_LENGTH)),
  weather: weatherKindEnum.optional(),
  /** 設定の「1日の区切り」。端末ごとの設定なので、誘うときに渡す */
  dayRollover: z.enum(DAY_ROLLOVERS).default(DEFAULT_DAY_ROLLOVER),
}).strict();
export type InviteInput = z.infer<typeof inviteInputSchema>;

/** 会話イベントに残す記録 */
export type InviteRecord = { wish: string; invitedAt: string };

type EventLike = { kind?: unknown; deleted?: unknown; payload?: Record<string, any> | null };

/** 今日すでに誘ったか。誘えるのは1日1回で、「1日の区切り」の時刻に戻る */
export function hasInvitedToday(events: EventLike[], now: Date, rollover: DayRollover): boolean {
  return events.some((e) => {
    const invitedAt = e.payload?.invite?.invitedAt;
    return e.kind === "conversation" && !e.deleted && typeof invitedAt === "string"
      && isSameLogicalDay(new Date(invitedAt), now, rollover);
  });
}
