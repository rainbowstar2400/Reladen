import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
}));

vi.mock("@/env", () => ({
  env: {
    OPENAI_API_KEY: "test-key",
  },
}));

vi.mock("openai", () => ({
  default: class OpenAI {
    responses = {
      create: mocks.create,
    };
  },
}));

import { callGptForSituation } from "@/lib/gpt/call-gpt-for-situation";

const baseInput = {
  characterA: { name: "A", occupation: "学生", interests: ["読書"] },
  characterB: { name: "B", occupation: "会社員", interests: ["映画"] },
  relationType: "friend",
  timeOfDay: "昼",
  date: "3月20日",
  recentSituations: [] as string[],
};

describe("callGptForSituation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("目安の文字数から多少外れても、生成した描写を採用する", async () => {
    for (const situation of ["雨上がりの商店街で、傘をたたむ相手と目が合った。店先には焼きたてのパンが並んでいる。", "夜の駅前で偶然会った"]) {
      mocks.create.mockResolvedValueOnce({ output_text: `「${situation}」\n` });
      expect(await callGptForSituation(baseInput)).toBe(situation);
    }
  });

  it("職業と興味を渡す", async () => {
    mocks.create.mockResolvedValueOnce({ output_text: "公園のベンチで隣に座った" });
    await callGptForSituation({
      ...baseInput,
      characterA: { name: "ソウタ", occupation: "パン職人", interests: ["パン作り"] },
    });
    const userText = mocks.create.mock.calls[0][0].input[1].content[0].text;
    expect(userText).toContain("ソウタ / 職業: パン職人 / 興味: パン作り");
  });

  it.each(["", "短い", "あ".repeat(200)])("使えない出力では固定パターンに切り替える", async (output) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.create.mockResolvedValueOnce({ output_text: output });
    const text = await callGptForSituation(baseInput);
    expect(text).not.toBe(output);
    expect(text.length).toBeGreaterThan(8);
  });

  it("固定パターンは時間帯に合うものから、直近と重ならないように選ぶ", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.create.mockRejectedValue(new Error("unavailable"));
    const used: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      used.push(await callGptForSituation({ ...baseInput, timeOfDay: "夜", recentSituations: [...used] }));
    }
    expect(new Set(used).size).toBe(3);
    expect(used.every((text) => text.includes("夜"))).toBe(true);
  });
});
