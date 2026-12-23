// apps/web/lib/gpt/client-options.ts

/**
 * OpenAI の返事を待つ上限。SDK の既定は1回10分・再試行2回で、返事が途切れると
 * サーバーの制限時間（300秒）まで待ち続けて失敗してしまう。早めに見切ってやり直す。
 */
export const CONVERSATION_CLIENT_OPTIONS = { timeout: 60_000, maxRetries: 1 };

/** 補助タスク用。ふだんは数秒で返るので、短めに見切る */
export const AUX_CLIENT_OPTIONS = { timeout: 20_000, maxRetries: 1 };
