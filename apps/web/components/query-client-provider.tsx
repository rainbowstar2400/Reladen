'use client';

import { ReactNode, useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider as Provider } from '@tanstack/react-query';
import dynamic from 'next/dynamic';
import { SYNCED_EVENT } from '@/lib/sync/use-sync';

const ReactQueryDevtools =
  process.env.NODE_ENV === 'development'
    ? dynamic<any>(() =>
        import('@tanstack/react-query-devtools').then((m) => m.ReactQueryDevtools),
      )
    : () => null;

const SYNCED_QUERY_KEYS = [
  'player_profile', 'residents', 'relations', 'feelings', 'nicknames',
  'presets', 'events', 'notifications', 'world_weather',
];

export function QueryClientProvider({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 1000 * 30,
            refetchOnWindowFocus: false,
            retry: 3,
            retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 30000),
          },
        },
      })
  );

  // 同期で IndexedDB が更新されても React Query は気付けないため、表示中のクエリを取り直す
  useEffect(() => {
    const onSynced = () => {
      for (const key of SYNCED_QUERY_KEYS) void client.invalidateQueries({ queryKey: [key] });
    };
    window.addEventListener(SYNCED_EVENT, onSynced);
    return () => window.removeEventListener(SYNCED_EVENT, onSynced);
  }, [client]);

  return (
    <Provider client={client}>
      {children}
      <ReactQueryDevtools initialIsOpen={false} position="bottom" />
    </Provider>
  );
}
