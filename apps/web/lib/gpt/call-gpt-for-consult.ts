// apps/web/lib/gpt/call-gpt-for-consult.ts
// 相談システムの GPT 呼び出し（テーマ生成 + 返答生成）

import OpenAI from "openai";
import { env } from "@/env";
import { AUX_CLIENT_OPTIONS } from "@/lib/gpt/client-options";
import { AUX_MODEL_PARAMS } from "@/lib/gpt/aux-model";
import { arrangeConsultChoices } from "@repo/shared/logic/consult";
import { fallbackPlayerCall } from "@repo/shared/logic/player-call";
import { PLAYER_CALL_MAX_LENGTH } from "@repo/shared/types/profile-notes";
import {
  buildThemePrompt,
  buildPlayerCallPrompt,
  buildReplyPrompt,
  type ThemePromptInput,
  type ReplyPromptInput,
} from "@repo/shared/gpt/prompts/consult-prompt";
import {
  consultThemeOutputSchema,
  consultThemeJsonSchema,
  consultReplyOutputSchema,
  consultReplyJsonSchema,
  playerCallOutputSchema,
  playerCallJsonSchema,
  type PlayerCallOutput,
  type ConsultThemeOutput,
  type ConsultReplyOutput,
} from "@repo/shared/gpt/schemas/consult-output";

const client = new OpenAI({ apiKey: env.OPENAI_API_KEY, ...AUX_CLIENT_OPTIONS });

/** light: 補助タスク用のモデル / rich: 会話の生成と同じモデル（試し見で見比べる用） */
export const CONSULT_QUALITIES = ["light", "rich"] as const;
export type ConsultQuality = (typeof CONSULT_QUALITIES)[number];
const MODEL_PARAMS = { light: AUX_MODEL_PARAMS, rich: { model: "gpt-5.1" } };

// ---------------------------------------------------------------------------
// テーマ生成
// ---------------------------------------------------------------------------

const FALLBACK_THEMES: ConsultThemeOutput[] = [
  {
    title: "ちょっと聞いてもらいたいこと",
    content: "最近ちょっと気になってることがあるんだけど…聞いてくれる？",
    choices: [
      { id: "c1", label: "もちろん、何でも言って" },
      { id: "c2", label: "うん、まあ聞くよ" },
      { id: "c3", label: "今はちょっと…" },
    ],
  },
];

export async function generateConsultTheme(
  input: ThemePromptInput,
  quality: ConsultQuality = "light",
): Promise<ConsultThemeOutput> {
  const { system, user } = buildThemePrompt(input);

  try {
    const res = await client.responses.create({
      ...MODEL_PARAMS[quality],
      max_output_tokens: 400,
      input: [
        { role: "system", content: [{ type: "input_text", text: system }] },
        { role: "user", content: [{ type: "input_text", text: user }] },
      ],
      text: {
        format: {
          type: "json_schema",
          ...consultThemeJsonSchema,
        },
      },
    });

    const raw =
      "output_text" in res && typeof res.output_text === "string"
        ? res.output_text.trim()
        : null;

    if (!raw) return FALLBACK_THEMES[0];

    const parsed = consultThemeOutputSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return FALLBACK_THEMES[0];

    // choices が 3 件でない場合の補正
    if (parsed.data.choices.length !== 3) return FALLBACK_THEMES[0];

    return { ...parsed.data, choices: arrangeConsultChoices(parsed.data.choices) };
  } catch (error) {
    console.warn("[generateConsultTheme] GPT call failed, using fallback.", error);
    return FALLBACK_THEMES[0];
  }
}

// ---------------------------------------------------------------------------
// 返答生成
// ---------------------------------------------------------------------------

const FALLBACK_REPLY: ConsultReplyOutput = {
  reply: "…そっか。ありがとう。",
  favorability: "neutral",
};

export async function generateConsultReply(
  input: ReplyPromptInput,
  quality: ConsultQuality = "light",
): Promise<ConsultReplyOutput> {
  const { system, user } = buildReplyPrompt(input);

  try {
    const res = await client.responses.create({
      ...MODEL_PARAMS[quality],
      max_output_tokens: 200,
      input: [
        { role: "system", content: [{ type: "input_text", text: system }] },
        { role: "user", content: [{ type: "input_text", text: user }] },
      ],
      text: {
        format: {
          type: "json_schema",
          ...consultReplyJsonSchema,
        },
      },
    });

    const raw =
      "output_text" in res && typeof res.output_text === "string"
        ? res.output_text.trim()
        : null;

    if (!raw) return FALLBACK_REPLY;

    const parsed = consultReplyOutputSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return FALLBACK_REPLY;

    return parsed.data;
  } catch (error) {
    console.warn("[generateConsultReply] GPT call failed, using fallback.", error);
    return FALLBACK_REPLY;
  }
}

// ---------------------------------------------------------------------------
// 呼び方の相談
// ---------------------------------------------------------------------------

/** 管理人をなんて呼べばいいかを聞くセリフと、住人の案を作る */
export async function generatePlayerCall(
  input: Parameters<typeof buildPlayerCallPrompt>[0],
  quality: ConsultQuality = "light",
): Promise<PlayerCallOutput> {
  const fallback = fallbackPlayerCall(input.playerName);
  const fallbackOutput = {
    suggestion: fallback,
    content: `なんて呼んでほしいとか、ある？ 自分で決めるなら……「${fallback}」とかかな。`,
  };
  const { system, user } = buildPlayerCallPrompt(input);
  try {
    const res = await client.responses.create({
      ...MODEL_PARAMS[quality],
      max_output_tokens: 300,
      input: [
        { role: "system", content: [{ type: "input_text", text: system }] },
        { role: "user", content: [{ type: "input_text", text: user }] },
      ],
      text: { format: { type: "json_schema", ...playerCallJsonSchema } },
    });
    const parsed = playerCallOutputSchema.safeParse(JSON.parse(res.output_text));
    if (!parsed.success) return fallbackOutput;
    const suggestion = parsed.data.suggestion.replace(/[「」]/g, "").trim();
    const content = parsed.data.content.trim();
    // 選択肢の「〇〇でいいよ」と、セリフの中の案が食い違わないようにする
    const usable = suggestion && suggestion.length <= PLAYER_CALL_MAX_LENGTH && content.includes(suggestion);
    return usable ? { content, suggestion } : fallbackOutput;
  } catch (error) {
    console.warn("[generatePlayerCall] GPT call failed, using fallback.", error);
    return fallbackOutput;
  }
}
