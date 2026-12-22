'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PlayerProfile } from '@/types';
import { listLocal, putLocal } from '@/lib/db-local';
import { newId } from '@/lib/newId';

const KEY = ['player_profile'];

export const PENDING_PLAYER_NAME = '_pending';

/** 初回設定が進んでいる行（完了済み → 名前入力済み → 新しい順）を優先する */
function compareProfiles(a: PlayerProfile, b: PlayerProfile): number {
  const progress = (p: PlayerProfile) =>
    (p.onboarding_completed ? 2 : 0) + (p.player_name && p.player_name !== PENDING_PLAYER_NAME ? 1 : 0);
  return progress(b) - progress(a) || new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
}

// 読み書きが並行すると「既存なし」と判断した側が別 ID の行を作ってしまうため、直列に実行する
let queue: Promise<unknown> = Promise.resolve();
function runExclusive<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task, task);
  queue = result.catch(() => undefined);
  return result;
}

/** 採用する1行を返し、重複して作られた残りの行は論理削除する */
async function resolvePlayerProfile(): Promise<PlayerProfile | null> {
  const items = await listLocal<PlayerProfile>('player_profiles');
  const [current, ...duplicates] = items.filter((item) => !item.deleted).sort(compareProfiles);
  const now = new Date().toISOString();
  for (const duplicate of duplicates) {
    await putLocal<PlayerProfile>('player_profiles', { ...duplicate, deleted: true, updated_at: now });
  }
  return current ?? null;
}

export function fetchPlayerProfile(): Promise<PlayerProfile | null> {
  return runExclusive(resolvePlayerProfile);
}

export function upsertPlayerProfile(
  input: Partial<PlayerProfile> & { player_name: string },
): Promise<PlayerProfile> {
  return runExclusive(async () => {
    const existing = await resolvePlayerProfile();
    const record: PlayerProfile = {
      onboarding_completed: false,
      ...existing,
      ...input,
      id: input.id ?? existing?.id ?? newId(),
      updated_at: new Date().toISOString(),
      deleted: false,
    };
    await putLocal<PlayerProfile>('player_profiles', record);
    return record;
  });
}

export function usePlayerProfile() {
  return useQuery({
    queryKey: KEY,
    queryFn: fetchPlayerProfile,
  });
}

export function useUpsertPlayerProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: upsertPlayerProfile,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: KEY });
    },
  });
}
