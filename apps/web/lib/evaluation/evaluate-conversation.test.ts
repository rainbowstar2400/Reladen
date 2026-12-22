import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { evaluateConversation } from "@/lib/evaluation/evaluate-conversation";
import {
  CONVERSATION_COHERENCE,
  CONVERSATION_TAGS,
  CONVERSATION_TONE,
} from "@repo/shared/types/conversation-generation";
import { __setWeightsForTests__, getWeightsCached, type WeightsConfig } from "@/lib/evaluation/weights";

const A_ID = "11111111-1111-4111-8111-111111111111";
const B_ID = "22222222-2222-4222-8222-222222222222";

function cloneWeights(weights: WeightsConfig): WeightsConfig {
  return {
    tags: { ...weights.tags },
    qualityHints: { ...weights.qualityHints },
    favorClip: { ...weights.favorClip },
  };
}

function createBaseInput() {
  return {
    threadId: "33333333-3333-4333-8333-333333333333",
    participants: [A_ID, B_ID] as [string, string],
    lines: [] as Array<{ speaker: string; text: string }>,
    meta: {
      tags: [] as string[],
      qualityHints: {} as Record<string, unknown>,
    },
    promiseFlag: false,
  };
}

describe("evaluate-conversation weights integration", () => {
  const initialWeights = cloneWeights(getWeightsCached());

  beforeEach(() => {
    __setWeightsForTests__(cloneWeights(initialWeights));
  });

  it("__setWeightsForTests__ で差し替えた tag 重みが favor に反映される", () => {
    __setWeightsForTests__({
      tags: { "共感": 3.4 },
      qualityHints: {},
      favorClip: { min: -10, max: 10 },
    });

    const input = createBaseInput();
    input.meta.tags = ["共感"];

    const result = evaluateConversation(input);

    expect(result.deltas.aToB.favor).toBe(4);
    expect(result.deltas.bToA.favor).toBe(4);
  });

  it("__setWeightsForTests__ で差し替えた qualityHints 重みが favor に反映される", () => {
    __setWeightsForTests__({
      tags: {},
      qualityHints: { "tone.harsh": -2.8 },
      favorClip: { min: -10, max: 10 },
    });

    const input = createBaseInput();
    input.meta.qualityHints = { tone: "harsh" };

    const result = evaluateConversation(input);

    expect(result.deltas.aToB.favor).toBe(-3);
    expect(result.deltas.bToA.favor).toBe(-3);
  });

  it("favorClip も JSON 重み設定を使用する", () => {
    __setWeightsForTests__({
      tags: { "共感": 9.0 },
      qualityHints: {},
      favorClip: { min: -1, max: 1 },
    });

    const input = createBaseInput();
    input.meta.tags = ["共感"];

    const result = evaluateConversation(input);

    expect(result.deltas.aToB.favor).toBe(1);
    expect(result.deltas.bToA.favor).toBe(1);
  });

  it("生成側の語彙と評価の重み表が一致している（ずれると好感度が動かなくなる）", () => {
    const vocabulary = {
      tags: [...CONVERSATION_TAGS].sort(),
      qualityHints: [
        ...CONVERSATION_COHERENCE.map((v) => `coherence.${v}`),
        ...CONVERSATION_TONE.filter((v) => v !== "neutral").map((v) => `tone.${v}`),
      ].sort(),
    };
    const json = JSON.parse(
      readFileSync(path.resolve(__dirname, "../../../../public/config/conversation-weights.json"), "utf-8"),
    );
    for (const weights of [initialWeights, json]) {
      expect(Object.keys(weights.tags).sort()).toEqual(vocabulary.tags);
      expect(Object.keys(weights.qualityHints).sort()).toEqual(vocabulary.qualityHints);
    }
  });

  it.each([
    { name: "穏やかな雑談だけでは動かない", tags: ["雑談・共通"], tone: "gentle", expected: 0 },
    { name: "雑談に共感があれば上がる", tags: ["雑談・共通", "共感"], tone: "gentle", expected: 1 },
    { name: "同じタグの重複は1回だけ数える", tags: ["共感", "共感", "共感"], tone: "neutral", expected: 1 },
    { name: "否定があれば下がる", tags: ["否定"], tone: "neutral", expected: -1 },
    { name: "きつい言い方の非難があれば下がる", tags: ["非難"], tone: "harsh", expected: -1 },
  ])("$name", ({ tags, tone, expected }) => {
    const input = createBaseInput();
    input.lines = [
      { speaker: A_ID, text: "あ" },
      { speaker: B_ID, text: "い" },
    ];
    input.meta.tags = tags;
    input.meta.qualityHints = { turnBalance: "balanced", coherence: "good", tone };

    const { deltas } = evaluateConversation(input);
    expect(deltas.aToB.favor).toBe(expected);
    expect(deltas.bToA.favor).toBe(expected);
  });
});
