'use client';

import { useQuery } from '@tanstack/react-query';
import { listLocal } from '@/lib/db-local';
import { listInvites, type InviteInput } from '@repo/shared/logic/invite';
import type { EventLogStrict } from '@repo/shared/types/conversation';

/** 誘いの一覧。['events'] 配下なので、同期のたびに取り直される */
export function useInvites() {
  return useQuery({
    queryKey: ['events', 'invites'],
    queryFn: async () => listInvites(await listLocal<EventLogStrict>('events')),
  });
}

export type InviteFailure =
  | 'invite_open' | 'invite_already_used' | 'no_common_time' | 'unauthenticated' | 'error';

/** 誘いを置く。置けたら null、置けなければ理由を返す */
export async function placeInvite(input: InviteInput): Promise<InviteFailure | null> {
  try {
    const res = await fetch('/api/invites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(input),
    });
    if (res.ok) return null;
    const { error } = await res.json();
    const known = ['invite_open', 'invite_already_used', 'no_common_time', 'unauthenticated'] as const;
    return known.find((reason) => reason === error) ?? 'error';
  } catch {
    return 'error';
  }
}
