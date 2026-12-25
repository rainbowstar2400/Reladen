import { beforeEach, describe, expect, it, vi } from 'vitest';
import { syncPayloadSchema } from '@/types';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  getUser: vi.fn(),
  from: vi.fn(),
  upsert: vi.fn(),
  insert: vi.fn(),
  in: vi.fn(),
  gt: vi.fn(),
  is: vi.fn(),
  gte: vi.fn(),
  or: vi.fn(),
  limit: vi.fn(),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: mocks.createClient,
}));

let POST: typeof import('@/app/api/sync/[table]/route').POST;

function makeRequest(table: string, body: Record<string, unknown>) {
  return new Request(`http://localhost/api/sync/${table}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer test-token',
    },
    body: JSON.stringify({ table, ...body }),
  });
}

function makeSyncTableFromMock() {
  const queryBuilder = {
    gt: mocks.gt,
    is: mocks.is,
    gte: mocks.gte,
    or: mocks.or,
    order: (_column: string, _opts: unknown) => queryBuilder,
    limit: mocks.limit,
  };
  mocks.gt.mockImplementation((_column: string, _value: string) => queryBuilder);
  mocks.is.mockImplementation((_column: string, _value: null) => queryBuilder);
  mocks.or.mockImplementation((_query: string) => queryBuilder);

  return {
    upsert: mocks.upsert,
    insert: mocks.insert,
    select: (columns?: string) => {
      if (columns === 'id,updated_at') return { in: mocks.in };
      return queryBuilder;
    },
  };
}

describe('POST /api/sync/[table]', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';

    mocks.getUser.mockResolvedValue({
      data: { user: { id: '11111111-1111-4111-8111-111111111111' } },
      error: null,
    });

    mocks.createClient.mockReturnValue({
      auth: { getUser: mocks.getUser },
      from: mocks.from,
    });
    mocks.in.mockResolvedValue({ data: [], error: null });
    mocks.limit.mockResolvedValue({ data: [], error: null });

    if (!POST) {
      ({ POST } = await import('@/app/api/sync/[table]/route'));
    }
  });

  it('since 未指定の初回同期では全件取得を返す', async () => {
    const cloudRows = [
      {
        id: '50505050-5050-4505-8505-505050505050',
        category: 'speech',
        label: '初回同期',
        updated_at: '2026-03-20T00:00:00.000Z',
        sync_version: '11',
        deleted: false,
      },
    ];
    mocks.limit
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({ data: cloudRows, error: null });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('presets', { changes: [] });
    const res = await POST(req as any, { params: { table: 'presets' } } as any);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(mocks.limit).toHaveBeenCalledTimes(2);
    expect(mocks.gt).toHaveBeenCalledWith('sync_version', '-1');
    expect(data.changes).toHaveLength(1);
    expect(data.maxSyncVersion).toBe('11');
    expect(data.changes[0].data.id).toBe('50505050-5050-4505-8505-505050505050');
  });

  it('since 指定時は updated_at gte の差分のみ取得する', async () => {
    const since = '2026-03-21T00:00:00.000Z';
    const cloudRows = [
      {
        id: '60606060-6060-4606-8606-606060606060',
        category: 'speech',
        label: '差分同期',
        updated_at: '2026-03-21T00:00:00.000Z',
        sync_version: '12',
        deleted: false,
      },
    ];
    mocks.gte.mockResolvedValue({ data: cloudRows, error: null });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('presets', { changes: [], since });
    const res = await POST(req as any, { params: { table: 'presets' } } as any);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(mocks.gte).toHaveBeenCalledWith('updated_at', since);
    expect(data.changes).toHaveLength(1);
    expect(data.maxSyncVersion).toBe('12');
    expect(data.changes[0].data.id).toBe('60606060-6060-4606-8606-606060606060');
  });

  it('sinceVersion 指定時は sync_version 差分を取得し maxSyncVersion を返す', async () => {
    const cloudRows = [
      {
        id: '70707070-7070-4707-8707-707070707070',
        category: 'speech',
        label: '差分1',
        updated_at: '2026-03-22T00:00:00.000Z',
        sync_version: '21',
        deleted: false,
      },
      {
        id: '80808080-8080-4808-8808-808080808080',
        category: 'speech',
        label: '差分2',
        updated_at: '2026-03-22T00:00:00.000Z',
        sync_version: '22',
        deleted: false,
      },
    ];
    mocks.limit.mockResolvedValue({ data: cloudRows, error: null });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('presets', {
      changes: [],
      sinceVersion: '20',
    });
    const res = await POST(req as any, { params: { table: 'presets' } } as any);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(mocks.gt).toHaveBeenCalledWith('sync_version', '20');
    expect(data.changes).toHaveLength(2);
    expect(data.maxSyncVersion).toBe('22');
  });

  it('初回同期はキーセットページネーションで全件取得する', async () => {
    const firstPage = Array.from({ length: 500 }, (_, index) => ({
      id: `aaaaaaaa-aaaa-4aaa-8aaa-${index.toString(16).padStart(12, '0')}`,
      category: 'speech',
      label: `初回-${index}`,
      updated_at: '2026-03-22T00:00:00.000Z',
      sync_version: String(index + 1),
      deleted: false,
    }));
    const secondPage = [
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-ffffffffffff',
        category: 'speech',
        label: '初回-500',
        updated_at: '2026-03-23T00:00:00.000Z',
        sync_version: '501',
        deleted: false,
      },
    ];
    mocks.limit
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({ data: firstPage, error: null })
      .mockResolvedValueOnce({ data: secondPage, error: null });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('presets', { changes: [] });
    const res = await POST(req as any, { params: { table: 'presets' } } as any);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.changes).toHaveLength(501);
    expect(data.maxSyncVersion).toBe('501');
    expect(mocks.limit).toHaveBeenCalledTimes(3);
  });

  it('初回同期で sync_version が NULL の行がある場合は 409 を返す', async () => {
    mocks.limit.mockResolvedValue({
      data: [{ id: '50505050-5050-4505-8505-505050505050' }],
      error: null,
    });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('presets', { changes: [] });
    const res = await POST(req as any, { params: { table: 'presets' } } as any);
    const data = await res.json();

    expect(res.status).toBe(409);
    expect(mocks.is).toHaveBeenCalledWith('sync_version', null);
    expect(data.message).toContain('migration 0021_backfill_sync_version_triggers_indexes.sql');
  });

  it('初回同期（changes あり）で sync_version が NULL の行がある場合は push 前に 409 を返す', async () => {
    mocks.limit.mockResolvedValue({
      data: [{ id: '50505050-5050-4505-8505-505050505050' }],
      error: null,
    });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('presets', {
      changes: [
        {
          data: {
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            category: 'speech',
            label: 'push-before-check',
            updated_at: '2026-03-20T00:00:00.000Z',
            deleted: false,
          },
          updated_at: '2026-03-20T00:00:00.000Z',
          deleted: false,
        },
      ],
    });
    const res = await POST(req as any, { params: { table: 'presets' } } as any);
    const data = await res.json();

    expect(res.status).toBe(409);
    expect(mocks.is).toHaveBeenCalledWith('sync_version', null);
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(data.message).toContain('migration 0021_backfill_sync_version_triggers_indexes.sql');
  });

  it('sinceVersion 同値境界でも次ページを取りこぼさず取得できる', async () => {
    const timestamp = '2026-03-22T00:00:00.000Z';
    const firstPage = Array.from({ length: 500 }, (_, index) => ({
      id: `bbbbbbbb-bbbb-4bbb-8bbb-${(index + 1).toString(16).padStart(12, '0')}`,
      category: 'speech',
      label: `差分-${index}`,
      updated_at: timestamp,
      sync_version: String(index + 1001),
      deleted: false,
    }));
    const secondPage = [
      {
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-ffffffffffff',
        category: 'speech',
        label: '差分-500',
        updated_at: timestamp,
        sync_version: '1501',
        deleted: false,
      },
    ];
    mocks.limit
      .mockResolvedValueOnce({ data: firstPage, error: null })
      .mockResolvedValueOnce({ data: secondPage, error: null });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('presets', {
      changes: [],
      sinceVersion: '1000',
    });
    const res = await POST(req as any, { params: { table: 'presets' } } as any);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.changes).toHaveLength(501);
    expect(data.maxSyncVersion).toBe('1501');
    expect(mocks.limit).toHaveBeenCalledTimes(2);
    expect(mocks.gt).toHaveBeenCalled();
  });

  it('PostgREST の +00:00 形式の updated_at を Z 形式に揃え、クライアントのスキーマを通る応答を返す', async () => {
    mocks.limit.mockResolvedValue({
      data: [
        {
          id: '70707070-7070-4707-8707-707070707070',
          name: 'ミオ',
          updated_at: '2026-12-21T04:59:25.025123+00:00',
          sync_version: 7,
          deleted: false,
        },
      ],
      error: null,
    });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('residents', { changes: [], sinceVersion: '1' });
    const res = await POST(req as any, { params: { table: 'residents' } } as any);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.maxCursor.updated_at).toBe('2026-12-21T04:59:25.025Z');
    expect(data.changes[0].updated_at).toBe('2026-12-21T04:59:25.025Z');
    expect(data.changes[0].data.updated_at).toBe('2026-12-21T04:59:25.025Z');
    expect(syncPayloadSchema.safeParse(data).success).toBe(true);
  });

  it('列の異なる行は分けて upsert し、欠けた列を null で上書きしない', async () => {
    mocks.upsert.mockResolvedValue({ error: null });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());
    const updated_at = '2026-12-22T00:00:00.000Z';
    const change = (data: Record<string, unknown>) => ({ data: { ...data, updated_at }, updated_at });

    const req = makeRequest('player_profiles', {
      sinceVersion: '1',
      changes: [
        change({ id: '70707070-7070-4707-8707-707070707070', player_name: '_pending' }),
        change({ id: '80808080-8080-4808-8808-808080808080', player_name: 'シエル', onboarding_completed: true }),
      ],
    });
    const res = await POST(req as any, { params: { table: 'player_profiles' } } as any);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(mocks.upsert).toHaveBeenCalledTimes(2);
    expect(mocks.upsert.mock.calls[0][0][0]).not.toHaveProperty('onboarding_completed');
    expect(data.pushResult.consumedIndexes).toEqual([0, 1]);
  });

  it('world_states の固定 ID をユーザーごとの ID で保存し、応答では固定 ID の1行に戻す', async () => {
    const worldId = '00000000-0000-4000-8000-000000000000';
    const userId = '11111111-1111-4111-8111-111111111111';
    mocks.upsert.mockResolvedValue({ error: null });
    mocks.limit.mockResolvedValue({
      data: [
        { id: worldId, updated_at: '2026-12-21T00:00:00+00:00', sync_version: 1, deleted: false },
        { id: userId, updated_at: '2026-12-22T00:00:00+00:00', sync_version: 2, deleted: false },
      ],
      error: null,
    });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const updated_at = '2026-12-22T00:00:00.000Z';
    const req = makeRequest('world_states', {
      sinceVersion: '0',
      changes: [{ data: { id: worldId, weatherCurrent: {}, updated_at }, updated_at }],
    });
    const res = await POST(req as any, { params: { table: 'world_states' } } as any);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(mocks.upsert.mock.calls[0][0][0].id).toBe(userId);
    expect(data.changes).toHaveLength(1);
    expect(data.changes[0].data).toMatchObject({ id: worldId, updated_at });
    expect(data.maxSyncVersion).toBe('2');
  });

  it('旧クライアント互換: sinceCursor 指定時はキーセット条件で取得する', async () => {
    const cloudRows = [
      {
        id: '90909090-9090-4909-8909-909090909090',
        category: 'speech',
        label: '旧互換',
        updated_at: '2026-03-24T00:00:00.000Z',
        sync_version: '2500',
        deleted: false,
      },
    ];
    mocks.limit.mockResolvedValue({ data: cloudRows, error: null });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('presets', {
      changes: [],
      sinceCursor: {
        updated_at: '2026-03-23T00:00:00.000Z',
        id: '60606060-6060-4606-8606-606060606060',
      },
    });
    const res = await POST(req as any, { params: { table: 'presets' } } as any);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(mocks.or).toHaveBeenCalled();
    expect(data.maxCursor).toEqual({
      updated_at: '2026-03-24T00:00:00.000Z',
      id: '90909090-9090-4909-8909-909090909090',
    });
    expect(data.maxSyncVersion).toBe('2500');
  });

  it('consult_answers を初回 insert できる（owner_id を注入する）', async () => {
    mocks.insert.mockResolvedValue({ error: null });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('consult_answers', {
      changes: [
        {
          data: {
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            selectedChoiceId: 'choice_1',
            decidedAt: '2026-03-14T00:00:00.000Z',
            updated_at: '2026-03-14T00:00:00.000Z',
            deleted: false,
          },
          updated_at: '2026-03-14T00:00:00.000Z',
          deleted: false,
        },
      ],
    });

    const res = await POST(req as any, { params: { table: 'consult_answers' } } as any);
    expect(res.status).toBe(200);
    expect(mocks.insert).toHaveBeenCalledTimes(1);
    const data = await res.json();

    const payload = mocks.insert.mock.calls[0][0];
    expect(payload.owner_id).toBe('11111111-1111-4111-8111-111111111111');
    expect(payload.id).toBe('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    expect(payload.updated_at).toBe('2026-03-14T00:00:00.000Z');
    expect(payload.selected_choice_id).toBe('choice_1');
    expect(payload.decided_at).toBe('2026-03-14T00:00:00.000Z');
    expect(data.pushResult.consumedIndexes).toEqual([0]);
    expect(data.pushResult.rejected).toEqual([]);
  });

  it('consult_answers の重複 insert は no-op 成功にする（first-write-wins）', async () => {
    mocks.insert.mockResolvedValue({
      error: {
        code: '23505',
        message: 'duplicate key value violates unique constraint "consult_answers_pkey"',
      },
    });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('consult_answers', {
      changes: [
        {
          data: {
            id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            selectedChoiceId: 'choice_2',
            decidedAt: '2026-03-14T01:00:00.000Z',
            updated_at: '2026-03-14T01:00:00.000Z',
            deleted: false,
          },
          updated_at: '2026-03-14T01:00:00.000Z',
          deleted: false,
        },
      ],
    });

    const res = await POST(req as any, { params: { table: 'consult_answers' } } as any);
    expect(res.status).toBe(200);
    expect(mocks.insert).toHaveBeenCalledTimes(1);
    const data = await res.json();
    expect(data.pushResult.consumedIndexes).toEqual([0]);
    expect(data.pushResult.rejected).toEqual([]);
  });

  it('camelCase 入力を受理し、snake_case 列へ正規化して insert する', async () => {
    mocks.insert.mockResolvedValue({ error: null });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('consult_answers', {
      changes: [
        {
          data: {
            id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
            selectedChoiceId: 'choice_3',
            decidedAt: '2026-03-14T02:00:00.000Z',
            updated_at: '2026-03-14T02:00:00.000Z',
            deleted: false,
          },
          updated_at: '2026-03-14T02:00:00.000Z',
          deleted: false,
        },
      ],
    });

    const res = await POST(req as any, { params: { table: 'consult_answers' } } as any);
    expect(res.status).toBe(200);
    expect(mocks.insert).toHaveBeenCalledTimes(1);
    const payload = mocks.insert.mock.calls[0][0];
    expect(payload.selected_choice_id).toBe('choice_3');
    expect(payload.decided_at).toBe('2026-03-14T02:00:00.000Z');
    expect(payload.owner_id).toBe('11111111-1111-4111-8111-111111111111');
  });

  it('consult_answers insert の RLS エラーを 401 として返す', async () => {
    mocks.insert.mockResolvedValue({
      error: {
        message: 'new row violates row-level security policy (USING expression) for table "consult_answers"',
      },
    });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('consult_answers', {
      changes: [
        {
          data: {
            id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
            selectedChoiceId: 'choice_4',
            decidedAt: '2026-03-14T03:00:00.000Z',
            updated_at: '2026-03-14T03:00:00.000Z',
            deleted: false,
          },
          updated_at: '2026-03-14T03:00:00.000Z',
          deleted: false,
        },
      ],
    });

    const res = await POST(req as any, { params: { table: 'consult_answers' } } as any);
    const data = await res.json();

    expect(res.status).toBe(401);
    expect(data.message).toContain('insert failed');
    expect(data.message).toContain('row-level security policy');
  });

  it('consult_answers insert の非認可エラーを 400 として返す', async () => {
    mocks.insert.mockResolvedValue({
      error: {
        message: 'invalid input syntax for type uuid: "not-a-uuid"',
      },
    });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('consult_answers', {
      changes: [
        {
          data: {
            id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
            selectedChoiceId: 'choice_5',
            decidedAt: '2026-03-14T04:00:00.000Z',
            updated_at: '2026-03-14T04:00:00.000Z',
            deleted: false,
          },
          updated_at: '2026-03-14T04:00:00.000Z',
          deleted: false,
        },
      ],
    });

    const res = await POST(req as any, { params: { table: 'consult_answers' } } as any);
    const data = await res.json();

    expect(res.status).toBe(400);
    expect(data.message).toContain('insert failed');
    expect(data.message).toContain('invalid input syntax');
  });

  it('row-level を含むRLSエラーを 401 として返す', async () => {
    mocks.upsert.mockResolvedValue({
      error: {
        message: 'new row violates row-level security policy (USING expression) for table "presets"',
      },
    });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('presets', {
      changes: [
        {
          data: {
            id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
            category: 'speech',
            label: 'テスト',
            updated_at: '2026-01-01T00:00:00.000Z',
            deleted: false,
          },
          updated_at: '2026-01-01T00:00:00.000Z',
          deleted: false,
        },
      ],
    });

    const res = await POST(req as any, { params: { table: 'presets' } } as any);
    const data = await res.json();

    expect(res.status).toBe(401);
    expect(data.message).toContain('upsert failed');
    expect(data.message).toContain('row-level security policy');
  });

  it('LWW: クラウドより古い updated_at は upsert しない（巻き戻し防止）', async () => {
    mocks.in.mockResolvedValue({
      data: [{ id: '99999999-9999-4999-8999-999999999999', updated_at: '2026-01-02T00:00:00.000Z' }],
      error: null,
    });
    mocks.upsert.mockResolvedValue({ error: null });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('presets', {
      changes: [
        {
          data: {
            id: '99999999-9999-4999-8999-999999999999',
            category: 'speech',
            label: '古い更新',
            updated_at: '2026-01-01T00:00:00.000Z',
            deleted: false,
          },
          updated_at: '2026-01-01T00:00:00.000Z',
          deleted: false,
        },
      ],
    });

    const res = await POST(req as any, { params: { table: 'presets' } } as any);
    expect(res.status).toBe(200);
    expect(mocks.upsert).not.toHaveBeenCalled();
    const data = await res.json();
    expect(data.pushResult.consumedIndexes).toEqual([0]);
    expect(data.pushResult.rejected).toEqual([]);
  });

  it('LWW: クラウドより新しい updated_at は upsert する', async () => {
    mocks.in.mockResolvedValue({
      data: [{ id: '88888888-8888-4888-8888-888888888888', updated_at: '2026-01-01T00:00:00.000Z' }],
      error: null,
    });
    mocks.upsert.mockResolvedValue({ error: null });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('presets', {
      changes: [
        {
          data: {
            id: '88888888-8888-4888-8888-888888888888',
            category: 'speech',
            label: '新しい更新',
            updated_at: '2026-01-02T00:00:00.000Z',
            deleted: false,
          },
          updated_at: '2026-01-02T00:00:00.000Z',
          deleted: false,
        },
      ],
    });

    const res = await POST(req as any, { params: { table: 'presets' } } as any);
    expect(res.status).toBe(200);
    expect(mocks.upsert).toHaveBeenCalledTimes(1);
    expect(mocks.upsert.mock.calls[0][0][0].updated_at).toBe('2026-01-02T00:00:00.000Z');
  });

  it('LWW: updated_at が同値なら既存優先 no-op にする', async () => {
    mocks.in.mockResolvedValue({
      data: [{ id: '77777777-7777-4777-8777-777777777777', updated_at: '2026-01-02T00:00:00.000Z' }],
      error: null,
    });
    mocks.upsert.mockResolvedValue({ error: null });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('presets', {
      changes: [
        {
          data: {
            id: '77777777-7777-4777-8777-777777777777',
            category: 'speech',
            label: '同値更新',
            updated_at: '2026-01-02T00:00:00.000Z',
            deleted: false,
          },
          updated_at: '2026-01-02T00:00:00.000Z',
          deleted: false,
        },
      ],
    });

    const res = await POST(req as any, { params: { table: 'presets' } } as any);
    expect(res.status).toBe(200);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('LWW: data.updated_at 欠落時は change.updated_at を補完して比較する', async () => {
    mocks.in.mockResolvedValue({
      data: [{ id: '66666666-6666-4666-8666-666666666666', updated_at: '2026-01-01T00:00:00.000Z' }],
      error: null,
    });
    mocks.upsert.mockResolvedValue({ error: null });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('presets', {
      changes: [
        {
          data: {
            id: '66666666-6666-4666-8666-666666666666',
            category: 'speech',
            label: '補完テスト',
            deleted: false,
          },
          updated_at: '2026-01-03T00:00:00.000Z',
          deleted: false,
        },
      ],
    });

    const res = await POST(req as any, { params: { table: 'presets' } } as any);
    expect(res.status).toBe(200);
    expect(mocks.upsert).toHaveBeenCalledTimes(1);
    expect(mocks.upsert.mock.calls[0][0][0].updated_at).toBe('2026-01-03T00:00:00.000Z');
  });

  it('10件中1件の invalid updated_at は rejected し、他は処理を継続する', async () => {
    mocks.in.mockResolvedValue({ data: [], error: null });
    mocks.upsert.mockResolvedValue({ error: null });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const changes = Array.from({ length: 10 }, (_, index) => ({
      data: {
        id: `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa${index.toString().padStart(2, '0')}`,
        category: 'speech',
        label: `label-${index}`,
        updated_at: index === 4 ? 'not-a-date' : `2026-03-${(index + 1).toString().padStart(2, '0')}T00:00:00.000Z`,
        deleted: false,
      },
      updated_at: index === 4 ? 'not-a-date' : `2026-03-${(index + 1).toString().padStart(2, '0')}T00:00:00.000Z`,
      deleted: false,
    }));

    const req = makeRequest('presets', { changes });
    const res = await POST(req as any, { params: { table: 'presets' } } as any);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(mocks.upsert).toHaveBeenCalledTimes(1);
    expect(mocks.upsert.mock.calls[0][0]).toHaveLength(9);
    expect(data.pushResult.consumedIndexes).toEqual([0, 1, 2, 3, 5, 6, 7, 8, 9]);
    expect(data.pushResult.rejected).toEqual([
      {
        index: 4,
        reason: 'invalid_updated_at',
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa04',
      },
    ]);
  });

  it('全件 invalid updated_at の場合は 200 + rejected のみを返す', async () => {
    mocks.in.mockResolvedValue({ data: [], error: null });
    mocks.upsert.mockResolvedValue({ error: null });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('presets', {
      changes: [
        {
          data: {
            id: 'b0b0b0b0-b0b0-4b0b-8b0b-b0b0b0b0b0b0',
            category: 'speech',
            label: 'invalid-1',
            updated_at: '',
            deleted: false,
          },
          updated_at: '',
          deleted: false,
        },
        {
          data: {
            id: 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1',
            category: 'speech',
            label: 'invalid-2',
            updated_at: '',
            deleted: false,
          },
          updated_at: '',
          deleted: false,
        },
      ],
    });

    const res = await POST(req as any, { params: { table: 'presets' } } as any);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(data.pushResult.consumedIndexes).toEqual([]);
    expect(data.pushResult.rejected).toEqual([
      {
        index: 0,
        reason: 'invalid_updated_at',
        id: 'b0b0b0b0-b0b0-4b0b-8b0b-b0b0b0b0b0b0',
      },
      {
        index: 1,
        reason: 'invalid_updated_at',
        id: 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1',
      },
    ]);
  });

  it('同期許可列: residents.nicknameTendency を nickname_tendency として upsert する', async () => {
    mocks.upsert.mockResolvedValue({ error: null });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('residents', {
      changes: [
        {
          data: {
            id: '10101010-1010-4101-8101-101010101010',
            name: 'Alice',
            nicknameTendency: 'nickname',
            updated_at: '2026-03-15T00:00:00.000Z',
            deleted: false,
          },
          updated_at: '2026-03-15T00:00:00.000Z',
          deleted: false,
        },
      ],
    });

    const res = await POST(req as any, { params: { table: 'residents' } } as any);
    expect(res.status).toBe(200);
    expect(mocks.upsert).toHaveBeenCalledTimes(1);
    expect(mocks.upsert.mock.calls[0][0][0].nickname_tendency).toBe('nickname');
  });

  it('同期許可列: relations.familySubType を family_sub_type として upsert する', async () => {
    mocks.upsert.mockResolvedValue({ error: null });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('relations', {
      changes: [
        {
          data: {
            id: '20202020-2020-4202-8202-202020202020',
            aId: '11111111-1111-4111-8111-111111111111',
            bId: '22222222-2222-4222-8222-222222222222',
            type: 'family',
            familySubType: 'sister',
            updated_at: '2026-03-15T01:00:00.000Z',
            deleted: false,
          },
          updated_at: '2026-03-15T01:00:00.000Z',
          deleted: false,
        },
      ],
    });

    const res = await POST(req as any, { params: { table: 'relations' } } as any);
    expect(res.status).toBe(200);
    expect(mocks.upsert).toHaveBeenCalledTimes(1);
    expect(mocks.upsert.mock.calls[0][0][0].family_sub_type).toBe('sister');
  });

  describe('削除済みの行の受け取り', () => {
    const uuid = (n: number) => `30303030-3030-4303-8303-${String(n).padStart(12, '0')}`;
    const deletedPreset = (n: number) => ({
      data: {
        id: uuid(n), category: 'speech', label: 'タメ口',
        updated_at: '2026-12-25T00:00:00.000Z', deleted: true,
      },
      updated_at: '2026-12-25T00:00:00.000Z',
      deleted: true,
    });
    const push = async (changes: unknown[]) => {
      const res = await POST(makeRequest('presets', { changes }) as any, { params: { table: 'presets' } } as any);
      expect(res.status).toBe(200);
      return res.json();
    };

    beforeEach(() => {
      mocks.upsert.mockResolvedValue({ error: null });
      mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());
    });

    it('クラウドから完全に消した行は、登録し直さない', async () => {
      mocks.in.mockResolvedValue({ data: [], error: null });

      const data = await push([deletedPreset(1)]);

      expect(mocks.upsert).not.toHaveBeenCalled();
      // 処理済みとして返し、端末が送り続けないようにする
      expect(data.pushResult.consumedIndexes).toEqual([0]);
    });

    it('クラウドにある行の削除は、件数が多くても届く', async () => {
      // 1回の問い合わせで返る行数には上限がある
      mocks.in.mockImplementation(async (_column: string, ids: string[]) => ({
        data: ids.slice(0, 200).map((id) => ({ id, updated_at: '2026-03-24T00:00:00.000Z' })),
        error: null,
      }));

      await push(Array.from({ length: 450 }, (_, n) => deletedPreset(n)));

      const saved = mocks.upsert.mock.calls.flatMap(([rows]: any[]) => rows);
      expect(saved).toHaveLength(450);
      expect(saved.every((row: any) => row.deleted === true)).toBe(true);
    });
  });

  it('同期許可列: residents.profile_notes と yomigana を upsert する', async () => {
    mocks.upsert.mockResolvedValue({ error: null });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('residents', {
      changes: [
        {
          data: {
            id: '10101010-1010-4101-8101-101010101010',
            name: 'Alice',
            profile_notes: { about: 'x' },
            yomigana: 'ありす',
            updated_at: '2026-03-15T00:00:00.000Z',
            deleted: false,
          },
          updated_at: '2026-03-15T00:00:00.000Z',
          deleted: false,
        },
      ],
    });

    const res = await POST(req as any, { params: { table: 'residents' } } as any);
    expect(res.status).toBe(200);
    expect(mocks.upsert).toHaveBeenCalledTimes(1);
    expect(mocks.upsert.mock.calls[0][0][0].profile_notes).toEqual({ about: 'x' });
    expect(mocks.upsert.mock.calls[0][0][0].yomigana).toBe('ありす');
  });

  it('同期許可列: relations.about を about として upsert する', async () => {
    mocks.upsert.mockResolvedValue({ error: null });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('relations', {
      changes: [
        {
          data: {
            id: '20202020-2020-4202-8202-202020202020',
            aId: '11111111-1111-4111-8111-111111111111',
            bId: '22222222-2222-4222-8222-222222222222',
            type: 'family',
            about: '中学からの付き合い',
            updated_at: '2026-03-15T01:00:00.000Z',
            deleted: false,
          },
          updated_at: '2026-03-15T01:00:00.000Z',
          deleted: false,
        },
      ],
    });

    const res = await POST(req as any, { params: { table: 'relations' } } as any);
    expect(res.status).toBe(200);
    expect(mocks.upsert).toHaveBeenCalledTimes(1);
    expect(mocks.upsert.mock.calls[0][0][0].about).toBe('中学からの付き合い');
  });

  it('同期許可列: feelings の拡張列を snake_case として upsert する', async () => {
    mocks.upsert.mockResolvedValue({ error: null });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('feelings', {
      changes: [
        {
          data: {
            id: '30303030-3030-4303-8303-303030303030',
            fromId: '11111111-1111-4111-8111-111111111111',
            toId: '22222222-2222-4222-8222-222222222222',
            label: 'like',
            score: 42,
            recentDeltas: [3, -1, 2],
            lastContactedAt: '2026-03-15T02:00:00.000Z',
            baseLabel: 'like',
            specialLabel: null,
            baseBeforeSpecial: 'curious',
            updated_at: '2026-03-15T02:00:01.000Z',
            deleted: false,
          },
          updated_at: '2026-03-15T02:00:01.000Z',
          deleted: false,
        },
      ],
    });

    const res = await POST(req as any, { params: { table: 'feelings' } } as any);
    expect(res.status).toBe(200);
    expect(mocks.upsert).toHaveBeenCalledTimes(1);
    expect(mocks.upsert.mock.calls[0][0][0].recent_deltas).toEqual([3, -1, 2]);
    expect(mocks.upsert.mock.calls[0][0][0].last_contacted_at).toBe('2026-03-15T02:00:00.000Z');
    expect(mocks.upsert.mock.calls[0][0][0].base_label).toBe('like');
    expect(mocks.upsert.mock.calls[0][0][0].special_label).toBe(null);
    expect(mocks.upsert.mock.calls[0][0][0].base_before_special).toBe('curious');
  });

  it('同期許可列: nicknames.locked を upsert する', async () => {
    mocks.upsert.mockResolvedValue({ error: null });
    mocks.from.mockImplementation((_table: string) => makeSyncTableFromMock());

    const req = makeRequest('nicknames', {
      changes: [
        {
          data: {
            id: '40404040-4040-4404-8404-404040404040',
            fromId: '11111111-1111-4111-8111-111111111111',
            toId: '22222222-2222-4222-8222-222222222222',
            nickname: 'Aちゃん',
            locked: true,
            updated_at: '2026-03-15T03:00:00.000Z',
            deleted: false,
          },
          updated_at: '2026-03-15T03:00:00.000Z',
          deleted: false,
        },
      ],
    });

    const res = await POST(req as any, { params: { table: 'nicknames' } } as any);
    expect(res.status).toBe(200);
    expect(mocks.upsert).toHaveBeenCalledTimes(1);
    expect(mocks.upsert.mock.calls[0][0][0].locked).toBe(true);
  });
});
