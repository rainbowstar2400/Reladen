// packages/shared/logic/invite.ts
// プレイヤーが住人2人を選んで「誘う」機能の共通ルール。
// 誘いは置いておくもので、2人は後の時間に会う。

import { z } from "zod";
import { DAY_ROLLOVERS, DEFAULT_DAY_ROLLOVER, isSameLogicalDay, type DayRollover } from "@repo/shared/logic/day-rollover";
import { getJstParts } from "@repo/shared/logic/jst";

/** 誘うときに書ける文の長さ */
export const INVITE_WISH_MAX_LENGTH = 60;

/** 会うころ。会話の時間帯の区分に合わせる（開始・終了は日本時間の時） */
export const INVITE_TIMINGS = {
  any: { label: "おまかせ" },
  morning: { label: "朝", from: 6, to: 11 },
  noon: { label: "昼", from: 11, to: 16 },
  evening: { label: "夕方", from: 16, to: 20 },
  night: { label: "夜", from: 20, to: 6 },
} as const;
export type InviteTiming = keyof typeof INVITE_TIMINGS;
const inviteTimingEnum = z.enum(["any", "morning", "noon", "evening", "night"]);

export const inviteInputSchema = z.object({
  participants: z.tuple([z.string().uuid(), z.string().uuid()]).refine(([a, b]) => a !== b),
  /** 見たい場面。セリフの生成にだけ使い、主導者や好感度などのルールには使わない */
  wish: z.string()
    .transform((value) => value.replace(/\s+/g, " ").trim())
    .pipe(z.string().min(1).max(INVITE_WISH_MAX_LENGTH)),
  timing: inviteTimingEnum,
  /** 設定の「1日の区切り」。端末ごとの設定なので、誘うときに渡す */
  dayRollover: z.enum(DAY_ROLLOVERS).default(DEFAULT_DAY_ROLLOVER),
}).strict();
export type InviteInput = z.input<typeof inviteInputSchema>;

/** 誘いは events に kind: "system" で残す */
export const invitePayloadSchema = z.object({
  type: z.literal("invite"),
  participants: z.tuple([z.string(), z.string()]),
  wish: z.string(),
  timing: inviteTimingEnum,
  invitedAt: z.string(),
  /** 2人が会う時刻 */
  scheduledAt: z.string(),
  status: z.enum(["waiting", "running", "done", "cancelled"]),
  /** 会話を作り始めた時刻（running のとき） */
  startedAt: z.string().optional(),
});
export type InvitePayload = z.infer<typeof invitePayloadSchema>;
export type Invite = InvitePayload & { id: string };

type EventLike = { id?: unknown; kind?: unknown; deleted?: unknown; payload?: unknown };

export function parseInvite(event: EventLike): Invite | null {
  if (event.kind !== "system" || event.deleted || typeof event.id !== "string") return null;
  const parsed = invitePayloadSchema.safeParse(event.payload);
  return parsed.success ? { ...parsed.data, id: event.id } : null;
}

export function listInvites(events: EventLike[]): Invite[] {
  return events.flatMap((event) => parseInvite(event) ?? []);
}

/** まだ2人が会っていない誘い */
export function findOpenInvite(invites: Invite[]): Invite | null {
  return invites.find((i) => i.status === "waiting" || i.status === "running") ?? null;
}

/** 今日すでに誘ったか。誘えるのは1日1回で、「1日の区切り」の時刻に戻る */
export function hasInvitedToday(invites: Invite[], now: Date, rollover: DayRollover): boolean {
  return invites.some((i) => isSameLogicalDay(new Date(i.invitedAt), now, rollover));
}

/** 途中で止まった生成を、やり直してよいとみなすまでの時間 */
const RUNNING_TIMEOUT_MS = 5 * 60 * 1000;

/** 会話を作ってよいか（会う時刻が来ていて、ほかで作っている最中でない） */
export function isInviteDue(invite: Invite, now: Date): boolean {
  if (Date.parse(invite.scheduledAt) > now.getTime()) return false;
  if (invite.status === "waiting") return true;
  return invite.status === "running"
    && now.getTime() - Date.parse(invite.startedAt ?? "1970-01-01T00:00:00Z") > RUNNING_TIMEOUT_MS;
}

// ---------------------------------------------------------------------------
// 会う時刻の決定
// ---------------------------------------------------------------------------

type SleepLike = { baseBedtime?: string; baseWakeTime?: string } | null | undefined;

const MINUTE_MS = 60 * 1000;
const SLOT_MINUTES = 5;
/** 誘ってすぐには会わない */
const MIN_DELAY_MINUTES = 30;
/** 「おまかせ」は、おそくとも翌朝あたりまでに会う */
const ANY_HORIZON_MINUTES = 18 * 60;
const MAX_HORIZON_MINUTES = 48 * 60;
/** 毎日の就寝・起床は基準から最大1時間ずれるため、その分を避ける */
const SLEEP_MARGIN_MINUTES = 60;

function toMinutes(hm: string): number {
  const [h, m] = hm.split(":").map(Number);
  return h * 60 + m;
}

function isAwake(profile: SleepLike, minuteOfDay: number, margin: number): boolean {
  if (!profile?.baseBedtime || !profile.baseWakeTime) return true;
  const bed = toMinutes(profile.baseBedtime) - margin;
  const sleepLength = ((toMinutes(profile.baseWakeTime) + margin - bed) % 1440 + 1440) % 1440;
  return ((minuteOfDay - bed) % 1440 + 1440) % 1440 >= sleepLength;
}

function matchesTiming(timing: InviteTiming, hour: number): boolean {
  if (timing === "any") return true;
  const { from, to } = INVITE_TIMINGS[timing];
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}

/**
 * 2人とも起きている時間から、会う時刻を選ぶ。
 * 時間帯の指定があれば、次に来るその時間帯の中で選ぶ。なければ null。
 */
export function pickInviteTime(params: {
  now: Date;
  sleepProfiles: [SleepLike, SleepLike];
  timing: InviteTiming;
  random?: () => number;
}): Date | null {
  const { now, sleepProfiles, timing, random = Math.random } = params;
  const slotMs = SLOT_MINUTES * MINUTE_MS;
  const first = Math.ceil((now.getTime() + MIN_DELAY_MINUTES * MINUTE_MS) / slotMs) * slotMs;

  const collect = (margin: number, horizonMinutes: number): number[] => {
    const slots: number[] = [];
    for (let at = first; at <= now.getTime() + horizonMinutes * MINUTE_MS; at += slotMs) {
      const date = new Date(at);
      const { hour } = getJstParts(date);
      const minuteOfDay = hour * 60 + date.getUTCMinutes();
      const ok = matchesTiming(timing, hour)
        && sleepProfiles.every((profile) => isAwake(profile, minuteOfDay, margin));
      if (ok) slots.push(at);
      // 指定の時間帯は、最初に来た回だけを候補にする
      else if (timing !== "any" && slots.length > 0) break;
    }
    return slots;
  };

  for (const margin of [SLEEP_MARGIN_MINUTES, 0]) {
    for (const horizon of timing === "any" ? [ANY_HORIZON_MINUTES, MAX_HORIZON_MINUTES] : [MAX_HORIZON_MINUTES]) {
      const slots = collect(margin, horizon);
      if (slots.length > 0) return new Date(slots[Math.floor(random() * slots.length)]);
    }
  }
  return null;
}
