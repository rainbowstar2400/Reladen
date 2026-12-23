import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_FEELING_SCORE } from "@repo/shared/types";

const mocks = vi.hoisted(() => ({
  listKV: vi.fn(),
  putKV: vi.fn(),
  generateConsultReply: vi.fn(),
  MockKvUnauthenticatedError: class MockKvUnauthenticatedError extends Error {},
}));

vi.mock("@/lib/supabase/server", () => ({ sbServer: vi.fn() }));

vi.mock("@/lib/db/kv-server", () => ({
  getKV: vi.fn(async () => null),
  listActiveKV: vi.fn(async () => []),
  listKV: mocks.listKV,
  putKV: mocks.putKV,
  KvUnauthenticatedError: mocks.MockKvUnauthenticatedError,
}));

vi.mock("@/lib/gpt/call-gpt-for-consult", () => ({
  generateConsultReply: mocks.generateConsultReply,
}));

import { POST } from "@/app/api/consults/[id]/answer/route";

const CONSULT_ID = "11111111-1111-4111-8111-111111111111";
const TRIGGER_ID = "22222222-2222-4222-8222-222222222222";
const RESIDENT_ID = "33333333-3333-4333-8333-333333333333";
const TARGET_ID = "44444444-4444-4444-8444-444444444444";

type InMemoryDb = Record<string, any[]>;

function makeRequest(selectedChoiceId: string) {
  return new Request(`http://localhost/api/consults/${CONSULT_ID}/answer`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ selectedChoiceId }),
  });
}

function configureDb(db: InMemoryDb) {
  mocks.listKV.mockImplementation(async (table: string) => db[table] ?? []);
  mocks.putKV.mockImplementation(async (table: string, value: any) => {
    if (!db[table]) db[table] = [];
    const idx = db[table].findIndex((row) => row?.id === value?.id);
    if (idx >= 0) db[table][idx] = value;
    else db[table].push(value);
    return value;
  });
}

function buildDb(params: {
  trigger: "confession" | "breakup";
  relationType: string;
  residentFeelingLabel: string;
  residentFeelingScore: number;
  targetFeelingLabel: string;
  targetFeelingScore: number;
}): InMemoryDb {
  return {
    residents: [
      { id: RESIDENT_ID, name: "住人A", deleted: false, trustToPlayer: 50, traits: { empathy: 3 } },
      { id: TARGET_ID, name: "住人B", deleted: false, trustToPlayer: 50, traits: { empathy: 3 } },
    ],
    presets: [],
    relations: [
      {
        id: "55555555-5555-4555-8555-555555555555",
        a_id: RESIDENT_ID,
        b_id: TARGET_ID,
        type: params.relationType,
        deleted: false,
      },
    ],
    feelings: [
      {
        id: "66666666-6666-4666-8666-666666666666",
        from_id: RESIDENT_ID,
        to_id: TARGET_ID,
        label: params.residentFeelingLabel,
        score: params.residentFeelingScore,
        deleted: false,
      },
      {
        id: "77777777-7777-4777-8777-777777777777",
        from_id: TARGET_ID,
        to_id: RESIDENT_ID,
        label: params.targetFeelingLabel,
        score: params.targetFeelingScore,
        deleted: false,
      },
    ],
    events: [
      {
        id: CONSULT_ID,
        kind: "consult",
        updated_at: "2026-03-20T00:00:00.000Z",
        deleted: false,
        payload: {
          residentId: RESIDENT_ID,
          content: "相談内容",
          participants: [RESIDENT_ID, TARGET_ID],
          triggerEventId: TRIGGER_ID,
          choices: [
            { id: "positive", label: "背中を押す", favorability: "positive" },
            { id: "neutral", label: "様子を見る", favorability: "neutral" },
            { id: "negative", label: "止める", favorability: "negative" },
          ],
        },
      },
      {
        id: TRIGGER_ID,
        kind: "relation_trigger",
        updated_at: "2026-03-20T00:00:00.000Z",
        deleted: false,
        payload: {
          trigger: params.trigger,
          residentId: RESIDENT_ID,
          targetId: TARGET_ID,
          participants: [RESIDENT_ID, TARGET_ID],
          currentRelation: params.relationType,
          handled: true,
        },
      },
    ],
  };
}

describe("POST /api/consults/[id]/answer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.generateConsultReply.mockResolvedValue({
      reply: "ありがとう。少し落ち着いた。",
      favorability: "negative",
    });
  });

  it("confession: positive は成功時に lover + 双方 like へ遷移する", async () => {
    const db = buildDb({
      trigger: "confession",
      relationType: "friend",
      residentFeelingLabel: "maybe_like",
      residentFeelingScore: 60,
      targetFeelingLabel: "maybe_like",
      targetFeelingScore: 85,
    });
    configureDb(db);
    const randomSpy = vi.spyOn(Math, "random").mockReturnValue(0);

    const res = await POST(makeRequest("positive"), { params: { id: CONSULT_ID } } as any);
    randomSpy.mockRestore();
    expect(res.status).toBe(200);

    const relation = db.relations.find((row) => row.id === "55555555-5555-4555-8555-555555555555");
    expect(relation?.type).toBe("lover");
    expect(db.feelings.find((f) => f.from_id === RESIDENT_ID && f.to_id === TARGET_ID)?.label).toBe("like");
    expect(db.feelings.find((f) => f.from_id === TARGET_ID && f.to_id === RESIDENT_ID)?.label).toBe("like");
    expect(db.events.some((e) => e.kind === "system" && e.payload?.subType === "confession_success")).toBe(true);
  });

  it("confession: neutral は失敗時に関係据え置き + 双方 awkward", async () => {
    const db = buildDb({
      trigger: "confession",
      relationType: "friend",
      residentFeelingLabel: "maybe_like",
      residentFeelingScore: 60,
      targetFeelingLabel: "none",
      targetFeelingScore: 0,
    });
    configureDb(db);
    const randomSpy = vi.spyOn(Math, "random").mockReturnValue(0.99);

    const res = await POST(makeRequest("neutral"), { params: { id: CONSULT_ID } } as any);
    randomSpy.mockRestore();
    expect(res.status).toBe(200);

    const relation = db.relations.find((row) => row.id === "55555555-5555-4555-8555-555555555555");
    expect(relation?.type).toBe("friend");
    expect(db.feelings.find((f) => f.from_id === RESIDENT_ID && f.to_id === TARGET_ID)?.label).toBe("awkward");
    expect(db.feelings.find((f) => f.from_id === TARGET_ID && f.to_id === RESIDENT_ID)?.label).toBe("awkward");
    expect(db.events.some((e) => e.kind === "system" && e.payload?.subType === "confession_success")).toBe(false);
  });

  it("confession: negative は現行維持（印象リセット + クールダウン）", async () => {
    const db = buildDb({
      trigger: "confession",
      relationType: "friend",
      residentFeelingLabel: "maybe_like",
      residentFeelingScore: 60,
      targetFeelingLabel: "none",
      targetFeelingScore: 10,
    });
    configureDb(db);

    const res = await POST(makeRequest("negative"), { params: { id: CONSULT_ID } } as any);
    expect(res.status).toBe(200);

    const relation = db.relations.find((row) => row.id === "55555555-5555-4555-8555-555555555555");
    const feeling = db.feelings.find((f) => f.from_id === RESIDENT_ID && f.to_id === TARGET_ID);
    expect(relation?.type).toBe("friend");
    expect(feeling?.label).toBe("curious");
    expect(feeling?.base_label).toBe("curious");
    expect(feeling?.special_label).toBe(null);
    expect(feeling?.base_before_special).toBe(null);
    expect(db.events.some((e) => e.kind === "consult_cooldown" && e.payload?.trigger === "confession")).toBe(true);
  });

  it("breakup: positive は friend へ降格し降格印象ロジックを適用する", async () => {
    const db = buildDb({
      trigger: "breakup",
      relationType: "lover",
      residentFeelingLabel: "love",
      residentFeelingScore: 60,
      targetFeelingLabel: "like",
      targetFeelingScore: 20,
    });
    configureDb(db);

    const res = await POST(makeRequest("positive"), { params: { id: CONSULT_ID } } as any);
    expect(res.status).toBe(200);

    const relation = db.relations.find((row) => row.id === "55555555-5555-4555-8555-555555555555");
    expect(relation?.type).toBe("friend");
    expect(db.feelings.find((f) => f.from_id === RESIDENT_ID && f.to_id === TARGET_ID)?.label).toBe("maybe_like");
    expect(db.feelings.find((f) => f.from_id === TARGET_ID && f.to_id === RESIDENT_ID)?.label).toBe("maybe_dislike");
    expect(db.events.some((e) => e.kind === "system" && e.payload?.subType === "breakup_success")).toBe(true);
  });

  it("breakup: neutral も friend へ降格する", async () => {
    const db = buildDb({
      trigger: "breakup",
      relationType: "lover",
      residentFeelingLabel: "love",
      residentFeelingScore: 58,
      targetFeelingLabel: "like",
      targetFeelingScore: 42,
    });
    configureDb(db);

    const res = await POST(makeRequest("neutral"), { params: { id: CONSULT_ID } } as any);
    expect(res.status).toBe(200);

    const relation = db.relations.find((row) => row.id === "55555555-5555-4555-8555-555555555555");
    expect(relation?.type).toBe("friend");
    expect(db.events.some((e) => e.kind === "system" && e.payload?.subType === "breakup_success")).toBe(true);
  });

  it("breakup: negative は現行維持（印象リセット + クールダウン）", async () => {
    const db = buildDb({
      trigger: "breakup",
      relationType: "lover",
      residentFeelingLabel: "dislike",
      residentFeelingScore: 10,
      targetFeelingLabel: "maybe_like",
      targetFeelingScore: 40,
    });
    configureDb(db);

    const res = await POST(makeRequest("negative"), { params: { id: CONSULT_ID } } as any);
    expect(res.status).toBe(200);

    const relation = db.relations.find((row) => row.id === "55555555-5555-4555-8555-555555555555");
    const feeling = db.feelings.find((f) => f.from_id === RESIDENT_ID && f.to_id === TARGET_ID);
    expect(relation?.type).toBe("lover");
    expect(feeling?.label).toBe("none");
    expect(feeling?.base_label).toBe("none");
    expect(feeling?.special_label).toBe(null);
    expect(feeling?.base_before_special).toBe(null);
    expect(db.events.some((e) => e.kind === "consult_cooldown" && e.payload?.trigger === "breakup")).toBe(true);
  });

  it("breakup: feeling欠損時は score=30 基準で印象遷移し、新規rowも score=30 で保存する", async () => {
    const db = buildDb({
      trigger: "breakup",
      relationType: "lover",
      residentFeelingLabel: "love",
      residentFeelingScore: 80,
      targetFeelingLabel: "like",
      targetFeelingScore: 40,
    });
    db.feelings = db.feelings.filter((f) => !(f.from_id === RESIDENT_ID && f.to_id === TARGET_ID));
    configureDb(db);

    const res = await POST(makeRequest("positive"), { params: { id: CONSULT_ID } } as any);
    expect(res.status).toBe(200);

    const recreatedFeeling = db.feelings.find((f) => f.from_id === RESIDENT_ID && f.to_id === TARGET_ID);
    expect(recreatedFeeling?.label).toBe("none");
    expect(recreatedFeeling?.score).toBe(DEFAULT_FEELING_SCORE);
  });

  it("breakup: score が NaN の既存 feeling は 30 に正規化して保存する", async () => {
    const db = buildDb({
      trigger: "breakup",
      relationType: "lover",
      residentFeelingLabel: "love",
      residentFeelingScore: Number.NaN,
      targetFeelingLabel: "like",
      targetFeelingScore: 42,
    });
    configureDb(db);

    const res = await POST(makeRequest("positive"), { params: { id: CONSULT_ID } } as any);
    expect(res.status).toBe(200);

    const normalizedFeeling = db.feelings.find((f) => f.from_id === RESIDENT_ID && f.to_id === TARGET_ID);
    expect(normalizedFeeling?.label).toBe("none");
    expect(normalizedFeeling?.score).toBe(DEFAULT_FEELING_SCORE);
  });

  it("relation fallback 作成時は a_id/b_id を辞書順で正規化する", async () => {
    const residentId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    const targetId = "11111111-1111-4111-8111-111111111111";
    const db: InMemoryDb = {
      residents: [
        { id: residentId, name: "住人X", deleted: false, trustToPlayer: 50, traits: { empathy: 3 } },
        { id: targetId, name: "住人Y", deleted: false, trustToPlayer: 50, traits: { empathy: 3 } },
      ],
      presets: [],
      relations: [],
      feelings: [
        {
          id: "88888888-8888-4888-8888-888888888888",
          from_id: residentId,
          to_id: targetId,
          label: "love",
          score: 60,
          deleted: false,
        },
        {
          id: "99999999-9999-4999-8999-999999999999",
          from_id: targetId,
          to_id: residentId,
          label: "like",
          score: 40,
          deleted: false,
        },
      ],
      events: [
        {
          id: CONSULT_ID,
          kind: "consult",
          updated_at: "2026-03-20T00:00:00.000Z",
          deleted: false,
          payload: {
            residentId,
            content: "相談内容",
            participants: [residentId, targetId],
            triggerEventId: TRIGGER_ID,
            choices: [
              { id: "positive", label: "背中を押す", favorability: "positive" },
              { id: "neutral", label: "様子を見る", favorability: "neutral" },
              { id: "negative", label: "止める", favorability: "negative" },
            ],
          },
        },
        {
          id: TRIGGER_ID,
          kind: "relation_trigger",
          updated_at: "2026-03-20T00:00:00.000Z",
          deleted: false,
          payload: {
            trigger: "breakup",
            residentId,
            targetId,
            participants: [residentId, targetId],
            currentRelation: "lover",
            handled: true,
          },
        },
      ],
    };
    configureDb(db);

    const res = await POST(makeRequest("positive"), { params: { id: CONSULT_ID } } as any);
    expect(res.status).toBe(200);

    const createdRelation = db.relations.find((r) => r.type === "friend" && !r.deleted);
    expect(createdRelation).toBeDefined();
    expect(createdRelation?.a_id).toBe(targetId);
    expect(createdRelation?.b_id).toBe(residentId);
  });

  it("residents には DB に存在する snake_case の列だけを書き込む", async () => {
    const db = buildDb({
      trigger: "confession", relationType: "friend",
      residentFeelingLabel: "none", residentFeelingScore: 30,
      targetFeelingLabel: "none", targetFeelingScore: 30,
    });
    db.residents = [
      { id: RESIDENT_ID, name: "住人A", deleted: false, trust_to_player: 55, traits: { empathy: 3 } },
      { id: TARGET_ID, name: "住人B", deleted: false, trust_to_player: 50, traits: {} },
    ];
    configureDb(db);

    const res = await POST(makeRequest("positive"), { params: { id: CONSULT_ID } } as any);
    expect(res.status).toBe(200);
    const written = mocks.putKV.mock.calls.find(([table]) => table === "residents")?.[1];
    expect(written).not.toHaveProperty("trustToPlayer");
    expect(written.trust_to_player).toBeGreaterThan(55);
  });

  it("端末側の回答記録が先に同期されていても返答を生成し、返答済みなら 409 を返す", async () => {
    const db = buildDb({
      trigger: "confession", relationType: "friend",
      residentFeelingLabel: "none", residentFeelingScore: 30,
      targetFeelingLabel: "none", targetFeelingScore: 30,
    });
    const consult = db.events.find((e) => e.id === CONSULT_ID);
    consult.payload.selectedChoiceId = "neutral";
    configureDb(db);

    const params = { params: { id: CONSULT_ID } } as any;
    expect((await POST(makeRequest("positive"), params)).status).toBe(409);
    expect((await POST(makeRequest("neutral"), params)).status).toBe(200);
    expect((await POST(makeRequest("neutral"), params)).status).toBe(409);
  });

  it("呼び方の相談: 書いた呼び方を覚え、信頼度は変えない", async () => {
    mocks.generateConsultReply.mockResolvedValue({ reply: "てっちゃん、ね。", favorability: "positive" });
    const db: InMemoryDb = {
      residents: [{ id: RESIDENT_ID, name: "住人A", deleted: false, trust_to_player: 80, traits: {}, profile_notes: { about: "x" } }],
      events: [{
        id: CONSULT_ID, kind: "consult", deleted: false,
        payload: {
          category: "player_call", residentId: RESIDENT_ID, content: "なんて呼べばいい？", suggestedCall: "テストさん",
          choices: [{ id: "suggested", label: "a" }, { id: "keep", label: "b" }, { id: "custom", label: "c", input: true }],
        },
      }],
    };
    configureDb(db);
    const post = (body: object) => POST(
      new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) }), { params: { id: CONSULT_ID } },
    );

    expect((await post({ selectedChoiceId: "custom" })).status).toBe(400);
    const res = await post({ selectedChoiceId: "custom", text: "てっちゃん" });
    expect(await res.json()).toMatchObject({ reply: "てっちゃん、ね。", trustDelta: 0 });
    expect(db.residents[0]).toMatchObject({ trust_to_player: 80, profile_notes: { about: "x", playerCall: "てっちゃん" } });
    expect(db.events[0].payload).toMatchObject({ selectedChoiceId: "custom", reply: "てっちゃん、ね。" });
    expect(db.events[0].payload.choices[2].label).toBe("「てっちゃん」って呼んでほしい");
  });
});
