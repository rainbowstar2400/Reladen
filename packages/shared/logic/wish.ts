// packages/shared/logic/wish.ts
// 願い事: 管理人が「誰と誰に、こうしてほしい」と書いておくもの。
// 何が起こるかは書いたとおりに決まっていて、起こるかどうかだけが確率で決まる。

import { z } from "zod";
import {
  DAY_ROLLOVERS, DEFAULT_DAY_ROLLOVER, isSameLogicalDay, nextRollover, type DayRollover,
} from "@repo/shared/logic/day-rollover";
import { weatherKindEnum } from "@repo/shared/types";
import { getJstParts } from "@repo/shared/logic/jst";

export const WISH_MAX_LENGTH = 60;

/** 起こるころ。会話の時間帯の区分に合わせる（開始・終了は日本時間の時） */
export const WISH_TIMINGS = {
  any: { label: "おまかせ" },
  morning: { label: "朝", from: 6, to: 11 },
  noon: { label: "昼", from: 11, to: 16 },
  evening: { label: "夕方", from: 16, to: 20 },
  night: { label: "夜", from: 20, to: 6 },
} as const;
export type WishTiming = keyof typeof WISH_TIMINGS;
const wishTimingEnum = z.enum(["any", "morning", "noon", "evening", "night"]);

export const wishInputSchema = z.object({
  participants: z.tuple([z.string().uuid(), z.string().uuid()]).refine(([a, b]) => a !== b),
  /** してほしいこと。セリフの生成と、好きなものが入っているかの判定にだけ使う */
  text: z.string()
    .transform((value) => value.replace(/\s+/g, " ").trim())
    .pipe(z.string().min(1).max(WISH_MAX_LENGTH)),
  timing: wishTimingEnum,
  /** 設定の「1日の区切り」。端末ごとの設定なので、書くときに渡す */
  dayRollover: z.enum(DAY_ROLLOVERS).default(DEFAULT_DAY_ROLLOVER),
}).strict();
export type WishInput = z.input<typeof wishInputSchema>;

/** 試し見（開発用）の入力 */
export const wishPreviewInputSchema = wishInputSchema
  .omit({ dayRollover: true })
  .extend({ weather: weatherKindEnum.optional() })
  .strict();
export type WishPreviewInput = z.input<typeof wishPreviewInputSchema>;

/** 願い事は events に kind: "system" で残す */
export const wishPayloadSchema = z.object({
  type: z.literal("wish"),
  participants: z.tuple([z.string(), z.string()]),
  /** 書いたときの名前。あとで住人が削除されても読めるように残す */
  names: z.tuple([z.string(), z.string()]),
  text: z.string(),
  timing: wishTimingEnum,
  wishedAt: z.string(),
  /** 起こるか。書いたときに決め、結果が出るまで画面には出さない */
  willHappen: z.boolean(),
  /** 起こる時刻。起こらないときは、起こらなかったと分かる時刻 */
  scheduledAt: z.string(),
  status: z.enum(["waiting", "running", "done", "cancelled"]),
  /** 会話を作り始めた時刻（running のとき） */
  startedAt: z.string().optional(),
  /** 起きた会話（done のとき） */
  conversationId: z.string().optional(),
});
export type WishPayload = z.infer<typeof wishPayloadSchema>;
export type Wish = WishPayload & { id: string };

type EventLike = { id?: unknown; kind?: unknown; deleted?: unknown; payload?: unknown };

export function parseWish(event: EventLike): Wish | null {
  if (event.kind !== "system" || event.deleted || typeof event.id !== "string") return null;
  const parsed = wishPayloadSchema.safeParse(event.payload);
  return parsed.success ? { ...parsed.data, id: event.id } : null;
}

export function listWishes(events: EventLike[]): Wish[] {
  return events.flatMap((event) => parseWish(event) ?? [])
    .sort((a, b) => b.wishedAt.localeCompare(a.wishedAt));
}

/** 結果。会話の生成を待っている間も「待ち」とし、起こることを先に知らせない */
export function wishOutcome(wish: Wish, now: Date): "waiting" | "happened" | "nothing" {
  if (wish.status === "done") return "happened";
  if (wish.status === "cancelled") return "nothing";
  return !wish.willHappen && Date.parse(wish.scheduledAt) <= now.getTime() ? "nothing" : "waiting";
}

/** 今日すでに書いたか。書けるのは1日1つで、「1日の区切り」の時刻に戻る */
export function hasWishedToday(wishes: Wish[], now: Date, rollover: DayRollover): boolean {
  return wishes.some((w) => isSameLogicalDay(new Date(w.wishedAt), now, rollover));
}

/** 途中で止まった生成を、やり直してよいとみなすまでの時間 */
const RUNNING_TIMEOUT_MS = 5 * 60 * 1000;

/** 会話を作ってよいか（起こる時刻が来ていて、ほかで作っている最中でない） */
export function isWishDue(wish: Wish, now: Date): boolean {
  if (!wish.willHappen || Date.parse(wish.scheduledAt) > now.getTime()) return false;
  if (wish.status === "waiting") return true;
  return wish.status === "running"
    && now.getTime() - Date.parse(wish.startedAt ?? "1970-01-01T00:00:00Z") > RUNNING_TIMEOUT_MS;
}

// ---------------------------------------------------------------------------
// 起こる確率
// ---------------------------------------------------------------------------

const BASE_PROBABILITY = 0.6;
const MIN_PROBABILITY = 0.3;
const MAX_PROBABILITY = 0.85;

const RELATION_BONUS: Record<string, number> = {
  none: -0.15,
  acquaintance: -0.05,
  friend: 0.05,
  best_friend: 0.12,
  lover: 0.15,
  family: 0.12,
};

export type WishResident = { interests: string[]; sociability?: number };

/** 仲のよさ・社交性・好きなものが入っているかで、起こりやすさを上下させる */
export function wishProbability(params: {
  text: string;
  residents: [WishResident, WishResident];
  relationType: string;
  /** 互いへの好感度（0〜100） */
  favors: [number, number];
}): number {
  const { text, residents, relationType, favors } = params;
  const sociability = residents.reduce((sum, r) => sum + (r.sociability ?? 3), 0) / 2;
  const favor = (favors[0] + favors[1]) / 2;
  const interested = residents.filter((r) => r.interests.some((i) => i && text.includes(i))).length;

  const probability = BASE_PROBABILITY
    + (RELATION_BONUS[relationType] ?? 0)
    + (sociability - 3) * 0.04
    + Math.max(-0.1, Math.min(0.1, (favor - 40) / 200))
    + interested * 0.07;
  return Math.max(MIN_PROBABILITY, Math.min(MAX_PROBABILITY, probability));
}

// ---------------------------------------------------------------------------
// 時刻の決定
// ---------------------------------------------------------------------------

type SleepLike = { baseBedtime?: string; baseWakeTime?: string } | null | undefined;

const MINUTE_MS = 60 * 1000;
const SLOT_MINUTES = 5;
/** 書いてすぐには起こらない */
const MIN_DELAY_MINUTES = 30;
/** 「おまかせ」は、おそくとも翌朝あたりまでに起こる */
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

function matchesTiming(timing: WishTiming, hour: number): boolean {
  if (timing === "any") return true;
  const { from, to } = WISH_TIMINGS[timing];
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}

/**
 * 2人とも起きている時間から、起こる時刻を選ぶ。
 * 時間帯の指定があれば、次に来るその時間帯の中で選ぶ。なければ null。
 */
export function pickWishTime(params: {
  now: Date;
  sleepProfiles: [SleepLike, SleepLike];
  timing: WishTiming;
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

/** 試し見で、今がその時間帯でないときに使う時刻（日本時間の時） */
const PREVIEW_HOURS = { morning: 8, noon: 13, evening: 17, night: 21 } as const;

/** 試し見で使う時刻。今がその時間帯なら今、そうでなければ、いちばん近い過去のその時間帯 */
export function previewWishTime(now: Date, timing: WishTiming): Date {
  if (timing === "any" || matchesTiming(timing, getJstParts(now).hour)) return now;
  const minutesPastHour = now.getTime() % (60 * MINUTE_MS);
  const hoursAgo = (getJstParts(now).hour - PREVIEW_HOURS[timing] + 24) % 24;
  return new Date(now.getTime() - minutesPastHour - hoursAgo * 60 * MINUTE_MS);
}

/** 起こらなかったと分かる時刻。次の日になり、起こるはずだった時間帯も過ぎてから */
export function nothingRevealedAt(now: Date, candidate: Date, rollover: DayRollover): Date {
  return new Date(Math.max(candidate.getTime(), nextRollover(now, rollover).getTime()));
}
