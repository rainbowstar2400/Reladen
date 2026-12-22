// apps/web/lib/scheduler/conversation-scheduler.ts
// ------------------------------------------------------------
// 住人同士の会話を “自動発火” させるクライアント側スケジューラ。
// - マルチタブ重複を localStorage ロックで抑止（TTL 付き）
// - 次の予定時刻（ジッター付き）を localStorage に保存し、過ぎていれば 1 回だけ実行
//   ページを閉じている間は実行せず、溜まった分をまとめて実行することもない
// ------------------------------------------------------------

import { listLocal } from "@/lib/db-local";
import { isInviteDue, listInvites } from "@repo/shared/logic/invite";
import type { WeatherKind, WorldStateRecord } from "@repo/shared/types";
import type { EventLogStrict, TopicThread } from "@repo/shared/types/conversation";
import { selectConversationCandidates } from "@/lib/conversation/candidates";
import type { Resident, Relation } from "@/types";

type StartConversationPayload =
  | { threadId: string }
  | { participants: [string, string] }
  | { inviteId: string; weather?: WeatherKind };

class ConversationApiError extends Error {
  status: number;
  reason: string;

  constructor(status: number, reason: string) {
    super(`Conversation API error: ${reason}`);
    this.name = "ConversationApiError";
    this.status = status;
    this.reason = reason;
  }
}

function isThreadResolutionError(error: unknown): error is ConversationApiError {
  if (!(error instanceof ConversationApiError)) return false;
  return (
    (error.status === 404 && error.reason === "thread_not_found")
    || (
      (error.status === 400 || error.status === 422)
      && error.reason === "invalid_thread_participants"
    )
  );
}

async function callConversationApi(input: StartConversationPayload) {
  const res = await fetch("/api/conversations/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    credentials: "include",
  });

  const rawText = await res.text();
  let data: any = null;
  if (rawText) {
    try {
      data = JSON.parse(rawText);
    } catch {
      data = rawText;
    }
  }

  if (!res.ok) {
    const reason = typeof data === "string" ? data : data?.error ?? "conversation_failed";

    if (res.status === 401) {
      // 認証切れ専用のエラー
      throw new ConversationApiError(401, "unauthenticated");
    }

    throw new ConversationApiError(res.status, reason);
  }
}

function hasNoneRelationBetween(
  participants: [string, string],
  relations: Relation[],
) {
  const [a, b] = participants;
  return relations.some((rel) => {
    if (rel.deleted) return false;
    const aId = (rel as any)?.a_id ?? (rel as any)?.aId;
    const bId = (rel as any)?.b_id ?? (rel as any)?.bId;
    if (!aId || !bId) return false;
    const isPair =
      (aId === a && bId === b) ||
      (aId === b && bId === a);
    return isPair && rel.type === "none";
  });
}

function pickAllowedPair(
  awakeCandidates: Resident[],
  relations: Relation[],
): [string, string] | null {
  const shuffled = [...awakeCandidates].sort(() => 0.5 - Math.random());
  for (let i = 0; i < shuffled.length; i += 1) {
    for (let j = i + 1; j < shuffled.length; j += 1) {
      const pair: [string, string] = [shuffled[i].id, shuffled[j].id];
      if (!hasNoneRelationBetween(pair, relations)) {
        return pair;
      }
    }
  }
  return null;
}

function pairKey(participants: [string, string]) {
  return [...participants].sort().join(":");
}

function pickAlternativePair(
  awakeCandidates: Resident[],
  relations: Relation[],
  excludedPair: [string, string],
): [string, string] | null {
  const excludedKey = pairKey(excludedPair);
  const shuffled = [...awakeCandidates].sort(() => 0.5 - Math.random());
  for (let i = 0; i < shuffled.length; i += 1) {
    for (let j = i + 1; j < shuffled.length; j += 1) {
      const pair: [string, string] = [shuffled[i].id, shuffled[j].id];
      if (pairKey(pair) === excludedKey) continue;
      if (!hasNoneRelationBetween(pair, relations)) {
        return pair;
      }
    }
  }
  return null;
}

export type SchedulerOptions = {
  /** 有効/無効（UIからも切替できるようにしておくと便利） */
  enabled?: boolean;
  /** ベース間隔(ms)。実際は ±20% のジッターが乗ります */
  baseIntervalMs?: number;
  /** “新規会話” 用のデフォルト参加者ペア（スレッドが無いときに使う） */
  defaultParticipants?: [string, string];
};

const DEFAULTS: Required<SchedulerOptions> = {
  enabled: true,
  baseIntervalMs: 900_000, // 会話生成間隔：900秒
  defaultParticipants: ["resident_A", "resident_B"],
};

// --- ロック（localStorage） ---------------------------------------------------
// タブ間での二重発火を避けるための簡易ロック。
// window.localStorage は try/catch 必須（SSG/SSRやSafari InPrivate対策）
const LOCK_KEY = "reladen:conv-scheduler:lock";
const LOCK_TTL_MS = 60_000; // 1分で期限切れ扱い
const LAST_RUN_KEY = "reladen:conv-scheduler:last-run";
const NEXT_RUN_KEY = "reladen:conv-scheduler:next-run";
/** 起動直後は同期で住人が揃うのを待つ */
const STARTUP_DELAY_MS = 10_000;
/** 予定時刻の確認間隔。端末のスリープやタブ停止から戻ったときも、長くてこの時間で気付ける */
const CHECK_INTERVAL_MS = 30_000;
/** 睡眠中などで会話を始められなかったとき（API は呼んでいない）に再判定するまでの時間 */
const SKIP_RETRY_MS = 60_000;

function nowTs() {
  return Date.now();
}
function readLock(): number | null {
  try {
    const v = localStorage.getItem(LOCK_KEY);
    if (!v) return null;
    const ts = Number(v);
    return Number.isFinite(ts) ? ts : null;
  } catch {
    return null;
  }
}
function writeLock(ts: number) {
  try {
    localStorage.setItem(LOCK_KEY, String(ts));
  } catch {
    // ignore
  }
}
function clearLock() {
  try {
    localStorage.removeItem(LOCK_KEY);
  } catch {
    // ignore
  }
}
function readLastRun(): number | null {
  try {
    const v = localStorage.getItem(LAST_RUN_KEY);
    if (!v) return null;
    const ts = Number(v);
    return Number.isFinite(ts) ? ts : null;
  } catch {
    return null;
  }
}
function writeLastRun(ts: number) {
  try {
    localStorage.setItem(LAST_RUN_KEY, String(ts));
  } catch {
    // ignore
  }
}
/** 次に会話を始める予定時刻。保存しておくことで、再読み込みしても待ち直しにならない */
function readNextRun(): number | null {
  try {
    const ts = Number(localStorage.getItem(NEXT_RUN_KEY) ?? NaN);
    return Number.isFinite(ts) ? ts : null;
  } catch {
    return null;
  }
}
function writeNextRun(ts: number) {
  try {
    localStorage.setItem(NEXT_RUN_KEY, String(ts));
  } catch {
    // ignore
  }
}
function tryAcquireLock(): boolean {
  const ts = readLock();
  const t = nowTs();
  if (ts && t - ts < LOCK_TTL_MS) {
    // まだ有効なロックがある
    return false;
  }
  writeLock(t);
  return true;
}
function refreshLock() {
  writeLock(nowTs());
}
function minRunGapMs(baseIntervalMs: number) {
  // 15分ベース時は最短でも約12分間隔を維持（±20%ジッターの下限）
  return Math.max(60_000, Math.floor(baseIntervalMs * 0.8));
}
function hasRecentConversationRun(baseIntervalMs: number): boolean {
  const last = readLastRun();
  if (!last) return false;
  return nowTs() - last < minRunGapMs(baseIntervalMs);
}
function markConversationRun(baseIntervalMs: number) {
  writeLastRun(nowTs());
  writeNextRun(nowTs() + jitter(baseIntervalMs));
}

// --- 実行対象の選定 ---------
async function pickThreadOrDefault(
  /** 現在活動中の住人リスト */
  awakeCandidates: Resident[],
  relations: Relation[],
): Promise<{
  kind: "target";
  target: {
    threadId?: string;
    participants: [string, string];
  };
} | {
  kind: "sleeping_only";
  participants: [string, string];
} | {
  kind: "no_target";
}> {
  const allThreads = (await listLocal("topic_threads")) as unknown as TopicThread[];
  const usableThreads = allThreads.filter((t) => {
    const ps = (t.participants as [string, string]) ?? [];
    const hasPair = Array.isArray(ps) && ps.length === 2;
    if (!hasPair) return false;
    return !hasNoneRelationBetween(ps, relations);
  });

  // 睡眠除外後に ongoing 優先を再計算するため、優先順のみを先に整列。
  const sortedByPriority = [...usableThreads].sort((a, b) => {
    const ongoingA = (a as any).status === "ongoing" ? 1 : 0;
    const ongoingB = (b as any).status === "ongoing" ? 1 : 0;
    if (ongoingA !== ongoingB) return ongoingB - ongoingA;
    const ta = new Date(a.updated_at ?? 0).getTime();
    const tb = new Date(b.updated_at ?? 0).getTime();
    return ta - tb;
  });
  const awakeIds = new Set(awakeCandidates.map((resident) => resident.id));
  const firstAwakeThread = sortedByPriority.find((thread) => {
    const ps = thread.participants as [string, string];
    if (!Array.isArray(ps) || ps.length !== 2) return false;
    return awakeIds.has(ps[0]) && awakeIds.has(ps[1]);
  });

  if (firstAwakeThread) {
    const ps = firstAwakeThread.participants as [string, string];
    if (ps && ps.length === 2) {
      return { kind: "target", target: { threadId: firstAwakeThread.id, participants: ps } };
    }
  }

  if (awakeCandidates.length < 2) {
    if (sortedByPriority.length > 0) {
      const sleepingPair = sortedByPriority[0].participants as [string, string];
      if (Array.isArray(sleepingPair) && sleepingPair.length === 2) {
        return { kind: "sleeping_only", participants: sleepingPair };
      }
    }
    return { kind: "no_target" };
  }

  const newPair = pickAllowedPair(awakeCandidates, relations);
  if (newPair) {
    return { kind: "target", target: { participants: newPair } };
  }

  if (sortedByPriority.length > 0) {
    const sleepingPair = sortedByPriority[0].participants as [string, string];
    if (Array.isArray(sleepingPair) && sleepingPair.length === 2) {
      return { kind: "sleeping_only", participants: sleepingPair };
    }
  }

  return { kind: "no_target" };
}

// --- 反復タスク --------------------------------------------------------------
function jitter(base: number) {
  const r = 1 + (Math.random() * 0.4 - 0.2); // ±20%
  return Math.max(10_000, Math.floor(base * r));
}

export type TriggerConversationSkipReason =
  | "locked"
  | "recently_ran"
  | "not_enough_awake"
  | "no_target"
  | "relation_none"
  | "participant_sleeping";

export type TriggerConversationNowResult =
  | {
    status: "started";
    threadId?: string;
    participants: [string, string];
  }
  | {
    status: "skipped";
    reason: TriggerConversationSkipReason;
    participants?: [string, string];
  };

export type TriggerConversationNowOptions = {
  baseIntervalMs?: number;
  force?: boolean;
};

export async function triggerConversationNow(
  opts?: TriggerConversationNowOptions,
): Promise<TriggerConversationNowResult> {
  if (typeof window === "undefined") {
    return { status: "skipped", reason: "locked" };
  }

  const baseIntervalMs = opts?.baseIntervalMs ?? DEFAULTS.baseIntervalMs;
  const force = opts?.force === true;

  if (!force && !tryAcquireLock()) {
    return { status: "skipped", reason: "locked" };
  }

  if (!force) {
    refreshLock();
    if (hasRecentConversationRun(baseIntervalMs)) {
      return { status: "skipped", reason: "recently_ran" };
    }
  }

  try {
    const allResidents = (await listLocal("residents")) as Resident[];
    const allRelations = (await listLocal("relations")) as Relation[];
    const activeRelations = allRelations.filter((r) => !r.deleted);
    const now = new Date();
    const awakeCandidates = selectConversationCandidates(now, allResidents);

    if (awakeCandidates.length < 2) {
      return { status: "skipped", reason: "not_enough_awake" };
    }

    const selected = await pickThreadOrDefault(awakeCandidates, activeRelations);
    if (selected.kind === "no_target") {
      return { status: "skipped", reason: "no_target" };
    }
    if (selected.kind === "sleeping_only") {
      return {
        status: "skipped",
        reason: "participant_sleeping",
        participants: selected.participants,
      };
    }
    const target = selected.target;

    if (hasNoneRelationBetween(target.participants, activeRelations)) {
      return {
        status: "skipped",
        reason: "relation_none",
        participants: target.participants,
      };
    }

    let startedThreadId = target.threadId;
    let startedParticipants = target.participants;

    if (target.threadId) {
      try {
        await callConversationApi({ threadId: target.threadId });
      } catch (error) {
        if (!isThreadResolutionError(error)) throw error;

        console.warn(
          `[Scheduler] Thread start failed (${error.reason}). Retrying with participants.`,
        );
        try {
          await callConversationApi({ participants: target.participants });
          startedThreadId = undefined;
        } catch (retryError) {
          console.error("[Scheduler] Retry with thread participants failed:", retryError);

          const alternativePair = pickAlternativePair(
            awakeCandidates,
            activeRelations,
            target.participants,
          );
          if (!alternativePair) {
            return { status: "skipped", reason: "no_target" };
          }

          try {
            await callConversationApi({ participants: alternativePair });
            startedThreadId = undefined;
            startedParticipants = alternativePair;
          } catch (alternativeError) {
            console.error(
              "[Scheduler] Failed to start conversation with alternative participants:",
              alternativeError,
            );
            return {
              status: "skipped",
              reason: "no_target",
              participants: alternativePair,
            };
          }
        }
      }
    } else {
      await callConversationApi({ participants: target.participants });
    }

    markConversationRun(baseIntervalMs);
    if (!force) refreshLock();
    // 生成結果（会話・通知・好感度）を取り込み、画面に反映させる
    window.dispatchEvent?.(new Event("reladen:request-sync"));
    return {
      status: "started",
      threadId: startedThreadId,
      participants: startedParticipants,
    };
  } catch (error) {
    if (!force) clearLock();
    throw error;
  }
}

/** 誘いの会話を作れなかったとき、次に試すまでの時間（短い間隔で生成を繰り返さないため） */
const INVITE_RETRY_MS = 15 * 60_000;
const INVITE_RETRY_AT_KEY = "reladen:invite:retry-at";

/** 会った時刻から変わっていないときだけ、今の天気をその時の天気として使う */
async function weatherAt(at: string): Promise<WeatherKind | undefined> {
  const worlds = await listLocal<WorldStateRecord>("world_states");
  const latest = worlds
    .filter((w) => !w.deleted && w.weatherCurrent)
    .sort((a, b) => (b.updated_at ?? "").localeCompare(a.updated_at ?? ""))[0]?.weatherCurrent;
  return latest && Date.parse(latest.lastChangedAt) <= Date.parse(at) ? latest.kind : undefined;
}

/**
 * 会う時刻が来た誘いがあれば、その会話を作る。
 * 次の自動会話の代わりとして扱い、予定時刻を1回分先へ送る（生成回数を増やさないため）。
 */
export async function runDueInvite(baseIntervalMs = DEFAULTS.baseIntervalMs): Promise<boolean> {
  let retryAt = 0;
  try {
    retryAt = Number(localStorage.getItem(INVITE_RETRY_AT_KEY) ?? 0);
  } catch { /* ignore */ }
  if (nowTs() < retryAt) return false;

  const invite = listInvites(await listLocal<EventLogStrict>("events"))
    .find((item) => isInviteDue(item, new Date()));
  if (!invite || !tryAcquireLock()) return false;

  const previousNextRun = readNextRun();
  writeNextRun(nowTs() + jitter(baseIntervalMs));
  try {
    localStorage.setItem(INVITE_RETRY_AT_KEY, String(nowTs() + INVITE_RETRY_MS));
    await callConversationApi({ inviteId: invite.id, weather: await weatherAt(invite.scheduledAt) });
    markConversationRun(baseIntervalMs);
    localStorage.removeItem(INVITE_RETRY_AT_KEY);
    return true;
  } catch (error) {
    if (previousNextRun !== null) writeNextRun(previousNextRun);
    clearLock();
    if (!(error instanceof ConversationApiError)) throw error;
    // 再ログインしたら、すぐに作れるようにする
    if (error.status === 401) localStorage.removeItem(INVITE_RETRY_AT_KEY);
    console.warn("[Scheduler] Invited conversation was not created:", error.reason);
    return false;
  } finally {
    // 失敗でも同期する。別の端末が先に作っていたときに、その会話を取り込むため
    window.dispatchEvent?.(new Event("reladen:request-sync"));
  }
}

export function startConversationScheduler(opts?: SchedulerOptions) {
  if (typeof window === "undefined") return { stop: () => { } }; // SSRでは何もしない

  const O = { ...DEFAULTS, ...(opts ?? {}) };
  if (!O.enabled) return { stop: () => { } };

  console.log(`[Scheduler] Starting conversation scheduler (interval: ${O.baseIntervalMs}ms).`);

  let timer: number | null = null;
  let stopped = false;
  let running = false;

  /** 予定時刻を返す。未設定や、時計のずれなどで先すぎる値なら決め直す */
  const resolveNextRun = (): number => {
    const saved = readNextRun();
    const now = nowTs();
    if (saved !== null && saved <= now + Math.max(10_000, O.baseIntervalMs * 1.2)) return saved;
    const next = now + jitter(O.baseIntervalMs);
    writeNextRun(next);
    return next;
  };

  const tick = async () => {
    try {
      /* 非アクティブでもタイマーは回す仕様に変更
      // タブ切替などで重複させない
      if (document.hidden) {
        scheduleNext();
        return;
      }
      */
      // 先に次の予定を入れる。生成中の再読み込みや別タブで二重に始めないため
      writeNextRun(nowTs() + jitter(O.baseIntervalMs));
      const result = await triggerConversationNow({ baseIntervalMs: O.baseIntervalMs });
      if (result.status === "started") {
        console.log(
          "[Scheduler] Conversation started.",
          result.threadId ? `threadId=${result.threadId}` : "(new)",
          `participants=[${result.participants.join(", ")}]`,
        );
        return;
      }

      if (result.reason === "recently_ran") {
        writeNextRun((readLastRun() ?? nowTs()) + minRunGapMs(O.baseIntervalMs));
      } else if (
        result.reason === "not_enough_awake"
        || result.reason === "participant_sleeping"
        || result.reason === "relation_none"
      ) {
        // no_target は API 失敗後にも返るため含めない（短い間隔で生成を繰り返さないため）
        writeNextRun(nowTs() + SKIP_RETRY_MS);
      }

      switch (result.reason) {
        case "locked":
          console.log("[Scheduler] Skipping: locked by another tab.");
          return;
        case "recently_ran":
          console.log("[Scheduler] Skipping: conversation ran recently.");
          return;
        case "not_enough_awake":
          console.log(
            "[Scheduler] Skipping: Not enough awake residents to start a conversation.",
          );
          return;
        case "no_target":
          console.log(
            "[Scheduler] Skipping: No target thread or new pair found.",
          );
          return;
        case "relation_none":
          console.log(
            "[Scheduler] Skipping conversation: relation is 'none' between participants.",
          );
          return;
        case "participant_sleeping": {
          const [pA = "participant_A", pB = "participant_B"] = result.participants ?? [];
          console.log(
            `[Scheduler] Skipping conversation: ${pA} or ${pB} is sleeping.`,
          );
          return;
        }
      }
    } catch (e) {
      const msg = (e as any)?.message ?? String(e);
      clearLock();

      if (typeof msg === "string" && msg.includes("unauthenticated")) {
        console.warn(
          "[Scheduler] Disabled: Conversations API returned unauthenticated. Please re-login.",
        );
        writeNextRun(nowTs()); // 再ログイン後すぐに始められるよう予定を戻す
        stopped = true; // 以後 scheduleNext は何もしないように
        return;
      }

      console.warn("[Scheduler] Failed to run conversation:", e);
    }
  };

  const check = async () => {
    if (stopped || running) return;
    running = true;
    try {
      try {
        if (await runDueInvite(O.baseIntervalMs)) return;
      } catch (error) {
        console.warn("[Scheduler] Failed to run invited conversation:", error);
      }
      if (nowTs() >= resolveNextRun()) await tick();
    } finally {
      running = false;
      scheduleNext();
    }
  };

  const scheduleNext = (minDelayMs = 1_000, maxDelayMs = CHECK_INTERVAL_MS) => {
    if (stopped) return;
    if (timer !== null) window.clearTimeout(timer);
    const remaining = resolveNextRun() - nowTs();
    timer = window.setTimeout(() => {
      timer = null;
      void check();
    }, Math.max(minDelayMs, Math.min(maxDelayMs, remaining)));
  };

  // 初回起動。閉じている間に会う時刻が来た誘いを待たせないよう、自動会話の予定が先でも確認する
  scheduleNext(STARTUP_DELAY_MS, STARTUP_DELAY_MS);

  // 裏に回っていたタブが表示されたら、すぐに予定時刻を確認する
  const onVis = () => {
    if (!document.hidden && !running) scheduleNext(1_000, 1_000);
  };
  document.addEventListener("visibilitychange", onVis);

  // 停止ハンドラ
  const stop = () => {
    stopped = true;
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
    document.removeEventListener("visibilitychange", onVis);
    clearLock();
  };

  return { stop };
}
