'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { listLocal } from '@/lib/db-local';
import { listWishes, type WishInput, type WishPreviewInput } from '@repo/shared/logic/wish';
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

export type WishPreview = { topic?: string; lines: { speaker: string; text: string }[]; systemLine: string; at: string };

/** 試し見（開発用）。何も保存しない */
export async function previewWish(input: WishPreviewInput): Promise<WishPreview | null> {
  try {
    const res = await fetch('/api/wishes/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(input),
    });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

const TEST_MODE_KEY = 'reladen:wish-test';

/** 試し見を使えるようにするか。/wishes?test=1 で有効、?test=0 で無効になり、端末に覚えておく */
export function useWishTestMode(): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    try {
      const param = new URLSearchParams(window.location.search).get('test');
      if (param === '1' || param === '0') localStorage.setItem(TEST_MODE_KEY, param);
      setEnabled(localStorage.getItem(TEST_MODE_KEY) === '1');
    } catch {
      // 使えない環境では無効のまま
    }
  }, []);
  return enabled;
}
