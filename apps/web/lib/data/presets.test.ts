import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  listLocal: vi.fn(),
  putLocal: vi.fn(),
  getLocal: vi.fn(),
  markDeleted: vi.fn(),
  removeLocal: vi.fn(),
  bulkUpsertIfNewer: vi.fn(),
  newId: vi.fn(),
  getSession: vi.fn(),
  selectCloudPresets: vi.fn(),
}));

vi.mock('@/lib/db-local', () => ({
  listLocal: mocks.listLocal,
  putLocal: mocks.putLocal,
  getLocal: mocks.getLocal,
  markDeleted: mocks.markDeleted,
  removeLocal: mocks.removeLocal,
  bulkUpsertIfNewer: mocks.bulkUpsertIfNewer,
}));

vi.mock('@/lib/newId', () => ({
  newId: mocks.newId,
}));

vi.mock('@/lib/db-cloud/supabase', () => ({
  supabaseClient: {
    auth: {
      getSession: mocks.getSession,
    },
    from: (table: string) => ({
      select: () => ({
        eq: (column: string, value: string) => mocks.selectCloudPresets(table, column, value),
      }),
    }),
  },
}));

import { DEFAULT_PRESETS, DEFAULT_PRESETS_VERSION, ensureUserPresetBootstrap, resolveSpeechProfileData } from '@/lib/data/presets';
import type { Preset } from '@/types';

function createStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
}

const USER_ID = '11111111-1111-4111-8111-111111111111';

describe('ensureUserPresetBootstrap', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    (globalThis as any).window = {
      localStorage: createStorage(),
    };

    mocks.getSession.mockResolvedValue({
      data: { session: { user: { id: USER_ID } } },
      error: null,
    });
    mocks.selectCloudPresets.mockResolvedValue({ data: [], error: null });

    let seq = 0;
    mocks.newId.mockImplementation(() => {
      seq += 1;
      return `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
    });
  });

  it('初回実行でテンプレート分のユーザー所有プリセットを作成し、2回目は何もしない', async () => {
    let presets: Array<Record<string, any>> = [];
    let residents: Array<Record<string, any>> = [];

    mocks.listLocal.mockImplementation(async (table: string) => {
      if (table === 'presets') return presets;
      if (table === 'residents') return residents;
      return [];
    });

    mocks.putLocal.mockImplementation(async (table: string, value: any) => {
      if (table === 'presets') {
        const i = presets.findIndex((item) => item.id === value.id);
        if (i >= 0) presets[i] = value;
        else presets.push(value);
      }
      if (table === 'residents') {
        const i = residents.findIndex((item) => item.id === value.id);
        if (i >= 0) residents[i] = value;
        else residents.push(value);
      }
      return value;
    });

    mocks.removeLocal.mockImplementation(async (table: string, id: string) => {
      if (table !== 'presets') return;
      presets = presets.filter((item) => item.id !== id);
    });

    const legacyIds = new Set(DEFAULT_PRESETS.map((preset) => preset.id));

    await ensureUserPresetBootstrap(USER_ID);

    expect(presets).toHaveLength(DEFAULT_PRESETS.length);
    expect(presets.every((preset) => !legacyIds.has(preset.id))).toBe(true);

    const markerKey = `reladen:preset-bootstrap:${USER_ID}:v${DEFAULT_PRESETS_VERSION}`;
    expect(window.localStorage.getItem(markerKey)).toBe('1');

    const putCount = mocks.putLocal.mock.calls.length;
    await ensureUserPresetBootstrap(USER_ID);
    expect(mocks.putLocal.mock.calls.length).toBe(putCount);
  });

  it('旧固定IDプリセットを新IDへ移行し、resident参照を更新して旧行を削除する', async () => {
    const legacy = DEFAULT_PRESETS[0];
    const legacyId = legacy.id;

    let presets: Array<Record<string, any>> = [
      {
        ...legacy,
        description: '編集済みの説明',
        owner_id: 'SYSTEM',
      },
    ];
    let residents: Array<Record<string, any>> = [
      {
        id: '22222222-2222-4222-8222-222222222222',
        name: 'テスト住人',
        speech_preset: legacyId,
        occupation: null,
        first_person: null,
        updated_at: '2026-01-01T00:00:00.000Z',
        deleted: false,
      },
    ];

    mocks.listLocal.mockImplementation(async (table: string) => {
      if (table === 'presets') return presets;
      if (table === 'residents') return residents;
      return [];
    });

    mocks.putLocal.mockImplementation(async (table: string, value: any) => {
      if (table === 'presets') {
        const i = presets.findIndex((item) => item.id === value.id);
        if (i >= 0) presets[i] = value;
        else presets.push(value);
      }
      if (table === 'residents') {
        const i = residents.findIndex((item) => item.id === value.id);
        if (i >= 0) residents[i] = value;
        else residents.push(value);
      }
      return value;
    });

    mocks.removeLocal.mockImplementation(async (table: string, id: string) => {
      if (table !== 'presets') return;
      presets = presets.filter((item) => item.id !== id);
    });

    await ensureUserPresetBootstrap(USER_ID);

    const copied = presets.find(
      (preset) =>
        preset.category === legacy.category &&
        preset.label === legacy.label &&
        preset.id !== legacyId,
    );
    expect(copied).toBeTruthy();
    expect(copied?.description).toBe('編集済みの説明');
    expect(residents[0].speech_preset).toBe(copied?.id);
    expect(presets.some((preset) => preset.id === legacyId)).toBe(false);
    expect(mocks.removeLocal).toHaveBeenCalledWith('presets', legacyId);
  });

  describe('同期が終わる前の、まっさらな端末で開いたとき', () => {
    let presets: Array<Record<string, any>>;

    beforeEach(() => {
      presets = [];
      mocks.listLocal.mockImplementation(async (table: string) => (table === 'presets' ? presets : []));
      mocks.putLocal.mockImplementation(async (table: string, value: any) => {
        if (table === 'presets') presets.push(value);
        return value;
      });
      mocks.bulkUpsertIfNewer.mockImplementation(async (table: string, rows: any[]) => {
        if (table === 'presets') presets.push(...rows);
      });
    });

    it('クラウドに初期プリセットがあれば、それを使い、同じ名前のものを作らない', async () => {
      const cloudRows = DEFAULT_PRESETS.map((preset, index) => ({
        id: `33333333-3333-4333-8333-${String(index).padStart(12, '0')}`,
        category: preset.category,
        label: preset.label,
        is_managed: true,
        owner_id: USER_ID,
        updated_at: '2026-03-26T11:02:02.910Z',
        deleted: false,
      }));
      mocks.selectCloudPresets.mockResolvedValue({ data: cloudRows, error: null });

      await ensureUserPresetBootstrap(USER_ID);

      expect(mocks.selectCloudPresets).toHaveBeenCalledWith('presets', 'owner_id', USER_ID);
      expect(mocks.putLocal).not.toHaveBeenCalled();
      expect(presets.map((preset) => preset.id)).toEqual(cloudRows.map((row) => row.id));
      expect(presets[0].isManaged).toBe(true);
    });

    it('クラウドを読めなければ作らず、次の機会にやり直す', async () => {
      mocks.selectCloudPresets.mockResolvedValueOnce({ data: null, error: { message: 'Failed to fetch' } });

      await expect(ensureUserPresetBootstrap(USER_ID)).rejects.toThrow('Failed to fetch');
      expect(mocks.putLocal).not.toHaveBeenCalled();

      await ensureUserPresetBootstrap(USER_ID);
      expect(presets).toHaveLength(DEFAULT_PRESETS.length);
    });
  });
});


describe('resolveSpeechProfileData', () => {
  const data = { endings: ['〜だろ'], frequentPhrases: [], avoidedPhrases: [], examples: [] };
  const existing = { description: '語気が強い', example: '今日はいい感じだな。', speechProfileData: data } as unknown as Preset;

  it('説明や例文が変わったら、古い読み取り結果を捨てる', () => {
    expect(resolveSpeechProfileData({ description: '荒っぽい' }, existing)).toBeNull();
    expect(resolveSpeechProfileData({ example: '悪くねぇな。' }, existing)).toBeNull();
  });

  it('ほかの項目だけの変更や、同じ内容の保存では残す', () => {
    expect(resolveSpeechProfileData({ isManaged: true }, existing)).toEqual(data);
    expect(resolveSpeechProfileData({ description: '語気が強い', example: '今日はいい感じだな。' }, existing)).toEqual(data);
  });

  it('口調データが一緒に渡されたら、それを使う', () => {
    const edited = { ...data, endings: ['〜だぜ'] };
    expect(resolveSpeechProfileData({ description: '荒っぽい', speechProfileData: edited }, existing)).toEqual(edited);
  });
});
