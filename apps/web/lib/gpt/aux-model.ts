// apps/web/lib/gpt/aux-model.ts
import type { ReasoningEffort } from "openai/resources/shared";

/**
 * 補助タスク（覗く・天気コメント・相談・あだ名など）で共通に使うモデル設定。
 *
 * - 推論モデルは temperature を受け付けず 400 を返すため、指定しない。
 * - 推論トークンも max_output_tokens を消費し、短い上限では本文が空になる。
 *   短文生成に推論は不要なので effort を none にする。
 *   （SDK の型定義がまだ "none" を含まないためキャストしている）
 */
export const AUX_MODEL_PARAMS = {
  model: "gpt-6-luna",
  reasoning: { effort: "none" as unknown as ReasoningEffort },
};
