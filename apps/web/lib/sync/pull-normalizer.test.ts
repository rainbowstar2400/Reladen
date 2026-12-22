import { describe, expect, it } from 'vitest';
import { normalizePulledRow } from '@/lib/sync/pull-normalizer';

describe('normalizePulledRow', () => {
  it('一般テーブルで snake_case を保持しつつ camelCase を補完する', () => {
    const input = {
      id: 'row-1',
      updated_at: '2026-03-14T00:00:00.000Z',
      trust_to_player: 55,
      payload: {
        selected_choice_id: 'nested-value',
      },
    };

    const normalized = normalizePulledRow('residents', input);

    expect(normalized.updated_at).toBe('2026-03-14T00:00:00.000Z');
    expect(normalized.updatedAt).toBe('2026-03-14T00:00:00.000Z');
    expect(normalized.trust_to_player).toBe(55);
    expect(normalized.trustToPlayer).toBe(55);
    expect(normalized.payload).toEqual({
      selected_choice_id: 'nested-value',
    });
  });

  it('既存の camelCase キーは上書きしない', () => {
    const input = {
      updated_at: 'snake',
      updatedAt: 'camel',
    };

    const normalized = normalizePulledRow('events', input);

    expect(normalized.updated_at).toBe('snake');
    expect(normalized.updatedAt).toBe('camel');
  });

  it('consult_answers の snake_case を camelCase に補完する', () => {
    const input = {
      id: 'consult-1',
      selected_choice_id: 'choice_snake',
      decided_at: '2026-03-14T01:00:00.000Z',
      updated_at: '2026-03-14T01:00:00.000Z',
    };

    const normalized = normalizePulledRow('consult_answers', input);

    expect(normalized.selected_choice_id).toBe('choice_snake');
    expect(normalized.selectedChoiceId).toBe('choice_snake');
    expect(normalized.decided_at).toBe('2026-03-14T01:00:00.000Z');
    expect(normalized.decidedAt).toBe('2026-03-14T01:00:00.000Z');
    expect(normalized.updatedAt).toBe('2026-03-14T01:00:00.000Z');
  });

  it('snake_case が正の項目には別名を足さない（ローカル更新後の push で古い値に戻さないため）', () => {
    const pulled = normalizePulledRow('player_profiles', {
      id: 'profile-1',
      player_name: '_pending',
      onboarding_completed: false,
    });

    expect({ ...pulled, player_name: 'シエル' }).toEqual({
      id: 'profile-1',
      player_name: 'シエル',
      onboarding_completed: false,
    });
  });
});
