import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listLocal: vi.fn(),
  selectConversationCandidates: vi.fn(),
}));

vi.mock("@/lib/db-local", () => ({
  listLocal: mocks.listLocal,
}));

vi.mock("@/lib/conversation/candidates", () => ({
  selectConversationCandidates: mocks.selectConversationCandidates,
}));

import { runDueWish, startConversationScheduler, triggerConversationNow } from "@/lib/scheduler/conversation-scheduler";

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    clear: () => {
      map.clear();
    },
  };
}

function installBrowserLikeGlobals() {
  const localStorage = createMemoryStorage();
  const listeners = new Map<string, Set<() => void>>();

  const document = {
    hidden: false,
    addEventListener: (event: string, handler: () => void) => {
      const set = listeners.get(event) ?? new Set<() => void>();
      set.add(handler);
      listeners.set(event, set);
    },
    removeEventListener: (event: string, handler: () => void) => {
      const set = listeners.get(event);
      if (!set) return;
      set.delete(handler);
      if (set.size === 0) listeners.delete(event);
    },
  };

  (globalThis as any).window = {
    setTimeout,
    clearTimeout,
    localStorage,
    dispatchEvent: () => true,
  };
  (globalThis as any).document = document;
  (globalThis as any).localStorage = localStorage;
}

let fetchMock: ReturnType<typeof vi.fn>;

function createFetchResponse(input: {
  ok: boolean;
  status?: number;
  body?: unknown;
}) {
  const status = input.status ?? (input.ok ? 200 : 500);
  const bodyText = typeof input.body === "string"
    ? input.body
    : JSON.stringify(input.body ?? {});
  return {
    ok: input.ok,
    status,
    text: async () => bodyText,
    json: async () => {
      try {
        return JSON.parse(bodyText);
      } catch {
        return bodyText;
      }
    },
  };
}

describe("conversation scheduler", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);

    installBrowserLikeGlobals();

    mocks.listLocal.mockImplementation(async (table: string) => {
      switch (table) {
        case "residents":
          return [
            { id: "resident_A", name: "A", deleted: false },
            { id: "resident_B", name: "B", deleted: false },
          ];
        case "presets":
        case "relations":
        case "topic_threads":
          return [];
        default:
          return [];
      }
    });

    mocks.selectConversationCandidates.mockImplementation(
      (_now: Date, residents: Array<{ id: string }>) => residents,
    );

    fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => "{}",
      json: async () => ({}),
    });
    (globalThis as any).fetch = fetchMock;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete (globalThis as any).window;
    delete (globalThis as any).document;
    delete (globalThis as any).localStorage;
    delete (globalThis as any).fetch;
  });

  it("早期return経路でもタイマーが増殖しない", async () => {
    mocks.selectConversationCandidates.mockReturnValue([]);
    const scheduler = startConversationScheduler({ baseIntervalMs: 10_000 });

    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(vi.getTimerCount()).toBe(1);

    scheduler.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("複数起動でも最短間隔内の会話生成は1回だけ", async () => {
    const s1 = startConversationScheduler({ baseIntervalMs: 900_000 });

    // 2つ目のタブ起動を模擬（同じlocalStorageを共有）
    await vi.advanceTimersByTimeAsync(300_000);
    const s2 = startConversationScheduler({ baseIntervalMs: 900_000 });

    // 1つ目の初回実行（720,000ms）
    await vi.advanceTimersByTimeAsync(420_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 2つ目の初回実行（1,020,000ms）は最短間隔未満のためスキップ
    await vi.advanceTimersByTimeAsync(300_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    s1.stop();
    s2.stop();
  });

  it("再読み込みしても待ち時間が最初からにならない", async () => {
    const first = startConversationScheduler({ baseIntervalMs: 900_000 });
    await vi.advanceTimersByTimeAsync(600_000);
    first.stop();

    const second = startConversationScheduler({ baseIntervalMs: 900_000 });
    await vi.advanceTimersByTimeAsync(119_000);
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    second.stop();
  });

  it("閉じている間に予定時刻を何回分過ぎても、開いたときに始めるのは1回だけ", async () => {
    startConversationScheduler({ baseIntervalMs: 900_000 }).stop();
    vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000);

    const scheduler = startConversationScheduler({ baseIntervalMs: 900_000 });
    await vi.advanceTimersByTimeAsync(9_000);
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    scheduler.stop();
  });

  it("タブ停止でタイマーが進まなくても、復帰後すぐに始める", async () => {
    const scheduler = startConversationScheduler({ baseIntervalMs: 900_000 });
    await vi.advanceTimersByTimeAsync(60_000);
    vi.setSystemTime(Date.now() + 20 * 60 * 1000);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    scheduler.stop();
  });

  it("生成中に再読み込みしても二重に始めない", async () => {
    fetchMock.mockImplementation(() => new Promise(() => {}));
    const first = startConversationScheduler({ baseIntervalMs: 900_000 });
    await vi.advanceTimersByTimeAsync(721_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    first.stop();

    const second = startConversationScheduler({ baseIntervalMs: 900_000 });
    await vi.advanceTimersByTimeAsync(300_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    second.stop();
  });

  it("睡眠中で見送ったときは次の周期を待たず、起きたら始める", async () => {
    mocks.selectConversationCandidates.mockReturnValue([]);
    const scheduler = startConversationScheduler({ baseIntervalMs: 900_000 });
    await vi.advanceTimersByTimeAsync(721_000);
    expect(fetchMock).not.toHaveBeenCalled();

    mocks.selectConversationCandidates.mockImplementation(
      (_now: Date, residents: Array<{ id: string }>) => residents,
    );
    await vi.advanceTimersByTimeAsync(61_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    scheduler.stop();
  });

  it("生成に失敗したときは間を空け、連続で呼び出さない", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchMock.mockResolvedValue(createFetchResponse({ ok: false, status: 500, body: { error: "x" } }));
    const scheduler = startConversationScheduler({ baseIntervalMs: 900_000 });
    await vi.advanceTimersByTimeAsync(721_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(700_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    scheduler.stop();
  });

  it("API を呼んだ末に相手が見つからなかったときも、間を空ける", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.listLocal.mockImplementation(async (table: string) => {
      if (table === "residents") return [{ id: "resident_A" }, { id: "resident_B" }];
      if (table === "topic_threads") {
        return [{ id: "t1", participants: ["resident_A", "resident_B"], status: "ongoing" }];
      }
      return [];
    });
    fetchMock.mockResolvedValue(
      createFetchResponse({ ok: false, status: 404, body: { error: "thread_not_found" } }),
    );
    const scheduler = startConversationScheduler({ baseIntervalMs: 900_000 });
    await vi.advanceTimersByTimeAsync(721_000);
    const calls = fetchMock.mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(700_000);
    expect(fetchMock).toHaveBeenCalledTimes(calls);
    scheduler.stop();
  });

  it("手動発火(force)は最短間隔内でも会話生成を実行できる", async () => {
    const now = Date.now();
    (globalThis as any).localStorage.setItem("reladen:conv-scheduler:last-run", String(now));

    const result = await triggerConversationNow({
      force: true,
      baseIntervalMs: 900_000,
    });

    expect(result.status).toBe("started");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0]?.[1]?.body ?? "{}");
    expect(body).toEqual({ participants: ["resident_A", "resident_B"] });
  });

  it("手動発火(forceなし)は最短間隔内だと skipped を返す", async () => {
    const now = Date.now();
    (globalThis as any).localStorage.setItem("reladen:conv-scheduler:last-run", String(now));

    const result = await triggerConversationNow({
      force: false,
      baseIntervalMs: 900_000,
    });

    expect(result).toMatchObject({ status: "skipped", reason: "recently_ran" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("既存スレッドがある場合は threadId のみを送信する", async () => {
    mocks.listLocal.mockImplementation(async (table: string) => {
      switch (table) {
        case "residents":
          return [
            { id: "resident_A", name: "A", deleted: false },
            { id: "resident_B", name: "B", deleted: false },
          ];
        case "relations":
          return [];
        case "topic_threads":
          return [
            {
              id: "thread_1",
              participants: ["resident_A", "resident_B"],
              status: "ongoing",
              updated_at: "2026-01-01T00:00:00.000Z",
              deleted: false,
            },
          ];
        default:
          return [];
      }
    });

    const result = await triggerConversationNow({
      force: true,
      baseIntervalMs: 900_000,
    });

    expect(result.status).toBe("started");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0]?.[1]?.body ?? "{}");
    expect(body).toEqual({ threadId: "thread_1" });
  });

  it("sleeping な ongoing スレッドがあっても起床中の新規ペアへフォールバックする", async () => {
    mocks.listLocal.mockImplementation(async (table: string) => {
      switch (table) {
        case "residents":
          return [
            { id: "resident_A", name: "A", deleted: false },
            { id: "resident_B", name: "B", deleted: false },
            { id: "resident_C", name: "C", deleted: false },
            { id: "resident_D", name: "D", deleted: false },
          ];
        case "relations":
          return [];
        case "topic_threads":
          return [
            {
              id: "thread_sleeping",
              participants: ["resident_A", "resident_B"],
              status: "ongoing",
              updated_at: "2026-01-01T00:00:00.000Z",
              deleted: false,
            },
          ];
        default:
          return [];
      }
    });
    mocks.selectConversationCandidates.mockImplementation(() => ([
      { id: "resident_C", name: "C", deleted: false },
      { id: "resident_D", name: "D", deleted: false },
    ]));

    const result = await triggerConversationNow({
      force: true,
      baseIntervalMs: 900_000,
    });

    expect(result).toMatchObject({
      status: "started",
      threadId: undefined,
      participants: ["resident_C", "resident_D"],
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0]?.[1]?.body ?? "{}");
    expect(body).toEqual({ participants: ["resident_C", "resident_D"] });
  });

  it("sleeping な ongoing しかなく代替候補が尽きた時のみ participant_sleeping を返す", async () => {
    mocks.listLocal.mockImplementation(async (table: string) => {
      switch (table) {
        case "residents":
          return [
            { id: "resident_A", name: "A", deleted: false },
            { id: "resident_B", name: "B", deleted: false },
            { id: "resident_C", name: "C", deleted: false },
            { id: "resident_D", name: "D", deleted: false },
          ];
        case "relations":
          return [
            {
              id: "rel_cd_none",
              a_id: "resident_C",
              b_id: "resident_D",
              type: "none",
              deleted: false,
            },
          ];
        case "topic_threads":
          return [
            {
              id: "thread_sleeping",
              participants: ["resident_A", "resident_B"],
              status: "ongoing",
              updated_at: "2026-01-01T00:00:00.000Z",
              deleted: false,
            },
          ];
        default:
          return [];
      }
    });
    mocks.selectConversationCandidates.mockImplementation(() => ([
      { id: "resident_C", name: "C", deleted: false },
      { id: "resident_D", name: "D", deleted: false },
    ]));

    const result = await triggerConversationNow({
      force: true,
      baseIntervalMs: 900_000,
    });

    expect(result).toEqual({
      status: "skipped",
      reason: "participant_sleeping",
      participants: ["resident_A", "resident_B"],
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("thread_not_found の場合は participants で再試行する", async () => {
    mocks.listLocal.mockImplementation(async (table: string) => {
      switch (table) {
        case "residents":
          return [
            { id: "resident_A", name: "A", deleted: false },
            { id: "resident_B", name: "B", deleted: false },
          ];
        case "relations":
          return [];
        case "topic_threads":
          return [
            {
              id: "thread_1",
              participants: ["resident_A", "resident_B"],
              status: "ongoing",
              updated_at: "2026-01-01T00:00:00.000Z",
              deleted: false,
            },
          ];
        default:
          return [];
      }
    });

    fetchMock
      .mockResolvedValueOnce(
        createFetchResponse({
          ok: false,
          status: 404,
          body: { error: "thread_not_found" },
        }),
      )
      .mockResolvedValueOnce(createFetchResponse({ ok: true, body: {} }));

    const result = await triggerConversationNow({
      force: true,
      baseIntervalMs: 900_000,
    });

    expect(result).toMatchObject({
      status: "started",
      threadId: undefined,
      participants: ["resident_A", "resident_B"],
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1]?.body ?? "{}")).toEqual({
      threadId: "thread_1",
    });
    expect(JSON.parse(fetchMock.mock.calls[1]?.[1]?.body ?? "{}")).toEqual({
      participants: ["resident_A", "resident_B"],
    });
  });

  it("invalid_thread_participants の場合は participants で再試行する", async () => {
    mocks.listLocal.mockImplementation(async (table: string) => {
      switch (table) {
        case "residents":
          return [
            { id: "resident_A", name: "A", deleted: false },
            { id: "resident_B", name: "B", deleted: false },
          ];
        case "relations":
          return [];
        case "topic_threads":
          return [
            {
              id: "thread_1",
              participants: ["resident_A", "resident_B"],
              status: "ongoing",
              updated_at: "2026-01-01T00:00:00.000Z",
              deleted: false,
            },
          ];
        default:
          return [];
      }
    });

    fetchMock
      .mockResolvedValueOnce(
        createFetchResponse({
          ok: false,
          status: 422,
          body: { error: "invalid_thread_participants" },
        }),
      )
      .mockResolvedValueOnce(createFetchResponse({ ok: true, body: {} }));

    const result = await triggerConversationNow({
      force: true,
      baseIntervalMs: 900_000,
    });

    expect(result).toMatchObject({
      status: "started",
      threadId: undefined,
      participants: ["resident_A", "resident_B"],
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1]?.body ?? "{}")).toEqual({
      threadId: "thread_1",
    });
    expect(JSON.parse(fetchMock.mock.calls[1]?.[1]?.body ?? "{}")).toEqual({
      participants: ["resident_A", "resident_B"],
    });
  });

  it("再試行も失敗した場合は代替ペアで継続する", async () => {
    mocks.listLocal.mockImplementation(async (table: string) => {
      switch (table) {
        case "residents":
          return [
            { id: "resident_A", name: "A", deleted: false },
            { id: "resident_B", name: "B", deleted: false },
            { id: "resident_C", name: "C", deleted: false },
          ];
        case "relations":
          return [];
        case "topic_threads":
          return [
            {
              id: "thread_1",
              participants: ["resident_A", "resident_B"],
              status: "ongoing",
              updated_at: "2026-01-01T00:00:00.000Z",
              deleted: false,
            },
          ];
        default:
          return [];
      }
    });

    fetchMock
      .mockResolvedValueOnce(
        createFetchResponse({
          ok: false,
          status: 404,
          body: { error: "thread_not_found" },
        }),
      )
      .mockResolvedValueOnce(
        createFetchResponse({
          ok: false,
          status: 500,
          body: { error: "conversation_failed" },
        }),
      )
      .mockResolvedValueOnce(createFetchResponse({ ok: true, body: {} }));

    const result = await triggerConversationNow({
      force: true,
      baseIntervalMs: 900_000,
    });

    expect(result.status).toBe("started");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1]?.body ?? "{}")).toEqual({
      threadId: "thread_1",
    });
    expect(JSON.parse(fetchMock.mock.calls[1]?.[1]?.body ?? "{}")).toEqual({
      participants: ["resident_A", "resident_B"],
    });
    const thirdBody = JSON.parse(fetchMock.mock.calls[2]?.[1]?.body ?? "{}");
    expect(Array.isArray(thirdBody.participants)).toBe(true);
    expect(thirdBody.participants).not.toEqual(["resident_A", "resident_B"]);
  });

  it("再試行失敗かつ代替ペアがない場合でも skipped で返す", async () => {
    mocks.listLocal.mockImplementation(async (table: string) => {
      switch (table) {
        case "residents":
          return [
            { id: "resident_A", name: "A", deleted: false },
            { id: "resident_B", name: "B", deleted: false },
          ];
        case "relations":
          return [];
        case "topic_threads":
          return [
            {
              id: "thread_1",
              participants: ["resident_A", "resident_B"],
              status: "ongoing",
              updated_at: "2026-01-01T00:00:00.000Z",
              deleted: false,
            },
          ];
        default:
          return [];
      }
    });

    fetchMock
      .mockResolvedValueOnce(
        createFetchResponse({
          ok: false,
          status: 404,
          body: { error: "thread_not_found" },
        }),
      )
      .mockResolvedValueOnce(
        createFetchResponse({
          ok: false,
          status: 500,
          body: { error: "conversation_failed" },
        }),
      );

    const result = await triggerConversationNow({
      force: true,
      baseIntervalMs: 900_000,
    });

    expect(result).toEqual({ status: "skipped", reason: "no_target" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  describe("願い事", () => {
    const NEXT_RUN = "reladen:conv-scheduler:next-run";
    const place = (scheduledInMs: number, willHappen = true) => {
      const at = (ms: number) => new Date(Date.now() + ms).toISOString();
      const fallback = mocks.listLocal.getMockImplementation()!;
      mocks.listLocal.mockImplementation(async (table: string) => {
        if (table === "events") {
          return [{ id: "wish", kind: "system", deleted: false, payload: {
            type: "wish", participants: ["resident_A", "resident_B"], names: ["A", "B"], willHappen, text: "空を見る", timing: "any",
            wishedAt: at(-3_600_000), scheduledAt: at(scheduledInMs), status: "waiting",
          } }];
        }
        if (table === "world_states") {
          return [{ id: "w", deleted: false, updated_at: at(0), weatherCurrent: { kind: "rain", lastChangedAt: at(-60 * 60_000) } }];
        }
        return fallback(table);
      });
    };
    const sentBody = () => JSON.parse(fetchMock.mock.calls[0][1].body);

    it("起こる時刻が来たら、次の自動会話の代わりに作り、予定を1回分先へ送る", async () => {
      place(-1_000);
      localStorage.setItem(NEXT_RUN, String(Date.now() + 1_000));

      expect(await runDueWish(900_000)).toBe(true);
      expect(sentBody()).toEqual({ wishId: "wish", weather: "rain" });
      expect(Number(localStorage.getItem(NEXT_RUN))).toBe(Date.now() + 720_000);
    });

    it("自動会話の予定がまだ先でも、開いて10秒で作り始める", async () => {
      place(-1_000);
      localStorage.setItem(NEXT_RUN, String(Date.now() + 600_000));
      const { stop } = startConversationScheduler({ baseIntervalMs: 900_000 });
      await vi.advanceTimersByTimeAsync(9_000);
      expect(fetchMock).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(sentBody().wishId).toBe("wish");
      stop();
    });

    it("起こらない願い事では、時刻が来ても会話を作らない", async () => {
      place(-1_000, false);
      expect(await runDueWish(900_000)).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("起こる時刻の前は何もしない", async () => {
      place(60_000);
      expect(await runDueWish(900_000)).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("起きたあとに天気が変わっていたら、天気は伝えない", async () => {
      place(-2 * 60 * 60_000);
      await runDueWish(900_000);
      expect(sentBody()).toEqual({ wishId: "wish" });
    });

    it("作れなかったら自動会話の予定を戻し、15分は試し直さない", async () => {
      place(-1_000);
      const planned = String(Date.now() + 1_000);
      localStorage.setItem(NEXT_RUN, planned);
      fetchMock.mockResolvedValue(createFetchResponse({ ok: false, status: 500, body: { error: "conversation_failed" } }));

      expect(await runDueWish(900_000)).toBe(false);
      expect(localStorage.getItem(NEXT_RUN)).toBe(planned);
      await runDueWish(900_000);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      vi.setSystemTime(Date.now() + 15 * 60_000);
      await runDueWish(900_000);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });
});
