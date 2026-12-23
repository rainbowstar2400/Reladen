import { describe, expect, it, vi } from "vitest";

vi.mock("@/env", () => ({ env: { OPENAI_API_KEY: "test" } }));

import { cleanLineText } from "@/lib/gpt/call-gpt-for-conversation";

describe("cleanLineText", () => {
  it.each([
    ["詳しいんだ……？星とか、前から好き？」},{", "詳しいんだ……？星とか、前から好き？"],
    ['そうだね。"},{"speaker":"x","text":"うん', "そうだね。"],
    ["「星、見えるね」", "星、見えるね"],
    ["行こうか」", "行こうか"],
    ["}", ""],
  ])("紛れ込んだ記号を取り除く: %s", (input, expected) => {
    expect(cleanLineText(input)).toBe(expected);
  });

  it.each(["「ひこう」って名前、いいね", "あの曲、「夜空」だっけ？", "寒いね。", "店名は「星の」"])(
    "ふつうのセリフは変えない: %s",
    (text) => expect(cleanLineText(text)).toBe(text),
  );
});
