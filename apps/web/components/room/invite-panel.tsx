'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import { listLocal } from '@/lib/db-local';
import { inviteConversation, type InviteResult } from '@/lib/scheduler/conversation-scheduler';
import { readDayRollover } from '@/lib/use-settings';
import { hasInvitedToday, INVITE_WISH_MAX_LENGTH } from '@repo/shared/logic/invite';
import type { WeatherKind } from '@repo/shared/types';
import type { EventLogStrict } from '@repo/shared/types/conversation';

export type InviteCandidate = { id: string; name: string; sleeping: boolean };

const FAILURE_MESSAGES: Record<
  Exclude<Extract<InviteResult, { status: 'failed' }>['reason'], 'already_used'>,
  string
> = {
  sleeping: 'どちらかが眠ってしまったようです。相手を選び直してください。',
  unauthenticated: 'ログインの期限が切れています。ログインし直してください。',
  error: 'うまく誘えませんでした。少し待ってから、もう一度試してください。',
};

export function InvitePanel({
  candidates,
  weather,
  conditionLabel,
  onClose,
  onStarted,
}: {
  candidates: InviteCandidate[];
  weather?: WeatherKind;
  /** 今の時刻と天気。書く内容の手がかりとして見せる */
  conditionLabel: string;
  onClose: () => void;
  onStarted: (eventId: string) => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [wish, setWish] = useState('');
  const [usedToday, setUsedToday] = useState(false);
  const [pending, setPending] = useState(false);
  const [dayRollover] = useState(readDayRollover);
  const [message, setMessage] = useState<string | null>(null);
  // 待っている間に閉じられたら、できた会話を勝手に開かない（会話の一覧には届く）
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    listLocal<EventLogStrict>('events')
      .then((events) => {
        if (mounted.current) setUsedToday(hasInvitedToday(events, new Date(), readDayRollover()));
      })
      .catch(() => { /* 使用済みかどうかはサーバーでも確かめる */ });
    return () => {
      mounted.current = false;
    };
  }, []);

  const toggle = (id: string) => {
    setMessage(null);
    setPicked((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length < 2 ? [...prev, id] : prev,
    );
  };

  const nameOf = (id: string) => candidates.find((c) => c.id === id)?.name ?? '住人';
  const canInvite = picked.length === 2 && wish.trim().length > 0 && !pending && !usedToday;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canInvite) return;
    setPending(true);
    setMessage(null);
    const result = await inviteConversation({
      participants: [picked[0], picked[1]],
      invite: { wish: wish.trim(), weather, dayRollover },
    });
    if (!mounted.current) return;
    if (result.status === 'started') {
      onStarted(result.eventId);
      return;
    }
    setPending(false);
    if (result.reason === 'already_used') setUsedToday(true);
    else setMessage(FAILURE_MESSAGES[result.reason]);
  };

  return (
    <form onSubmit={submit} aria-label="住人を誘う">
      <div className="flex items-start justify-between border-b border-black/10 p-4">
        <div>
          <h2 className="text-lg font-medium">2人を誘う</h2>
          <p className="text-sm text-slate-600">{conditionLabel}</p>
        </div>
        <button type="button" onClick={onClose} className="rounded-md p-1 hover:bg-black/5" aria-label="閉じる">
          <X className="h-5 w-5" />
        </button>
      </div>

      {usedToday ? (
        <p className="px-5 py-8 text-center text-base">
          今日はもう誘いました。<br />{dayRollover} を過ぎたら、また誘えます。
        </p>
      ) : (
        <div className="space-y-5 p-5">
          <fieldset disabled={pending}>
            <legend className="mb-2 text-sm font-medium">誰と誰を？</legend>
            <div className="desk-panel-scroll flex max-h-[22vh] flex-wrap gap-3 overflow-y-auto p-1">
              {candidates.map((c) => {
                const selected = picked.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={selected}
                    disabled={!selected && (c.sleeping || picked.length === 2)}
                    onClick={() => toggle(c.id)}
                    className={
                      'rounded-full border px-4 py-1.5 text-base transition disabled:opacity-40 ' +
                      (selected
                        ? 'border-white bg-white/85 font-medium shadow-[0_0_0_2px_rgba(255,255,255,0.95),0_6px_14px_rgba(6,18,32,0.18)]'
                        : 'border-black/15 bg-white/45 hover:bg-white/70')
                    }
                  >
                    {selected && <Check className="mr-1 inline h-4 w-4 align-[-2px]" aria-hidden="true" />}
                    {c.name}
                    {c.sleeping && <span className="ml-1 text-xs">（就寝中）</span>}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div>
            <label htmlFor="invite-wish" className="mb-2 block text-sm font-medium">
              2人が何をしているところを見たい？
            </label>
            <input
              id="invite-wish"
              value={wish}
              onChange={(e) => setWish(e.target.value)}
              maxLength={INVITE_WISH_MAX_LENGTH}
              disabled={pending}
              autoComplete="off"
              placeholder="例：並んで空を見上げている"
              className="w-full rounded-[10px] border border-black/10 bg-white/70 px-3 py-2 text-base"
            />
            <p className="mt-1.5 text-xs text-slate-600">どんなふうに過ごすかは、2人しだいです。</p>
          </div>

          <div aria-live="polite" className="min-h-[1.25rem] text-sm">
            {pending
              ? `${nameOf(picked[0])}と${nameOf(picked[1])}に声をかけています…`
              : message}
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-slate-600">誘えるのは1日1回です</span>
            <button
              type="submit"
              disabled={!canInvite}
              className="rounded-[10px] border border-black/10 bg-white/75 px-6 py-1.5 text-base font-medium transition enabled:hover:-translate-y-0.5 enabled:hover:bg-white/90 disabled:opacity-40"
            >
              誘う
            </button>
          </div>
        </div>
      )}
    </form>
  );
}
