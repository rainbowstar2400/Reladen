import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EvalInput, EvaluationResult } from "@/lib/evaluation/evaluate-conversation";

const mocks = vi.hoisted(() => ({
  listKV: vi.fn(),
  listActiveKV: vi.fn(),
  getKV: vi.fn(),
  putKV: vi.fn(),
  MockKvUnauthenticatedError: class MockKvUnauthenticatedError extends Error {},
  callGptForConversation: vi.fn(),
  callGptForSituation: vi.fn(),
  evaluateConversation: vi.fn(),
  persistConversation: vi.fn(),
  newId: vi.fn(),
  selectTopic: vi.fn(),
  buildConversationStructure: vi.fn(),
  shouldGeneratePromise: vi.fn(),
  generateSnippetsIfStale: vi.fn(),
  generateRecentEventsIfStale: vi.fn(),
}));

vi.mock("@/lib/db/kv-server", () => ({
  listKV: mocks.listKV,
  listActiveKV: mocks.listActiveKV,
  getKV: mocks.getKV,
  putKV: mocks.putKV,
  KvUnauthenticatedError: mocks.MockKvUnauthenticatedError,
}));

vi.mock("@/lib/gpt/call-gpt-for-conversation", () => ({
  callGptForConversation: mocks.callGptForConversation,
}));

vi.mock("@/lib/gpt/call-gpt-for-situation", () => ({
  callGptForSituation: mocks.callGptForSituation,
}));

vi.mock("@/lib/evaluation/evaluate-conversation", () => ({
  evaluateConversation: mocks.evaluateConversation,
}));

vi.mock("@/lib/persist/persist-conversation", () => ({
  persistConversation: mocks.persistConversation,
}));

vi.mock("@/lib/newId", () => ({
  newId: mocks.newId,
}));

vi.mock("@/lib/batch/generate-snippets", () => ({
  generateSnippetsIfStale: mocks.generateSnippetsIfStale,
}));

vi.mock("@/lib/batch/generate-recent-events", () => ({
  generateRecentEventsIfStale: mocks.generateRecentEventsIfStale,
}));

vi.mock("@repo/shared/logic/topic-selection", async () => {
  const actual = await vi.importActual<typeof import("@repo/shared/logic/topic-selection")>(
    "@repo/shared/logic/topic-selection",
  );
  return {
    ...actual,
    selectTopic: mocks.selectTopic,
  };
});

vi.mock("@repo/shared/logic/conversation-structure", async () => {
  const actual = await vi.importActual<typeof import("@repo/shared/logic/conversation-structure")>(
    "@repo/shared/logic/conversation-structure",
  );
  return {
    ...actual,
    buildConversationStructure: mocks.buildConversationStructure,
  };
});

vi.mock("@repo/shared/logic/promise", async () => {
  const actual = await vi.importActual<typeof import("@repo/shared/logic/promise")>(
    "@repo/shared/logic/promise",
  );
  return {
    ...actual,
    shouldGeneratePromise: mocks.shouldGeneratePromise,
  };
});

import {
  ConversationStartError,
  runConversation,
  previewWish, runConversationFromApi,
} from "@/lib/conversation/run-conversation";

const A_ID = "11111111-1111-4111-8111-111111111111";
const B_ID = "22222222-2222-4222-8222-222222222222";
const THREAD_ID = "33333333-3333-4333-8333-333333333333";
const EVENT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const baseEvalResult: EvaluationResult = {
  deltas: {
    aToB: {
      favor: 0,
      impression: "none",
      impressionState: {
        base: "none",
        special: null,
        baseBeforeSpecial: null,
      },
    },
    bToA: {
      favor: 0,
      impression: "none",
      impressionState: {
        base: "none",
        special: null,
        baseBeforeSpecial: null,
      },
    },
  },
  recentDeltas: { aToB: [], bToA: [] },
  threadNextState: "ongoing",
  systemLine: "",
};

function baseResidents() {
  return [
    {
      id: A_ID,
      name: "Alice",
      traits: { sociability: 2, empathy: 3, stubbornness: 2, activity: 2, expressiveness: 2 },
      interests: ["料理"],
      first_person: null,
      speech_preset: null,
      gender: "female",
      age: 21,
      occupation: "学生",
      mbti: "ISFJ",
      deleted: false,
    },
    {
      id: B_ID,
      name: "Bob",
      traits: { sociability: 5, empathy: 3, stubbornness: 3, activity: 5, expressiveness: 4 },
      interests: ["釣り", "料理"],
      first_person: null,
      speech_preset: null,
      gender: "male",
      age: 22,
      occupation: "会社員",
      mbti: "ESTP",
      deleted: false,
    },
  ];
}

describe("run-conversation", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();

    mocks.newId.mockReturnValue(THREAD_ID);
    mocks.putKV.mockResolvedValue(undefined);
    mocks.callGptForSituation.mockResolvedValue("駅前の信号待ちで隣に立ち、自然に会話が始まった");
    mocks.generateSnippetsIfStale.mockResolvedValue(0);
    mocks.generateRecentEventsIfStale.mockResolvedValue(0);

    mocks.listKV.mockImplementation(async (table: string) => {
      switch (table) {
        case "topic_threads":
          return [];
        case "residents":
          return baseResidents();
        case "presets":
          return [];
        case "relations":
          return [
            {
              id: "44444444-4444-4444-8444-444444444444",
              a_id: A_ID,
              b_id: B_ID,
              type: "friend",
              deleted: false,
              updated_at: "2026-01-01T00:00:00.000Z",
            },
          ];
        case "feelings":
          return [];
        case "events":
          return [];
        default:
          return [];
      }
    });
    mocks.listActiveKV.mockImplementation(async (table: string) => {
      const rows = await mocks.listKV(table);
      if (!Array.isArray(rows)) return [];
      return rows.filter((row) => !row?.deleted);
    });
    mocks.getKV.mockImplementation(async (table: string, id: string) => {
      const rows = await mocks.listActiveKV(table);
      return rows.find((row: Record<string, unknown>) => row?.id === id) ?? null;
    });

    mocks.selectTopic.mockImplementation((_input, initiator) => ({
      selected: {
        source: "personal_interest",
        label: "釣り",
        detail: `${initiator.name}の興味`,
      },
      candidates: [
        { source: "personal_interest", label: "釣り", detail: "候補", score: 8 },
      ],
    }));

    mocks.buildConversationStructure.mockImplementation((input) => {
      const initiator = input.initiatorOverrideId === input.characterB.id
        ? input.characterB
        : input.characterA;
      const responder = initiator.id === input.characterA.id ? input.characterB : input.characterA;
      return {
        initiatorId: initiator.id,
        initiatorName: initiator.name,
        responderId: responder.id,
        responderName: responder.name,
        initiatorStance: "enthusiastic",
        responderStance: "agreeable",
        temperature: "warm",
        initiatorTurnLength: "1〜2文",
        responderTurnLength: "1文",
      };
    });

    mocks.callGptForConversation.mockImplementation(async (promptInput, structure) => ({
      output: {
        threadId: promptInput.threadId,
        participants: [promptInput.characters[0].id, promptInput.characters[1].id],
        topic: promptInput.topic.label,
        lines: [
          { speaker: structure.initiatorId, text: "こんにちは" },
          { speaker: structure.responderId, text: "やあ" },
          { speaker: structure.initiatorId, text: "元気？" },
          { speaker: structure.responderId, text: "元気だよ" },
          { speaker: structure.initiatorId, text: "釣りの話しよう" },
          { speaker: structure.responderId, text: "いいね" },
        ],
        meta: {
          tags: [],
          qualityHints: {
            turnBalance: "balanced",
            coherence: "good",
            tone: "neutral",
          },
          debug: [],
          memory: {
            summary: "会話した",
            topicsCovered: ["釣り"],
            unresolvedThreads: [],
            knowledgeGained: [],
          },
        },
      },
      retried: false,
      violations: [],
    }));

    mocks.evaluateConversation.mockImplementation((_input: EvalInput) => baseEvalResult);
    mocks.persistConversation.mockResolvedValue({ eventId: EVENT_ID });
    mocks.shouldGeneratePromise.mockReturnValue(false);
  });

  it("threadId 経路では topic_threads から participants を解決する", async () => {
    mocks.listKV.mockImplementation(async (table: string) => {
      if (table === "topic_threads") {
        return [
          {
            id: THREAD_ID,
            participants: [A_ID, B_ID],
            deleted: false,
          },
        ];
      }
      return (await (async () => {
        switch (table) {
          case "residents":
            return baseResidents();
          case "presets":
            return [];
          case "relations":
            return [{ a_id: A_ID, b_id: B_ID, type: "friend", deleted: false }];
          case "feelings":
            return [];
          default:
            return [];
        }
      })()) as unknown[];
    });

    const result = await runConversationFromApi({ threadId: THREAD_ID });

    expect(result).toEqual({ eventId: EVENT_ID, threadId: THREAD_ID });
    expect(mocks.evaluateConversation).toHaveBeenCalledWith(
      expect.objectContaining({
        participants: [A_ID, B_ID],
      }),
    );
  });

  it("ongoing スレッド起動時は約束抽選をスキップし、promise_fulfillment を強制する", async () => {
    mocks.shouldGeneratePromise.mockReturnValue(true);
    mocks.listKV.mockImplementation(async (table: string) => {
      if (table === "topic_threads") {
        return [
          {
            id: THREAD_ID,
            participants: [A_ID, B_ID],
            status: "ongoing",
            deleted: false,
          },
        ];
      }
      switch (table) {
        case "residents":
          return baseResidents();
        case "presets":
          return [];
        case "relations":
          return [{ a_id: A_ID, b_id: B_ID, type: "friend", deleted: false }];
        case "feelings":
          return [];
        default:
          return [];
      }
    });

    await runConversationFromApi({ threadId: THREAD_ID });

    expect(mocks.shouldGeneratePromise).not.toHaveBeenCalled();
    expect(mocks.callGptForConversation).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationType: "promise_fulfillment",
      }),
      expect.anything(),
      expect.anything(),
    );
    expect(mocks.evaluateConversation).toHaveBeenCalledWith(
      expect.objectContaining({
        promiseFlag: false,
      }),
    );
  });

  it("done スレッド起動時は通常の約束抽選を行う", async () => {
    mocks.shouldGeneratePromise.mockReturnValue(true);
    mocks.listKV.mockImplementation(async (table: string) => {
      if (table === "topic_threads") {
        return [
          {
            id: THREAD_ID,
            participants: [A_ID, B_ID],
            status: "done",
            deleted: false,
          },
        ];
      }
      switch (table) {
        case "residents":
          return baseResidents();
        case "presets":
          return [];
        case "relations":
          return [{ a_id: A_ID, b_id: B_ID, type: "friend", deleted: false }];
        case "feelings":
          return [];
        default:
          return [];
      }
    });

    await runConversationFromApi({ threadId: THREAD_ID });

    expect(mocks.shouldGeneratePromise).toHaveBeenCalledTimes(1);
    expect(mocks.callGptForConversation).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationType: "promise_generation",
      }),
      expect.anything(),
      expect.anything(),
    );
    expect(mocks.evaluateConversation).toHaveBeenCalledWith(
      expect.objectContaining({
        promiseFlag: true,
      }),
    );
  });

  it("thread が存在しない場合は thread_not_found を返す", async () => {
    const result = runConversationFromApi({ threadId: THREAD_ID });
    await expect(result).rejects.toBeInstanceOf(ConversationStartError);
    await expect(result).rejects.toMatchObject({
      code: "thread_not_found",
      status: 404,
    });
  });

  it("thread.participants が不正なら invalid_thread_participants を返す", async () => {
    mocks.listKV.mockImplementation(async (table: string) => {
      if (table === "topic_threads") {
        return [
          {
            id: THREAD_ID,
            participants: [A_ID],
            deleted: false,
          },
        ];
      }
      return [];
    });

    await expect(runConversationFromApi({ threadId: THREAD_ID })).rejects.toMatchObject({
      code: "invalid_thread_participants",
      status: 422,
    });
  });

  describe("願い事", () => {
    const wish = {
      id: "99999999-9999-4999-8999-999999999999",
      type: "wish" as const,
      participants: [A_ID, B_ID] as [string, string],
      text: "並んで夜空を見上げる",
      names: ["A", "B"] as [string, string],
      willHappen: true,
      timing: "night" as const,
      wishedAt: "2026-12-23T01:00:00.000Z",
      scheduledAt: "2026-12-23T12:40:00.000Z", // 日本時間 21:40
      status: "running" as const,
    };
    const withTable = (name: string, rows: unknown[]) => {
      const fallback = mocks.listKV.getMockImplementation();
      mocks.listKV.mockImplementation(async (table: string) => (table === name ? rows : fallback?.(table) ?? []));
    };

    it("話題の抽選と場面生成をせず、書いた場面で会話し、記録を残す", async () => {
      await runConversationFromApi({ wish, weather: "cloudy" });

      expect(mocks.selectTopic).not.toHaveBeenCalled();
      expect(mocks.callGptForSituation).not.toHaveBeenCalled();
      const [promptInput] = mocks.callGptForConversation.mock.calls[0];
      expect(promptInput.wish).toEqual({ text: wish.text, firstMeeting: false });
      expect(promptInput.environment).toEqual({ timeOfDay: "夜", weather: "くもり" });
      expect(promptInput.gameDate).toBe("12月23日");
      expect(mocks.buildConversationStructure.mock.calls[0][0].bothWilling).toBe(true);
      expect(mocks.persistConversation).toHaveBeenCalledWith(expect.objectContaining({
        wish: { id: wish.id, text: wish.text },
        occurredAt: new Date(wish.scheduledAt),
      }));
      expect(mocks.putKV).not.toHaveBeenCalledWith("relations", expect.anything());
    });

    it("関係なしの2人は初対面として会話し、顔見知りになる", async () => {
      withTable("relations", [{ id: "r", a_id: B_ID, b_id: A_ID, type: "none", deleted: false }]);

      await runConversationFromApi({ wish });

      expect(mocks.callGptForConversation.mock.calls[0][0].wish.firstMeeting).toBe(true);
      expect(mocks.putKV).toHaveBeenCalledWith("relations", expect.objectContaining({ id: "r", type: "acquaintance" }));
    });

    it("試し見は、初対面の2人でも会話を返し、何も保存しない", async () => {
      withTable("relations", [{ id: "r", a_id: A_ID, b_id: B_ID, type: "none", deleted: false }]);

      const preview = await previewWish({ wish, weather: "cloudy" });

      expect(preview.lines.length).toBeGreaterThan(0);
      expect(mocks.callGptForConversation.mock.calls[0][0].wish.firstMeeting).toBe(true);
      expect(mocks.persistConversation).not.toHaveBeenCalled();
      expect(mocks.putKV).not.toHaveBeenCalled();
      expect(mocks.generateSnippetsIfStale).not.toHaveBeenCalled();
      expect(mocks.generateRecentEventsIfStale).not.toHaveBeenCalled();
    });

    it("願い事がなければ、関係なしの2人はこれまでどおり会話しない", async () => {
      withTable("relations", [{ id: "r", a_id: A_ID, b_id: B_ID, type: "none", deleted: false }]);
      await expect(runConversationFromApi({ participants: [A_ID, B_ID] })).rejects.toThrow("relation is 'none'");
    });
  });

  it("回答済みの相談を会話に反映し、相談した本人から話し始め、反映したことを記録する", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const CONSULT_ID = "77777777-7777-4777-8777-777777777777";
    const fallbackListKV = mocks.listKV.getMockImplementation();
    mocks.listKV.mockImplementation(async (table: string) => {
      if (table !== "events") return fallbackListKV ? fallbackListKV(table) : [];
      return [{
        id: CONSULT_ID,
        kind: "consult",
        deleted: false,
        payload: {
          residentId: B_ID,
          content: "迷っています。",
          choices: [{ id: "c1", label: "小さなことから" }],
          selectedChoiceId: "c1",
          answeredAt: new Date().toISOString(),
        },
      }];
    });

    await runConversationFromApi({ participants: [A_ID, B_ID] });

    const [promptInput, structure] = mocks.callGptForConversation.mock.calls[0];
    expect(promptInput.consultEcho).toMatchObject({ consultId: CONSULT_ID, advice: "小さなことから" });
    expect(promptInput.topic.source).toBe("self_experience");
    expect(structure.initiatorId).toBe(B_ID);
    expect(mocks.persistConversation).toHaveBeenCalledWith(expect.objectContaining({ consultEchoId: CONSULT_ID }));
  });

  it("2人の知り合いの話し方を渡し、知らない住人の分は渡さない", async () => {
    const KNOWN_ID = "99999999-9999-4999-8999-999999999999";
    const STRANGER_ID = "88888888-8888-4888-8888-888888888888";
    const fallbackListKV = mocks.listKV.getMockImplementation();
    const fallbackGetKV = mocks.getKV.getMockImplementation();
    mocks.listKV.mockImplementation(async (table: string) => {
      const rows = fallbackListKV ? await fallbackListKV(table) : [];
      if (table === "residents") {
        return [
          ...rows,
          { id: KNOWN_ID, name: "ハル", first_person: "fp", speech_preset: "sp" },
          { id: STRANGER_ID, name: "ナツ", first_person: "fp", speech_preset: "sp" },
        ];
      }
      if (table === "relations") {
        return [
          ...rows,
          { id: "r1", a_id: KNOWN_ID, b_id: A_ID, type: "friend" },
          { id: "r2", a_id: STRANGER_ID, b_id: A_ID, type: "none" },
        ];
      }
      return rows;
    });
    mocks.getKV.mockImplementation(async (table: string, id: string) => {
      if (table === "presets" && id === "fp") return { id, label: "僕" };
      if (table === "presets" && id === "sp") return { id, label: "やわらかい", description: "「〜だね」", example: "いい感じだね" };
      return fallbackGetKV ? fallbackGetKV(table, id) : null;
    });

    await runConversationFromApi({ participants: [A_ID, B_ID] });

    expect(mocks.callGptForConversation.mock.calls[0][0].absentSpeakers).toEqual([
      { name: "ハル", firstPerson: "僕", speech: "やわらかい。「〜だね」", sample: "いい感じだね" },
    ]);
  });

  it("職業はプリセット ID ではなく職業名で AI に渡す", async () => {
    const BAKER_ID = "99999999-9999-4999-8999-999999999999";
    const MISSING_ID = "88888888-8888-4888-8888-888888888888";
    const fallbackListKV = mocks.listKV.getMockImplementation();
    const fallbackGetKV = mocks.getKV.getMockImplementation();
    mocks.listKV.mockImplementation(async (table: string) => {
      if (table === "residents") {
        return [
          { ...baseResidents()[0], occupation: BAKER_ID },
          { ...baseResidents()[1], occupation: MISSING_ID },
        ];
      }
      return fallbackListKV ? fallbackListKV(table) : [];
    });
    mocks.getKV.mockImplementation(async (table: string, id: string) => {
      if (table === "presets") return id === BAKER_ID ? { id, label: "パン職人" } : null;
      return fallbackGetKV ? fallbackGetKV(table, id) : null;
    });

    await runConversationFromApi({ participants: [A_ID, B_ID] });

    const { characters } = mocks.callGptForConversation.mock.calls[0][0];
    expect(characters.map((c: { occupation: string | null }) => c.occupation)).toEqual(["パン職人", null]);
    const situation = mocks.callGptForSituation.mock.calls[0][0];
    expect(situation.characterA.occupation).toBe("パン職人");
  });

  it("presets 取得失敗時は preset_load_failed を返す", async () => {
    const fallbackGetKV = mocks.getKV.getMockImplementation();
    mocks.listKV.mockImplementation(async (table: string) => {
      if (table === "residents") {
        return [
          { ...baseResidents()[0], speech_preset: "preset-a" },
          baseResidents()[1],
        ];
      }
      if (table === "relations") {
        return [{ a_id: A_ID, b_id: B_ID, type: "friend", deleted: false }];
      }
      if (table === "feelings") {
        return [];
      }
      return [];
    });
    mocks.getKV.mockImplementation(async (table: string, id: string) => {
      if (table === "presets" && id === "preset-a") {
        throw new Error("presets unavailable");
      }
      if (!fallbackGetKV) return null;
      return fallbackGetKV(table, id);
    });

    await expect(runConversationFromApi({ participants: [A_ID, B_ID] })).rejects.toMatchObject({
      code: "preset_load_failed",
      status: 503,
    });
  });

  it("presets 取得時の認証エラーはそのまま再throwする", async () => {
    const fallbackGetKV = mocks.getKV.getMockImplementation();
    mocks.listKV.mockImplementation(async (table: string) => {
      if (table === "residents") {
        return [
          { ...baseResidents()[0], speech_preset: "preset-a" },
          baseResidents()[1],
        ];
      }
      if (table === "relations") {
        return [{ a_id: A_ID, b_id: B_ID, type: "friend", deleted: false }];
      }
      return table === "feelings" ? [] : [];
    });
    mocks.getKV.mockImplementation(async (table: string, id: string) => {
      if (table === "presets" && id === "preset-a") {
        throw new mocks.MockKvUnauthenticatedError("unauthenticated");
      }
      if (!fallbackGetKV) return null;
      return fallbackGetKV(table, id);
    });

    await expect(runConversationFromApi({ participants: [A_ID, B_ID] })).rejects.toBeInstanceOf(
      mocks.MockKvUnauthenticatedError,
    );
  });

  it("runConversation は place なし環境でも話題選定の主導者を構造決定へ引き継ぐ", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.99); // 主導者の抽選を固定
    const result = await runConversation({
      participants: [A_ID, B_ID],
      characters: {
        [A_ID]: {
          id: A_ID,
          name: "Alice",
          traits: { sociability: 2, activity: 2, expressiveness: 2, stubbornness: 2 },
          interests: ["料理"],
        },
        [B_ID]: {
          id: B_ID,
          name: "Bob",
          traits: { sociability: 5, activity: 5, expressiveness: 4, stubbornness: 3 },
          interests: ["釣り", "料理"],
        },
      },
      relation: {
        type: "friend",
        feelingAtoB: { label: "curious", score: 50 },
        feelingBtoA: { label: "like", score: 70 },
      },
      environment: {
        timeOfDay: "昼",
      },
      threadId: THREAD_ID,
      situation: "昼休みの廊下で同時に足を止め、目が合った",
    });

    const selectedInitiator = mocks.selectTopic.mock.calls[0]?.[1];
    const topicInput = mocks.selectTopic.mock.calls[0]?.[0];
    const structureInput = mocks.buildConversationStructure.mock.calls[0]?.[0];

    expect(selectedInitiator?.id).toBe(B_ID);
    expect(topicInput?.situation).toBe("昼休みの廊下で同時に足を止め、目が合った");
    expect(structureInput?.initiatorOverrideId).toBe(selectedInitiator?.id);
    expect(result.debug.structure.initiator).toBe("Bob");
  });

  it("約束抽選は主導者がAのとき feelingAtoB.score を使う", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0); // 主導者の抽選を固定
    await runConversation({
      participants: [A_ID, B_ID],
      characters: {
        [A_ID]: {
          id: A_ID,
          name: "Alice",
          traits: { sociability: 5, activity: 5, expressiveness: 4, stubbornness: 4 },
          interests: ["料理", "釣り"],
        },
        [B_ID]: {
          id: B_ID,
          name: "Bob",
          traits: { sociability: 1, activity: 1, expressiveness: 1, stubbornness: 1 },
          interests: ["料理"],
        },
      },
      relation: {
        type: "friend",
        feelingAtoB: { label: "curious", score: 42 },
        feelingBtoA: { label: "like", score: 77 },
      },
      environment: {
        timeOfDay: "昼",
      },
      threadId: THREAD_ID,
      situation: "廊下で偶然目が合った",
    });

    const promiseInput = mocks.shouldGeneratePromise.mock.calls[0]?.[0];
    expect(promiseInput?.favorScore).toBe(42);
  });

  it("約束抽選は主導者がBのとき feelingBtoA.score を使う", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.99); // 主導者の抽選を固定
    await runConversation({
      participants: [A_ID, B_ID],
      characters: {
        [A_ID]: {
          id: A_ID,
          name: "Alice",
          traits: { sociability: 1, activity: 1, expressiveness: 1, stubbornness: 1 },
          interests: ["料理"],
        },
        [B_ID]: {
          id: B_ID,
          name: "Bob",
          traits: { sociability: 5, activity: 5, expressiveness: 4, stubbornness: 4 },
          interests: ["料理", "釣り"],
        },
      },
      relation: {
        type: "friend",
        feelingAtoB: { label: "curious", score: 42 },
        feelingBtoA: { label: "like", score: 77 },
      },
      environment: {
        timeOfDay: "昼",
      },
      threadId: THREAD_ID,
      situation: "廊下で偶然目が合った",
    });

    const promiseInput = mocks.shouldGeneratePromise.mock.calls[0]?.[0];
    expect(promiseInput?.favorScore).toBe(77);
  });

  it("runConversationFromApi は会話履歴の situation を recentSituations として渡す", async () => {
    mocks.listKV.mockImplementation(async (table: string) => {
      switch (table) {
        case "topic_threads":
          return [];
        case "residents":
          return baseResidents();
        case "presets":
          return [];
        case "relations":
          return [{ a_id: A_ID, b_id: B_ID, type: "friend", deleted: false }];
        case "feelings":
          return [];
        case "events":
          return [
            {
              id: "e3",
              kind: "conversation",
              updated_at: "2026-03-20T10:00:00.000Z",
              deleted: false,
              payload: {
                participants: [A_ID, B_ID],
                situation: "雨宿りの軒先で並んだ瞬間、互いに気づいた",
                meta: {
                  memory: {
                    summary: "会話した",
                    topicsCovered: ["天気"],
                    unresolvedThreads: [],
                    knowledgeGained: [],
                  },
                },
              },
            },
            {
              id: "e2",
              kind: "conversation",
              updated_at: "2026-03-20T09:00:00.000Z",
              deleted: false,
              payload: {
                participants: [A_ID, B_ID],
                situation: "昼休みの廊下で同時に足を止め、目が合った",
                meta: {
                  memory: {
                    summary: "会話した",
                    topicsCovered: ["昼休み"],
                    unresolvedThreads: [],
                    knowledgeGained: [],
                  },
                },
              },
            },
            {
              id: "e1",
              kind: "conversation",
              updated_at: "2026-03-20T08:00:00.000Z",
              deleted: false,
              payload: {
                participants: [A_ID, B_ID],
                situation: "雨宿りの軒先で並んだ瞬間、互いに気づいた",
                meta: {
                  memory: {
                    summary: "会話した",
                    topicsCovered: ["帰り道"],
                    unresolvedThreads: [],
                    knowledgeGained: [],
                  },
                },
              },
            },
          ];
        default:
          return [];
      }
    });

    await runConversationFromApi({ participants: [A_ID, B_ID] });

    expect(mocks.callGptForSituation).toHaveBeenCalledWith(
      expect.objectContaining({
        recentSituations: [
          "雨宿りの軒先で並んだ瞬間、互いに気づいた",
          "昼休みの廊下で同時に足を止め、目が合った",
        ],
      }),
    );
  });

  it("runConversationFromApi は feelings 未存在時に好感度初期値30を使う", async () => {
    mocks.listKV.mockImplementation(async (table: string) => {
      switch (table) {
        case "topic_threads":
          return [];
        case "residents":
          return baseResidents();
        case "presets":
          return [];
        case "relations":
          return [{ a_id: A_ID, b_id: B_ID, type: "friend", deleted: false }];
        case "feelings":
          return [];
        case "events":
          return [];
        default:
          return [];
      }
    });

    await runConversationFromApi({ participants: [A_ID, B_ID] });

    const topicInput = mocks.selectTopic.mock.calls[0]?.[0];
    expect(topicInput?.relation?.feelingAtoB?.score).toBe(30);
    expect(topicInput?.relation?.feelingBtoA?.score).toBe(30);
  });

  it("runConversationFromApi は既存 score=0 を補正せず維持する", async () => {
    mocks.listKV.mockImplementation(async (table: string) => {
      switch (table) {
        case "topic_threads":
          return [];
        case "residents":
          return baseResidents();
        case "presets":
          return [];
        case "relations":
          return [{ a_id: A_ID, b_id: B_ID, type: "friend", deleted: false }];
        case "feelings":
          return [
            { id: "f1", from_id: A_ID, to_id: B_ID, label: "none", score: 0, deleted: false },
            { id: "f2", from_id: B_ID, to_id: A_ID, label: "none", score: 0, deleted: false },
          ];
        case "events":
          return [];
        default:
          return [];
      }
    });

    await runConversationFromApi({ participants: [A_ID, B_ID] });

    const topicInput = mocks.selectTopic.mock.calls[0]?.[0];
    expect(topicInput?.relation?.feelingAtoB?.score).toBe(0);
    expect(topicInput?.relation?.feelingBtoA?.score).toBe(0);
  });

  it("runConversationFromApi は feelings の3層印象を currentImpression に復元する", async () => {
    mocks.listKV.mockImplementation(async (table: string) => {
      switch (table) {
        case "topic_threads":
          return [];
        case "residents":
          return baseResidents();
        case "presets":
          return [];
        case "relations":
          return [{ a_id: A_ID, b_id: B_ID, type: "friend", deleted: false }];
        case "feelings":
          return [
            {
              id: "f1",
              from_id: A_ID,
              to_id: B_ID,
              label: "awkward",
              base_label: "maybe_like",
              special_label: "awkward",
              base_before_special: "curious",
              score: 60,
              recent_deltas: [2, 1],
              deleted: false,
            },
            {
              id: "f2",
              from_id: B_ID,
              to_id: A_ID,
              label: "like",
              base_label: "like",
              special_label: null,
              base_before_special: null,
              score: 55,
              recent_deltas: [0, -1],
              deleted: false,
            },
          ];
        case "events":
          return [];
        default:
          return [];
      }
    });

    await runConversationFromApi({ participants: [A_ID, B_ID] });

    const evalInput = mocks.evaluateConversation.mock.calls[0]?.[0] as EvalInput;
    expect(evalInput.currentImpression).toEqual({
      aToB: {
        base: "maybe_like",
        special: "awkward",
        baseBeforeSpecial: "curious",
      },
      bToA: {
        base: "like",
        special: null,
        baseBeforeSpecial: null,
      },
    });
  });

  it("runConversationFromApi は relation_trigger を residentId/targetId 形式で保存する", async () => {
    mocks.listKV.mockImplementation(async (table: string) => {
      switch (table) {
        case "topic_threads":
          return [];
        case "residents":
          return baseResidents();
        case "presets":
          return [];
        case "relations":
          return [{ a_id: A_ID, b_id: B_ID, type: "friend", deleted: false }];
        case "feelings":
          return [
            { id: "f1", from_id: A_ID, to_id: B_ID, label: "maybe_like", score: 60, deleted: false },
            { id: "f2", from_id: B_ID, to_id: A_ID, label: "curious", score: 40, deleted: false },
          ];
        case "events":
          return [];
        default:
          return [];
      }
    });
    mocks.evaluateConversation.mockReturnValueOnce({
      ...baseEvalResult,
      deltas: {
        aToB: {
          favor: 0,
          impression: "maybe_like",
          impressionState: { base: "maybe_like", special: null, baseBeforeSpecial: null },
        },
        bToA: {
          favor: 0,
          impression: "curious",
          impressionState: { base: "curious", special: null, baseBeforeSpecial: null },
        },
      },
    });

    await runConversationFromApi({ participants: [A_ID, B_ID] });

    const relationTriggerWrite = mocks.putKV.mock.calls.find(
      ([table, value]) => table === "events" && value?.kind === "relation_trigger",
    );
    expect(relationTriggerWrite).toBeTruthy();
    expect(relationTriggerWrite?.[1]).toMatchObject({
      kind: "relation_trigger",
      payload: {
        trigger: "confession",
        residentId: A_ID,
        targetId: B_ID,
        participants: [A_ID, B_ID],
        currentRelation: "friend",
        handled: false,
      },
    });
    expect(relationTriggerWrite?.[1]?.payload?.subjectDirection).toBeUndefined();
    expect(relationTriggerWrite?.[1]?.payload?.type).toBeUndefined();
  });
});
