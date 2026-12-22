// apps/web/lib/invites/invite-store.ts
// 「誘う」の登録と、会話を作るときの状態管理（サーバー専用）

import { getKV, listActiveKV, putKV } from "@/lib/db/kv-server";
import { newId } from "@/lib/newId";
import {
  findOpenInvite, hasInvitedToday, inviteInputSchema, isInviteDue, listInvites, parseInvite, pickInviteTime,
  type Invite, type InvitePayload,
} from "@repo/shared/logic/invite";
import type { z } from "zod";

export type InviteErrorCode =
  | "invite_open" | "invite_already_used" | "no_common_time" | "resident_not_found" | "invite_not_due";

export class InviteError extends Error {
  constructor(public code: InviteErrorCode, public status: number) {
    super(code);
    this.name = "InviteError";
  }
}

async function saveInvite(id: string, payload: InvitePayload): Promise<void> {
  await putKV("events", {
    id,
    kind: "system",
    updated_at: new Date().toISOString(),
    deleted: false,
    payload,
  });
}

export async function createInvite(
  input: z.output<typeof inviteInputSchema>,
  now: Date = new Date(),
): Promise<{ id: string }> {
  const invites = listInvites((await listActiveKV("events")) ?? []);
  if (findOpenInvite(invites)) throw new InviteError("invite_open", 409);
  if (hasInvitedToday(invites, now, input.dayRollover)) throw new InviteError("invite_already_used", 409);

  const [a, b] = await Promise.all(input.participants.map((id) => getKV("residents", id)));
  if (!a || !b) throw new InviteError("resident_not_found", 404);

  const scheduledAt = pickInviteTime({
    now,
    sleepProfiles: [a.sleep_profile, b.sleep_profile],
    timing: input.timing,
  });
  if (!scheduledAt) throw new InviteError("no_common_time", 422);

  const id = newId();
  await saveInvite(id, {
    type: "invite",
    participants: input.participants,
    wish: input.wish,
    timing: input.timing,
    invitedAt: now.toISOString(),
    scheduledAt: scheduledAt.toISOString(),
    status: "waiting",
  });
  return { id };
}

/**
 * 会う時刻が来た誘いの会話を作る。
 * 二重に作らないよう先に「作成中」にし、失敗したら待ちに戻す。
 */
export async function runInvite<T>(
  id: string,
  run: (invite: Invite) => Promise<T>,
  now: Date = new Date(),
): Promise<T> {
  const event = await getKV("events", id);
  const invite = event ? parseInvite(event) : null;
  if (!invite || !isInviteDue(invite, now)) throw new InviteError("invite_not_due", 409);

  const { id: _id, startedAt: _startedAt, ...payload } = invite;

  // 会う前に住人が削除されていたら、誘いを取り下げる
  const residents = await Promise.all(invite.participants.map((residentId) => getKV("residents", residentId)));
  if (residents.some((r) => !r)) {
    await saveInvite(id, { ...payload, status: "cancelled" });
    throw new InviteError("resident_not_found", 404);
  }

  await saveInvite(id, { ...payload, status: "running", startedAt: now.toISOString() });
  let result: T;
  try {
    result = await run(invite);
  } catch (error) {
    await saveInvite(id, { ...payload, status: "waiting" });
    throw error;
  }
  await saveInvite(id, { ...payload, status: "done" });
  return result;
}
