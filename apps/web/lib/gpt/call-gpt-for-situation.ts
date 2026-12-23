// apps/web/lib/gpt/call-gpt-for-situation.ts
// シチュエーション（出会いの状況描写）をGPTで動的生成する

import OpenAI from "openai";
import { env } from "@/env";
import { AUX_CLIENT_OPTIONS } from "@/lib/gpt/client-options";
import { AUX_MODEL_PARAMS } from "@/lib/gpt/aux-model";

const client = new OpenAI({ apiKey: env.OPENAI_API_KEY, ...AUX_CLIENT_OPTIONS });

export type SituationInput = {
  characterA: { name: string; occupation?: string | null; interests: string[] };
  characterB: { name: string; occupation?: string | null; interests: string[] };
  relationType: string;
  timeOfDay: string;
  date: string;
  /** 直近の状況描写（重複回避用） */
  recentSituations: string[];
};

/** 生成に失敗したときの固定パターン。職業や年齢を選ばない場所で、時間帯に合うものだけを使う */
const FALLBACK_SITUATIONS: Record<string, readonly string[]> = {
  朝: [
    "朝の通りで、向こうから歩いてくる相手に気づいた",
    "朝の光が差す並木道で、ふと足を止めて目が合った",
    "開いたばかりの店の前で、ちょうど行き合った",
  ],
  昼: [
    "昼下がりの商店街で、同じ店先をのぞいて目が合った",
    "公園のベンチで休んでいると、相手が通りかかった",
    "本屋の棚の前で、隣にいるのが相手だと気づいた",
  ],
  夕方: [
    "夕暮れの帰り道、角を曲がった先でばったり会った",
    "夕方の駅前の信号待ちで、隣に立って気づいた",
    "日の傾いた川沿いの道で、同じ景色を眺めていた",
  ],
  夜: [
    "夜のコンビニの前で、買い物帰りの相手と出くわした",
    "静かな夜道の街灯の下で、互いに気づいた",
    "夜の自動販売機の前で、同時に足を止めた",
  ],
};

/** 目安は20〜30文字。多少の過不足は会話に支障がないため、極端なものだけを除く */
const MIN_SITUATION_LENGTH = 8;
const MAX_SITUATION_LENGTH = 80;

function pickRandom<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function charLength(value: string): number {
  return Array.from(value).length;
}

/** 前後のかぎかっこや改行を取り除く */
function normalizeSituation(value: string): string {
  return value.replace(/\s*\n+\s*/g, "").trim().replace(/^「([^「」]*)」$/, "$1");
}

/**
 * 20〜30文字を目安に状況描写を生成する。
 * 失敗時はフォールバックの固定パターンを返す。
 */
export async function callGptForSituation(input: SituationInput): Promise<string> {
  const system = `あなたは生活シミュレーションゲームの状況描写を生成するAIです。
2人のキャラクターが偶然出会う状況を、20〜30文字の短い描写で1つだけ返してください。
場所は時間帯に合い、2人の職業や関係から見て自然なものにしてください。同じ職場や学校に通っているとは限りません。
説明や補足は不要。描写テキストのみを返してください。`;

  const recentPart = input.recentSituations.length > 0
    ? `\n以下の状況は直近で使ったため避けてください:\n${input.recentSituations.map(s => `- ${s}`).join("\n")}`
    : "";

  const describe = (c: SituationInput["characterA"]) => [
    c.name,
    c.occupation ? `職業: ${c.occupation}` : null,
    c.interests.length > 0 ? `興味: ${c.interests.join("、")}` : null,
  ].filter(Boolean).join(" / ");

  const user = `キャラA: ${describe(input.characterA)}
キャラB: ${describe(input.characterB)}
関係: ${input.relationType}
時間帯: ${input.timeOfDay}
日付: ${input.date}${recentPart}

20〜30文字の状況描写を1つだけ生成してください。`;

  const pickFallbackSituation = () => {
    const patterns = FALLBACK_SITUATIONS[input.timeOfDay] ?? FALLBACK_SITUATIONS["昼"];
    const candidates = patterns.filter((s) => !input.recentSituations.includes(s));
    return pickRandom(candidates.length > 0 ? candidates : patterns);
  };

  try {
    const res = await client.responses.create({
      ...AUX_MODEL_PARAMS,
      max_output_tokens: 200,
      input: [
        { role: "system", content: [{ type: "input_text", text: system }] },
        { role: "user", content: [{ type: "input_text", text: user }] },
      ],
    });

    const text = "output_text" in res && typeof res.output_text === "string"
      ? normalizeSituation(res.output_text)
      : "";
    const length = charLength(text);
    if (length >= MIN_SITUATION_LENGTH && length <= MAX_SITUATION_LENGTH) {
      return text;
    }

    console.warn("[callGptForSituation] Unusable output, using fallback.", { length });
    return pickFallbackSituation();
  } catch (error) {
    console.warn("[callGptForSituation] GPT call failed, using fallback.", error);
    return pickFallbackSituation();
  }
}
