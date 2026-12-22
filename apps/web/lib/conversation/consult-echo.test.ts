import { describe, expect, it } from "vitest";
import { pickConsultEcho } from "@repo/shared/logic/consult-echo";
import { determineInitiator, initiatorProbability } from "@repo/shared/logic/conversation-structure";

const MIO = "11111111-1111-4111-8111-111111111111";
const SOUTA = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const NOW = Date.parse("2026-12-22T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;

function consult(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    kind: "consult",
    deleted: false,
    payload: {
      residentId: SOUTA,
      content: "また失敗しそうで迷っています。",
      choices: [{ id: "c1", label: "小さなことから" }, { id: "c2", label: "休む" }],
      selectedChoiceId: "c1",
      answeredAt: new Date(NOW - HOUR).toISOString(),
      reply: "やってみます。",
      ...overrides,
    },
  };
}
const pick = (events: Parameters<typeof pickConsultEcho>[0]["events"], random = () => 0) =>
  pickConsultEcho({ events, participants: [MIO, SOUTA], nowMs: NOW, random });

describe("pickConsultEcho", () => {
  it("回答済みの相談から、選んだ答えと返事を取り出す", () => {
    expect(pick([consult("a")])).toEqual({
      consultId: "a", residentId: SOUTA, content: "また失敗しそうで迷っています。",
      advice: "小さなことから", reply: "やってみます。",
    });
  });

  it("返事の生成に失敗した相談も対象にする", () => {
    expect(pick([consult("a", { reply: undefined })])?.reply).toBeNull();
  });

  it.each([
    ["未回答", { selectedChoiceId: undefined, answeredAt: undefined }],
    ["告白・別れの相談", { triggerEventId: "t" }],
    ["会話にいない住人の相談", { residentId: OTHER }],
    ["7日より前に答えた相談", { answeredAt: new Date(NOW - 8 * 24 * HOUR).toISOString() }],
  ])("%sは対象にしない", (_name, overrides) => {
    expect(pick([consult("a", overrides)])).toBeNull();
  });

  it("一度会話に出した相談は繰り返さず、次の相談に移る", () => {
    const older = consult("older", { answeredAt: new Date(NOW - 5 * HOUR).toISOString() });
    const newer = consult("newer");
    expect(pick([older, newer])?.consultId).toBe("newer");
    const echoed = { id: "x", kind: "conversation", payload: { consultEchoId: "newer" } };
    expect(pick([older, newer, echoed])?.consultId).toBe("older");
  });

  it("対象があっても、毎回は触れない", () => {
    expect(pick([consult("a")], () => 0.59)).not.toBeNull();
    expect(pick([consult("a")], () => 0.6)).toBeNull();
  });
});

describe("話しかける側の抽選", () => {
  const mio = { sociability: 4, activity: 4, expressiveness: 5, stubbornness: 2 };
  const souta = { sociability: 2, activity: 3, expressiveness: 2, stubbornness: 4 };

  it("活発な側に偏るが、控えめな側にも機会がある", () => {
    const probability = initiatorProbability(mio, souta);
    expect(probability).toBeGreaterThan(0.6);
    expect(probability).toBeLessThanOrEqual(0.75);
    expect(initiatorProbability(souta, mio)).toBeCloseTo(1 - probability);
  });

  it("性格の差が最大でも25%は残し、同じ性格なら半々にする", () => {
    const max = { sociability: 5, activity: 5, expressiveness: 5, stubbornness: 5 };
    const min = { sociability: 1, activity: 1, expressiveness: 1, stubbornness: 1 };
    expect(initiatorProbability(min, max)).toBe(0.25);
    expect(initiatorProbability(mio, mio)).toBe(0.5);
  });

  it("抽選の結果に従う。片方だけの興味が話題なら、その本人が話しかける", () => {
    const a = { id: MIO, name: "ミオ", traits: mio, interests: ["猫"] };
    const b = { id: SOUTA, name: "ソウタ", traits: souta, interests: ["パン作り"] };
    const small = { source: "small_talk" as const, label: "雑談" };
    expect(determineInitiator(a, b, small, () => 0).initiator.name).toBe("ミオ");
    expect(determineInitiator(a, b, small, () => 0.99).initiator.name).toBe("ソウタ");
    expect(determineInitiator(a, b, { source: "personal_interest", label: "パン作り" }, () => 0).initiator.name).toBe("ソウタ");
  });
});
