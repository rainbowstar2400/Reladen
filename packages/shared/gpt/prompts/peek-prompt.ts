// packages/shared/gpt/prompts/peek-prompt.ts
// 覗く機能のプロンプトビルダー

import { formatSpeakingCharacter, type SpeakingCharacter } from "@repo/shared/gpt/prompts/speaking-character";

export type PeekPromptInput = {
  character: SpeakingCharacter;
  /** 話に出てきそうなもの */
  interests: string[];
  /** 今の日付と時間帯（例: 12月24日（冬）の夜） */
  now: string;
  weather?: string;
  asleep: boolean;
  /** 最近の会話（最大3件） */
  recentConversations: { partnerName: string; topics: string[] }[];
};

export function buildPeekPrompt(input: PeekPromptInput): {
  system: string;
  user: string;
} {
  const { character: c, interests, now, weather, asleep, recentConversations } = input;

  const system = `生活シミュレーションゲームで、住人の「今の様子」をちらっと覗いたときに出る、短い文を書いてください。

## 出力形式（JSON）
{
  "situation": "今の様子（15〜35文字）",
  "monologue": "独り言（5〜30文字）"
}

## situation
- 今していることを、見たままに1文で書く。「〜している。」で終える（例: 「ソファで足を組んで、雑誌をめくっている。」この例の内容は使わない）
- 普段の言葉で、そっけないくらいでよい。小説のような情景描写、比喩、雨音や光などの雰囲気づくりはしない
- 名前・日付・時刻は書かない。気持ちや性格も書かない
- 日常の一コマにする。最近の出来事や、話に出てきそうなものは、無理に入れない
${asleep ? "- この住人は今、寝ている。寝相や布団のようすを書く。起きて何かをしている様子にしない\n" : ""}
## monologue
${asleep
    ? "- 寝言か寝息にする。はっきりした文にしない"
    : `- この人が、誰もいないところでぽつりと言いそうなひとこと。口調と一人称を守る
- 自分の気持ちや性格を説明しない。見られていることは知らない`}
- 口調の見本の文を、そのまま使わない

JSON以外の出力は一切不要`;

  const topics = interests.map((word) => (c.notes?.topics?.[word] ? `${word}（${c.notes.topics[word]}）` : word));
  const recent = recentConversations.map((r) => `- ${r.partnerName}と: ${r.topics.slice(0, 3).join("、")}`);
  const user = [
    formatSpeakingCharacter(c),
    topics.length > 0 ? `話に出てきそうなもの（好きなものとは限らない）: ${topics.join("、")}` : null,
    `今: ${now}`,
    `天気: ${weather ?? "不明"}`,
    recent.length > 0 ? `最近話したこと（参考程度）:\n${recent.join("\n")}` : null,
  ].filter(Boolean).join("\n");

  return { system, user };
}
