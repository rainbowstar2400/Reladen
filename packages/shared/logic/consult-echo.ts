// packages/shared/logic/consult-echo.ts
// プレイヤーが相談に返した答えを、後日の住人同士の会話に反映する

import { PLAYER_CALL_CATEGORY } from "@repo/shared/logic/player-call";

/** 会話に反映する相談 */
export type ConsultEcho = {
  consultId: string;
  /** 相談した住人 */
  residentId: string;
  /** 相談の内容 */
  content: string;
  /** プレイヤーが選んだ答え */
  advice: string;
  /** 答えを聞いた住人の返事（生成に失敗した相談にはない） */
  reply: string | null;
};

/** 対象の相談があるとき、その会話で触れる確率。毎回だと相談の話ばかりになる */
export const CONSULT_ECHO_PROBABILITY = 0.6;
/** 古い相談を今さら持ち出さない */
export const CONSULT_ECHO_MAX_AGE_DAYS = 7;

type EventLike = {
  id?: unknown;
  kind?: unknown;
  deleted?: unknown;
  payload?: Record<string, any> | null;
};

/**
 * この会話で触れる相談を1つ選ぶ。
 * 回答済みで、まだ会話に出ていない相談のうち、最も新しく答えたものを対象にする。
 * 告白・別れの相談は、相手本人に伝わってしまうため対象にしない。
 */
export function pickConsultEcho(params: {
  events: EventLike[];
  participants: [string, string];
  nowMs: number;
  random?: () => number;
}): ConsultEcho | null {
  const { events, participants, nowMs, random = Math.random } = params;

  const echoed = new Set(
    events
      .filter((e) => e.kind === "conversation")
      .map((e) => e.payload?.consultEchoId)
      .filter((id): id is string => typeof id === "string"),
  );
  const oldest = nowMs - CONSULT_ECHO_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;

  const candidates = events.flatMap((e) => {
    const p = e.payload;
    if (e.kind !== "consult" || e.deleted || typeof e.id !== "string" || !p) return [];
    // 呼び方の相談は、住人同士の会話で話すことではない
    if (p.triggerEventId || p.category === PLAYER_CALL_CATEGORY || echoed.has(e.id)) return [];
    if (!participants.includes(p.residentId)) return [];
    const answeredAt = Date.parse(p.answeredAt ?? "");
    if (!(answeredAt >= oldest)) return [];
    const advice = Array.isArray(p.choices)
      ? p.choices.find((c: { id?: unknown }) => c?.id === p.selectedChoiceId)?.label
      : undefined;
    if (typeof advice !== "string" || typeof p.content !== "string" || !p.content) return [];
    return [{
      answeredAt,
      echo: {
        consultId: e.id,
        residentId: p.residentId as string,
        content: p.content,
        advice,
        reply: typeof p.reply === "string" && p.reply ? p.reply : null,
      },
    }];
  });

  if (candidates.length === 0 || random() >= CONSULT_ECHO_PROBABILITY) return null;
  return candidates.sort((x, y) => y.answeredAt - x.answeredAt)[0].echo;
}
