// packages/shared/logic/player-call.ts
// 信頼度が高くなった住人が、管理人の呼び方を聞きに来る相談。
// 相談の枠を借りるが、中身は別もの。信頼度は動かさない

import { PLAYER_CALL_MAX_LENGTH } from '@repo/shared/types/profile-notes';

/** 相談イベントの category。これで見分ける */
export const PLAYER_CALL_CATEGORY = 'player_call';
/** この信頼度に届いたら聞きに来る（親密の帯） */
export const PLAYER_CALL_TRUST = 75;
export const DEFAULT_PLAYER_CALL = '管理人さん';

export type PlayerCallChoice = { id: 'suggested' | 'keep' | 'custom'; label: string; input?: boolean };

export function buildPlayerCallChoices(suggestion: string): PlayerCallChoice[] {
  return [
    { id: 'suggested', label: `「${suggestion}」でいいよ` },
    { id: 'keep', label: '今のままがいいな' },
    { id: 'custom', label: 'って呼んでほしい', input: true },
  ];
}

/** 住人の案が使えないときの、無難な案 */
export function fallbackPlayerCall(playerName: string): string {
  return `${playerName.slice(0, PLAYER_CALL_MAX_LENGTH - 2)}さん`;
}

type ConsultEventLike = { payload?: { category?: unknown; reply?: unknown; expiresAt?: unknown } | null };

/** 今、呼び方を聞きに来るか。一度答えをもらったら、「今のまま」でも聞き直さない */
export function shouldAskPlayerCall(params: {
  trust: number;
  playerCall?: string;
  playerName?: string | null;
  consults: ConsultEventLike[];
  nowMs: number;
}): boolean {
  const { trust, playerCall, playerName, consults, nowMs } = params;
  if (trust < PLAYER_CALL_TRUST || playerCall || !playerName?.trim()) return false;
  return !consults.some(({ payload: p }) =>
    p?.category === PLAYER_CALL_CATEGORY
    && (p.reply != null || Date.parse(String(p.expiresAt)) > nowMs));
}

/** 答えから呼び方を決める。null は今のまま。undefined は答えとして成り立たない */
export function resolvePlayerCall(choiceId: string, suggestion: unknown, text: string | undefined): string | null | undefined {
  if (choiceId === 'keep') return null;
  const call = (choiceId === 'suggested' ? String(suggestion ?? '') : choiceId === 'custom' ? text ?? '' : '').trim();
  return call && call.length <= PLAYER_CALL_MAX_LENGTH ? call : undefined;
}
