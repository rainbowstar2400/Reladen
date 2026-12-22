import { beforeEach, describe, expect, it, vi } from 'vitest';

const rows = vi.hoisted(() => new Map<string, any>());
vi.mock('@/lib/db-local', () => ({
  listLocal: async () => [...rows.values()],
  putLocal: async (_table: string, value: any) => {
    rows.set(value.id, value);
    return value;
  },
}));

import { fetchPlayerProfile, upsertPlayerProfile } from '@/lib/data/player-profile';

const active = () => [...rows.values()].filter((row) => !row.deleted);

describe('player-profile', () => {
  beforeEach(() => rows.clear());

  it('同意の転記が同時に2回走っても1行だけ作り、onboarding_completed を必ず持つ', async () => {
    await Promise.all([
      upsertPlayerProfile({ player_name: '_pending' }),
      upsertPlayerProfile({ player_name: '_pending' }),
    ]);
    expect(rows.size).toBe(1);
    expect(active()[0].onboarding_completed).toBe(false);
  });

  it('既に重複している場合は設定済みの行を採用し、残りを論理削除する', async () => {
    rows.set('a', { id: 'a', player_name: '_pending', updated_at: '2026-12-22T00:00:00.000Z', deleted: false });
    rows.set('b', {
      id: 'b', player_name: 'シエル', onboarding_completed: true, updated_at: '2026-12-21T00:00:00.000Z', deleted: false,
    });
    expect((await fetchPlayerProfile())?.player_name).toBe('シエル');
    expect(active().map((row) => row.id)).toEqual(['b']);
  });
});
