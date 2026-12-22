import { describe, expect, it } from 'vitest';
import type { EventLogStrict } from '@repo/shared/types/conversation';
import { detectImpressionLabelChanges } from '@/lib/repos/conversation-repo';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

function conversation(id: string, minute: number, aToB: string, bToA: string) {
  const delta = (base: string) => ({ favor: 0, impression: base, impressionState: { base, special: null } });
  return {
    id,
    kind: 'conversation',
    updated_at: `2026-12-22T00:${String(minute).padStart(2, '0')}:00.000Z`,
    deleted: false,
    payload: {
      threadId: '33333333-3333-4333-8333-333333333333',
      participants: [A, B],
      lines: [{ speaker: A, text: 'こんにちは' }],
      meta: { tags: [] },
      deltas: { aToB: delta(aToB), bToA: delta(bToA) },
    },
  } as unknown as EventLogStrict;
}

describe('detectImpressionLabelChanges', () => {
  it('最初の会話で印象が「なし」のままなら、変化とみなさない', () => {
    const changes = detectImpressionLabelChanges([conversation('first', 1, 'none', 'curious')]);
    expect(changes.get('first')).toEqual({ aToB: false, bToA: true });
  });

  it('前の会話から変わった方向だけを変化とみなす', () => {
    const changes = detectImpressionLabelChanges([
      conversation('first', 1, 'none', 'curious'),
      conversation('second', 2, 'curious', 'curious'),
    ]);
    expect(changes.get('second')).toEqual({ aToB: true, bToA: false });
  });
});
