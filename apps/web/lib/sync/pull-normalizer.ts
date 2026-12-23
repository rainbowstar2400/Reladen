import type { SyncPayload } from '@/types';

/**
 * ローカルでも snake_case を正とする項目。
 * camelCase の別名を足すと、ローカル更新時に別名だけ古い値で残り、
 * push 時（camelCase → snake_case 変換）に新しい値を上書きしてしまう。
 */
const SNAKE_CASE_CANONICAL_KEYS = new Set([
  'owner_id',
  // relations
  'a_id', 'b_id', 'family_sub_type',
  // feelings / nicknames
  'from_id', 'to_id', 'recent_deltas', 'last_contacted_at',
  'base_label', 'special_label', 'base_before_special',
  // residents
  'nickname_tendency', 'profile_notes',
  // player_profiles
  'player_name', 'privacy_accepted_at', 'onboarding_completed',
]);

function toCamelCase(key: string): string {
  return key.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
}

function addSnakeCamelAliases(input: Record<string, any>): Record<string, any> {
  const normalized: Record<string, any> = { ...input };

  for (const [key, value] of Object.entries(input)) {
    if (!key.includes('_') || SNAKE_CASE_CANONICAL_KEYS.has(key)) continue;
    const camel = toCamelCase(key);
    if (!(camel in normalized)) {
      normalized[camel] = value;
    }
  }

  return normalized;
}

export function normalizePulledRow(
  table: SyncPayload['table'],
  row: Record<string, any>,
): Record<string, any> {
  return addSnakeCamelAliases(row);
}

