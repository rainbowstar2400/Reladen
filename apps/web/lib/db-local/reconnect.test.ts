import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ openDB: vi.fn() }));
vi.mock('idb', () => ({ openDB: mocks.openDB }));

const closed = () => Object.assign(new Error('The database connection is closing.'), { name: 'InvalidStateError' });
const connection = (getAll: () => Promise<unknown>) => ({ getAll });

describe('ローカルDBの再接続', () => {
  beforeEach(() => {
    vi.resetModules();
    mocks.openDB.mockReset();
  });

  it('接続が閉じられていたら、開き直してやり直す', async () => {
    mocks.openDB
      .mockResolvedValueOnce(connection(() => Promise.reject(closed())))
      .mockResolvedValueOnce(connection(async () => [{ id: 'r1' }]));
    const { listLocal } = await import('@/lib/db-local');

    await expect(listLocal('events')).resolves.toEqual([{ id: 'r1' }]);
    await listLocal('events');
    expect(mocks.openDB).toHaveBeenCalledTimes(2);
  });

  it('接続以外のエラーではやり直さない', async () => {
    mocks.openDB.mockResolvedValue(connection(() => Promise.reject(new Error('broken'))));
    const { listLocal } = await import('@/lib/db-local');

    await expect(listLocal('events')).rejects.toThrow('broken');
    expect(mocks.openDB).toHaveBeenCalledTimes(1);
  });

  it('開くのに失敗しても、次の操作で開き直す', async () => {
    mocks.openDB
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValueOnce(connection(async () => []));
    const { listLocal } = await import('@/lib/db-local');

    await expect(listLocal('events')).rejects.toThrow('unavailable');
    await expect(listLocal('events')).resolves.toEqual([]);
  });
});
