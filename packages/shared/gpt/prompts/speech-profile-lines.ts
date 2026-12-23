// packages/shared/gpt/prompts/speech-profile-lines.ts
// 口調（話し方・よく使う表現・言い方の見本・語尾）をプロンプトに載せる行にする

import type { SpeechProfile } from "@repo/shared/types/conversation-generation";

/** 口調の設定画面で、どう言うかを尋ねている文 */
export const SPEECH_SAMPLE_PHRASE = "今日はいい感じ";

/** 記号や空白の違いを除いて、同じ文かを比べるための形 */
function comparable(text: string): string {
  return text.replace(/[\p{P}\p{S}\s]/gu, "");
}

/** hasOwnAnswer: 「今日はいい感じ」に、その子自身の答えがあるか。あれば口調の例文は渡さない */
export function formatSpeechProfileLines(sp: SpeechProfile, hasOwnAnswer = false): string[] {
  const lines = [`話し方: ${sp.label}（${sp.description}）`];
  // 例文が丸ごと「よく使う表現」に入っていると、毎回同じセリフを言わせてしまう
  const answer = sp.sampleAnswer?.trim();
  const exampleTexts = new Set([...sp.examples, answer ?? ""].map(comparable));
  const phrases = sp.frequentPhrases.filter((phrase) => !exampleTexts.has(comparable(phrase)));
  if (phrases.length > 0) lines.push(`よく使う表現: ${phrases.join(", ")}`);
  if (sp.avoidedPhrases.length > 0) lines.push(`避ける表現: ${sp.avoidedPhrases.join(", ")}`);
  // 設定画面で「今日はいい感じ」をどう言うかを尋ねた答え。何を言うかではなく、言い方の見本
  if (answer && !hasOwnAnswer) {
    lines.push(`「${SPEECH_SAMPLE_PHRASE}」を、この人が言うと: 「${answer}」（言い方の見本。この文は使わない）`);
  }
  const examples = sp.examples.filter((ex) => !answer || comparable(ex) !== comparable(answer));
  if (examples.length > 0) {
    lines.push(`ほかの言い方の見本（この文は使わない）: ${examples.map((ex) => `「${ex}」`).join(" ")}`);
  }
  if (sp.endings.length > 0) lines.push(`ときどき出る語尾: ${sp.endings.join(" / ")}`);
  return lines;
}
