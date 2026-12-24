import { afterEach, describe, expect, it, vi } from "vitest";

import { generateSnippet, MODIFIERS, PLACES } from "@repo/shared/logic/snippet-generator";

/** 場所・修飾語・状況の順に引かれる乱数を総当たりして、できる文をすべて集める */
function allTexts(): Set<string> {
  const texts = new Set<string>();
  const situationSteps = 32;
  for (let p = 0; p < PLACES.length; p++) {
    for (let m = 0; m < MODIFIERS.length; m++) {
      for (let s = 0; s < situationSteps; s++) {
        vi.spyOn(Math, "random")
          .mockReturnValueOnce((p + 0.5) / PLACES.length)
          .mockReturnValueOnce((m + 0.5) / MODIFIERS.length)
          .mockReturnValueOnce((s + 0.5) / situationSteps);
        const snippet = generateSnippet({ participantA: "a", participantB: "b", relationType: "friend", force: true });
        if (snippet) texts.add(snippet.text);
      }
    }
  }
  return texts;
}

describe("snippet-generator", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("場所に合わない出来事を作らない", () => {
    const texts = [...allTexts()];
    for (const place of PLACES) {
      expect(texts.some((t) => t.includes(`${place}で`))).toBe(true);
    }
    expect(texts.filter((t) => /undefined|バス停で.*電車|踊り場で.*(レジ|入店|メニュー|電車|信号|ベンチ|雨宿り)|ベンチで同じベンチ/.test(t))).toEqual([]);
    expect(texts.some((t) => t.includes("バス停で同じバスを待っていた"))).toBe(true);
    expect(texts.some((t) => t.includes("駅前で同じ電車を待っていた"))).toBe(true);
  });
});
