// apps/web/lib/gpt/call-gpt-for-peek.ts
// 覗く機能の GPT 呼び出し

import OpenAI from "openai";
import { env } from "@/env";
import { AUX_CLIENT_OPTIONS } from "@/lib/gpt/client-options";
import { AUX_MODEL_PARAMS } from "@/lib/gpt/aux-model";
import { buildPeekPrompt, type PeekPromptInput } from "@repo/shared/gpt/prompts/peek-prompt";
import { peekOutputSchema, peekOutputJsonSchema, type PeekOutput } from "@repo/shared/gpt/schemas/peek-output";

const client = new OpenAI({ apiKey: env.OPENAI_API_KEY, ...AUX_CLIENT_OPTIONS });

const FALLBACK_PEEKS: PeekOutput[] = [
  { situation: "リビングのソファに座って、ぼんやり窓の外を眺めている。", monologue: "…今日は静かだな。" },
  { situation: "キッチンでコーヒーを淹れている。湯気がゆらゆら立ち上る。", monologue: "…もう一杯いこうかな。" },
  { situation: "机に向かって何かをノートに書き込んでいる。", monologue: "…あとでやろう。" },
  { situation: "本棚の前に立って、背表紙を指でなぞっている。", monologue: "…これ、途中だったっけ。" },
  { situation: "ベランダに出て、空を見上げている。", monologue: "…明日の天気、どうだろう。" },
];

const FALLBACK_SLEEPING_PEEKS: PeekOutput[] = [
  { situation: "明かりの消えた部屋で、毛布にくるまって寝ている。", monologue: "……すぅ。" },
  { situation: "布団から片腕だけ出して、壁のほうを向いて寝ている。", monologue: "……んん。" },
];

function pickRandom<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export async function callGptForPeek(input: PeekPromptInput): Promise<PeekOutput> {
  const { system, user } = buildPeekPrompt(input);
  const fallbacks = input.asleep ? FALLBACK_SLEEPING_PEEKS : FALLBACK_PEEKS;

  try {
    const res = await client.responses.create({
      ...AUX_MODEL_PARAMS,
      max_output_tokens: 200,
      input: [
        { role: "system", content: [{ type: "input_text", text: system }] },
        { role: "user", content: [{ type: "input_text", text: user }] },
      ],
      text: {
        format: {
          type: "json_schema",
          ...peekOutputJsonSchema,
        },
      },
    });

    const raw = "output_text" in res && typeof res.output_text === "string"
      ? res.output_text.trim()
      : null;

    if (!raw) return pickRandom(fallbacks);

    const parsed = peekOutputSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return pickRandom(fallbacks);

    return parsed.data;
  } catch (error) {
    console.warn("[callGptForPeek] GPT call failed, using fallback.", error);
    return pickRandom(fallbacks);
  }
}
