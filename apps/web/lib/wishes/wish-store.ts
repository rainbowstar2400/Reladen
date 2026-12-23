// apps/web/lib/wishes/wish-store.ts
// 願い事の登録と、会話を作るときの状態管理（サーバー専用）

import { getKV, listActiveKV, putKV } from "@/lib/db/kv-server";
import { newId } from "@/lib/newId";
import { DEFAULT_FEELING_SCORE } from "@repo/shared/types";
import {
  hasWishedToday, isWishDue, listWishes, nothingRevealedAt, parseWish, pickWishTime, wishInputSchema,
  wishOutcome, wishProbability, type Wish, type WishPayload,
} from "@repo/shared/logic/wish";
import type { z } from "zod";

export type WishErrorCode =
  | "wish_open" | "wish_already_used" | "no_common_time" | "resident_not_found" | "wish_not_due";

export class WishError extends Error {
  constructor(public code: WishErrorCode, public status: number) {
    super(code);
    this.name = "WishError";
  }
}

async function saveWish(id: string, payload: WishPayload): Promise<void> {
  await putKV("events", {
    id,
    kind: "system",
    updated_at: new Date().toISOString(),
    deleted: false,
    payload,
  });
}

type PairRow = Record<string, any>;

export async function createWish(
  input: z.output<typeof wishInputSchema>,
  now: Date = new Date(),
  random: () => number = Math.random,
): Promise<{ id: string }> {
  const wishes = listWishes(await listActiveKV("events"));
  if (wishes.some((w) => wishOutcome(w, now) === "waiting")) throw new WishError("wish_open", 409);
  if (hasWishedToday(wishes, now, input.dayRollover)) throw new WishError("wish_already_used", 409);

  const [aId, bId] = input.participants;
  const [a, b, relations, feelings] = await Promise.all([
    getKV("residents", aId),
    getKV("residents", bId),
    listActiveKV<PairRow>("relations"),
    listActiveKV<PairRow>("feelings"),
  ]);
  if (!a || !b) throw new WishError("resident_not_found", 404);

  const candidate = pickWishTime({
    now,
    sleepProfiles: [a.sleep_profile, b.sleep_profile],
    timing: input.timing,
    random,
  });
  if (!candidate) throw new WishError("no_common_time", 422);

  const favor = (from: string, to: string): number =>
    feelings.find((f) => f.from_id === from && f.to_id === to)?.score ?? DEFAULT_FEELING_SCORE;
  const relation = relations.find((r) =>
    (r.a_id === aId && r.b_id === bId) || (r.a_id === bId && r.b_id === aId));
  const willHappen = random() < wishProbability({
    text: input.text,
    residents: [a, b].map((r) => ({
      interests: Array.isArray(r.interests) ? r.interests : [],
      sociability: r.traits?.sociability,
    })) as Parameters<typeof wishProbability>[0]["residents"],
    relationType: relation?.type ?? "none",
    favors: [favor(aId, bId), favor(bId, aId)],
  });

  const id = newId();
  await saveWish(id, {
    type: "wish",
    participants: input.participants,
    names: [a.name ?? "住人", b.name ?? "住人"],
    text: input.text,
    timing: input.timing,
    wishedAt: now.toISOString(),
    willHappen,
    scheduledAt: (willHappen ? candidate : nothingRevealedAt(now, candidate, input.dayRollover)).toISOString(),
    status: "waiting",
  });
  return { id };
}

/**
 * 起こる時刻が来た願い事の会話を作る。
 * 二重に作らないよう先に「作成中」にし、失敗したら待ちに戻す。
 */
export async function runWish<T extends { eventId: string }>(
  id: string,
  run: (wish: Wish) => Promise<T>,
  now: Date = new Date(),
): Promise<T> {
  const event = await getKV("events", id);
  const wish = event ? parseWish(event) : null;
  if (!wish || !isWishDue(wish, now)) throw new WishError("wish_not_due", 409);

  const { id: _id, startedAt: _startedAt, ...payload } = wish;

  // 起こる前に住人が削除されていたら、何もなかったことにする
  const residents = await Promise.all(wish.participants.map((residentId) => getKV("residents", residentId)));
  if (residents.some((r) => !r)) {
    await saveWish(id, { ...payload, status: "cancelled" });
    throw new WishError("resident_not_found", 404);
  }

  await saveWish(id, { ...payload, status: "running", startedAt: now.toISOString() });
  let result: T;
  try {
    result = await run(wish);
  } catch (error) {
    await saveWish(id, { ...payload, status: "waiting" });
    throw error;
  }
  await saveWish(id, { ...payload, status: "done", conversationId: result.eventId });
  return result;
}
