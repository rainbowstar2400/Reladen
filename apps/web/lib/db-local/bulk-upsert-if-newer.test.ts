import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => new Map<string, any>());

vi.mock('idb', () => ({
  openDB: async () => ({
    transaction: () => ({
      store: {
        get: async (id: string) => store.get(id),
        put: async (value: any, id: string) => void store.set(id, value),
      },
      done: Promise.resolve(),
    }),
  }),
}));

import { bulkUpsertIfNewer } from '@/lib/db-local';

const row = (updated_at: string, name: string) => ({ id: 'r1', updated_at, deleted: false, name }) as any;

describe('bulkUpsertIfNewer', () => {
  beforeEach(() => store.clear());

  it('通信中にローカルで更新された行を、古いクラウド値で巻き戻さない', async () => {
    store.set('r1', row('2026-12-21T00:00:02.000Z', 'シエル'));
    await bulkUpsertIfNewer('residents', [row('2026-12-21T00:00:01.000Z', '_pending')]);
    expect(store.get('r1').name).toBe('シエル');
  });

  it('クラウドの方が新しい行と、ローカルにない行は反映する', async () => {
    await bulkUpsertIfNewer('residents', [row('2026-12-21T00:00:01.000Z', '初回')]);
    expect(store.get('r1').name).toBe('初回');
    await bulkUpsertIfNewer('residents', [row('2026-12-21T00:00:03.000Z', '更新')]);
    expect(store.get('r1').name).toBe('更新');
  });
});
