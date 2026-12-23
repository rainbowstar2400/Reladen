import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getKV: vi.fn(),
  listActiveKV: vi.fn(),
  events: [] as unknown[],
  callGptForPeek: vi.fn(),
  MockKvUnauthenticatedError: class MockKvUnauthenticatedError extends Error {},
}));

vi.mock('@/lib/db/kv-server', () => ({
  getKV: mocks.getKV,
  listActiveKV: mocks.listActiveKV,
  KvUnauthenticatedError: mocks.MockKvUnauthenticatedError,
}));

vi.mock('@/lib/supabase/server', () => ({
  sbServer: () => {
    const chain: Record<string, unknown> = {};
    for (const key of ['from', 'select', 'eq', 'contains', 'gte', 'order']) chain[key] = () => chain;
    chain.limit = async () => ({ data: mocks.events, error: null });
    return chain;
  },
}));

vi.mock('@/lib/gpt/call-gpt-for-peek', () => ({
  callGptForPeek: mocks.callGptForPeek,
}));

import { buildPeekPrompt } from '@repo/shared/gpt/prompts/peek-prompt';
import { POST } from '@/app/api/peeks/route';

const RESIDENT_ID = '11111111-1111-4111-8111-111111111111';

function makeRequest(body: unknown) {
  return new Request('http://localhost/api/peeks', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

describe('POST /api/peeks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.events = [];
    mocks.listActiveKV.mockResolvedValue([]);
    mocks.callGptForPeek.mockResolvedValue({ text: '窓辺で本を読んでいる。' });
  });

  it('未認証時は 401 を返す', async () => {
    mocks.getKV.mockRejectedValueOnce(new mocks.MockKvUnauthenticatedError('auth'));

    const res = await POST(makeRequest({ residentId: RESIDENT_ID }));
    const data = await res.json();

    expect(res.status).toBe(401);
    expect(data).toEqual({ error: 'unauthenticated' });
  });

  it('住人が見つからない場合は 404 を返す', async () => {
    mocks.getKV.mockResolvedValueOnce(null);

    const res = await POST(makeRequest({ residentId: RESIDENT_ID }));
    const data = await res.json();

    expect(res.status).toBe(404);
    expect(data).toEqual({ error: 'resident_not_found' });
    expect(mocks.callGptForPeek).not.toHaveBeenCalled();
  });

  it('一人称・口調・呼び方・最近の会話と、就寝中かどうかを渡す', async () => {
    const PARTNER_ID = '44444444-4444-4444-8444-444444444444';
    const rows: Record<string, unknown> = {
      [RESIDENT_ID]: {
        id: RESIDENT_ID, name: 'アリス', traits: { empathy: 4 }, interests: ['読書'],
        occupation: 'occ', first_person: 'fp', speech_preset: 'sp',
      },
      occ: { label: '図書館司書' },
      fp: { label: '私' },
      sp: { label: 'タメ口', description: '砕けた口調', example: 'いい感じ。' },
    };
    mocks.getKV.mockImplementation(async (_table: string, id: string) => rows[id] ?? null);
    mocks.listActiveKV.mockImplementation(async (table: string) =>
      table === 'residents' ? [{ id: RESIDENT_ID, name: 'アリス' }, { id: PARTNER_ID, name: 'ボブ' }]
        : table === 'nicknames' ? [{ from_id: RESIDENT_ID, to_id: PARTNER_ID, nickname: 'ぼぶくん' }] : []);
    mocks.events = [{ payload: { participants: [RESIDENT_ID, PARTNER_ID], meta: { memory: { topicsCovered: ['散歩'], summary: 'x' } } } }];

    const res = await POST(makeRequest({ residentId: RESIDENT_ID, asleep: true, weather: 'sunny' }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: '窓辺で本を読んでいる。' });
    expect(mocks.callGptForPeek.mock.calls[0][0]).toMatchObject({
      character: {
        name: 'アリス', occupation: '図書館司書', firstPerson: '私', speechProfile: { label: 'タメ口', sampleAnswer: 'いい感じ。' },
        calls: [{ name: 'ボブ', call: 'ぼぶくん' }],
      },
      interests: ['読書'],
      asleep: true,
      weather: 'sunny',
      recentConversations: [{ partnerName: 'ボブ', topics: ['散歩'] }],
    });
  });
});

describe('buildPeekPrompt', () => {
  const input = { character: { name: 'A', traits: {}, firstPerson: '僕' }, interests: [], now: '12月24日（冬）の夜', recentConversations: [] };

  it('寝ている住人は、寝ている様子と寝言にする', () => {
    const { system, user } = buildPeekPrompt({ ...input, asleep: true });
    expect(system).toContain('今、寝ている');
    expect(system).toContain('寝言か寝息');
    expect(user).toContain('一人称: 「僕」');
    expect(user).toContain('今: 12月24日（冬）の夜');
  });

  it('起きている住人の独り言は、その子の口調にする', () => {
    const { system } = buildPeekPrompt({ ...input, asleep: false });
    expect(system).not.toContain('寝');
    expect(system).toContain('口調と一人称を守る');
    expect(system).toContain('小説のような情景描写');
  });
});
