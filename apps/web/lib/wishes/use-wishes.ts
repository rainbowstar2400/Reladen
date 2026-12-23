'use client';

import { useQuery } from '@tanstack/react-query';
import { listLocal } from '@/lib/db-local';
import { listWishes, type WishInput } from '@repo/shared/logic/wish';
import type { EventLogStrict } from '@repo/shared/types/conversation';

/** 願い事の一覧（新しい順）。['events'] 配下なので、同期のたびに取り直される */
export function useWishes() {
  return useQuery({
    queryKey: ['events', 'wishes'],
    queryFn: async () => listWishes(await listLocal<EventLogStrict>('events')),
  });
}

const FAILURES = ['wish_open', 'wish_already_used', 'no_common_time', 'unauthenticated'] as const;
export type WishFailure = (typeof FAILURES)[number] | 'error';

/** 願い事を書く。書けたら null、書けなければ理由を返す */
export async function writeWish(input: WishInput): Promise<WishFailure | null> {
  try {
    const res = await fetch('/api/wishes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(input),
    });
    if (res.ok) return null;
    const { error } = await res.json();
    return FAILURES.find((reason) => reason === error) ?? 'error';
  } catch {
    return 'error';
  }
}
