import { describe, expect, it } from "vitest";
import { buildPlayerCallPrompt, buildReplyPrompt, buildThemePrompt } from "@repo/shared/gpt/prompts/consult-prompt";
import { pickConsultEcho } from "@repo/shared/logic/consult-echo";
import { PLAYER_CALL_CATEGORY, resolvePlayerCall, shouldAskPlayerCall } from "@repo/shared/logic/player-call";

const nowMs = Date.parse("2026-12-24T00:00:00Z");
const base = { trust: 75, playerName: "テスト", consults: [] as { payload: Record<string, unknown> }[], nowMs };
const consult = (payload: Record<string, unknown>) => ({ payload: { category: PLAYER_CALL_CATEGORY, ...payload } });

describe("shouldAskPlayerCall", () => {
  it("信頼度が届き、まだ決まっていないときだけ聞きに来る", () => {
    expect(shouldAskPlayerCall(base)).toBe(true);
    expect(shouldAskPlayerCall({ ...base, trust: 74 })).toBe(false);
    expect(shouldAskPlayerCall({ ...base, playerCall: "テストさん" })).toBe(false);
    expect(shouldAskPlayerCall({ ...base, playerName: null })).toBe(false);
  });

  it("答えをもらったあと（今のままでも）と、答えを待っている間は聞かない。流れたら、また聞きに来る", () => {
    const ask = (payload: Record<string, unknown>) => shouldAskPlayerCall({ ...base, consults: [consult(payload)] });
    expect(ask({ reply: "そっか", expiresAt: "2026-12-01T00:00:00Z" })).toBe(false);
    expect(ask({ expiresAt: "2026-12-24T05:00:00Z" })).toBe(false);
    expect(ask({ expiresAt: "2026-12-23T05:00:00Z" })).toBe(true);
  });
});

describe("resolvePlayerCall", () => {
  it("案・今のまま・自分で書いた呼び方を区別する", () => {
    expect(resolvePlayerCall("suggested", "テストさん", undefined)).toBe("テストさん");
    expect(resolvePlayerCall("keep", "テストさん", undefined)).toBeNull();
    expect(resolvePlayerCall("custom", "テストさん", " てっちゃん ")).toBe("てっちゃん");
  });

  it("空や長すぎる呼び方、知らない選択肢は受け付けない", () => {
    expect(resolvePlayerCall("custom", "x", " ")).toBeUndefined();
    expect(resolvePlayerCall("custom", "x", "あ".repeat(21))).toBeUndefined();
    expect(resolvePlayerCall("c1", "x", "y")).toBeUndefined();
  });
});

describe("呼び方の使われ方", () => {
  const character = { name: "A", traits: {} };
  const theme = (notes: object) =>
    buildThemePrompt({ character: { ...character, notes }, trustBandTone: "", material: { label: "x" }, now: "" }).system;

  it("決まる前は「管理人さん」、決まったあとはその呼び方を使わせる", () => {
    expect(theme({})).toContain("呼ぶなら「管理人さん」");
    expect(theme({ playerCall: "てっちゃん" })).toContain("この人は「てっちゃん」と呼んでいる");
    expect(theme({ playerCall: "てっちゃん" })).not.toContain("名前では呼ばない");
  });

  it("案は、ほかの人の呼び方に合わせ、さん付けに寄せない", () => {
    const { system, user } = buildPlayerCallPrompt({
      character: { ...character, calls: [{ name: "響", call: "響" }] }, trustBandTone: "", playerName: "テスト",
    });
    expect(user).toContain("響のことは「響」");
    expect(system).toContain("ほかの人を呼び捨てにしている人は、管理人も呼び捨てやあだ名にする");
  });

  it("決まった直後の返事では、新しい呼び方で呼んでみる", () => {
    const reply = (decidedCall: string | null) => buildReplyPrompt({
      character, trustBandTone: "", consultContent: "x", selectedChoiceLabel: "y", decidedCall,
    }).system;
    expect(reply("てっちゃん")).toContain("実際にそう呼んでみる");
    expect(reply(null)).toContain("今の「管理人さん」のまま");
  });

  it("住人同士の会話には持ち出さない", () => {
    const event = (category: string) => ({
      id: "e", kind: "consult",
      payload: {
        category, residentId: "a", content: "x", answeredAt: new Date(nowMs).toISOString(),
        choices: [{ id: "keep", label: "y" }], selectedChoiceId: "keep",
      },
    });
    const pick = (category: string) => pickConsultEcho({ events: [event(category)], participants: ["a", "b"], nowMs, random: () => 0 });
    expect(pick("topic")).not.toBeNull();
    expect(pick(PLAYER_CALL_CATEGORY)).toBeNull();
  });
});
