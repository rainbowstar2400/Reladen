'use client';

import React, { useState } from 'react';
import { X } from 'lucide-react';
import { ResidentCombobox, type ResidentOption } from '@/components/room/resident-combobox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { placeInvite, useInvites, type InviteFailure } from '@/lib/invites/use-invites';
import { readDayRollover } from '@/lib/use-settings';
import {
  findOpenInvite, hasInvitedToday, INVITE_TIMINGS, INVITE_WISH_MAX_LENGTH, type InviteTiming,
} from '@repo/shared/logic/invite';

const FAILURE_MESSAGES: Record<InviteFailure, string> = {
  invite_open: '前に誘った2人が、まだ会っていません。',
  invite_already_used: '今日はもう誘っています。',
  no_common_time: 'その時間帯は、2人とも起きている時間がありません。「いつごろ」を変えてみてください。',
  unauthenticated: 'ログインの期限が切れています。ログインし直してください。',
  error: 'うまく誘えませんでした。少し待ってから、もう一度試してください。',
};

export function InvitePanel({
  candidates,
  onClose,
  onPlaced,
}: {
  candidates: ResidentOption[];
  onClose: () => void;
  onPlaced: () => Promise<void>;
}) {
  const { data: invites = [] } = useInvites();
  const [picked, setPicked] = useState<[string | null, string | null]>([null, null]);
  const [wish, setWish] = useState('');
  const [timing, setTiming] = useState<InviteTiming>('any');
  const [sending, setSending] = useState(false);
  const [placed, setPlaced] = useState(false);
  const [dayRollover] = useState(readDayRollover);
  const [message, setMessage] = useState<string | null>(null);

  const nameOf = (id: string | null) => candidates.find((c) => c.id === id)?.name ?? '住人';
  const open = findOpenInvite(invites);
  const usedToday = hasInvitedToday(invites, new Date(), dayRollover);
  const blocked = placed || (!sending && (open || usedToday));

  const pick = (slot: 0 | 1, id: string | null) => {
    setMessage(null);
    setPicked((prev) => (slot === 0 ? [id, prev[1]] : [prev[0], id]));
  };

  const [first, second] = picked;
  const canInvite = Boolean(first && second) && wish.trim().length > 0 && !sending;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canInvite || !first || !second) return;
    setSending(true);
    setMessage(null);
    const failure = await placeInvite({ participants: [first, second], wish, timing, dayRollover });
    if (failure) {
      setMessage(FAILURE_MESSAGES[failure]);
    } else {
      setPlaced(true);
      await onPlaced();
    }
    setSending(false);
  };

  return (
    <form onSubmit={submit} aria-label="住人を誘う">
      <div className="flex items-start justify-between border-b border-black/10 p-4">
        <h2 className="text-lg font-medium">2人を誘う</h2>
        <button type="button" onClick={onClose} className="rounded-md p-1 hover:bg-black/5" aria-label="閉じる">
          <X className="h-5 w-5" />
        </button>
      </div>

      {blocked ? (
        <p className="px-5 py-8 text-center text-base leading-relaxed" aria-live="polite">
          {placed
            ? <>{nameOf(first)}と{nameOf(second)}を誘いました。<br />どんな話をするかは、会ってからのお楽しみ。</>
            : open
              ? <>{nameOf(open.participants[0])}と{nameOf(open.participants[1])}を誘っています。<br />2人が会うのを待ちましょう。</>
              : <>今日はもう誘いました。<br />{dayRollover} を過ぎたら、また誘えます。</>}
        </p>
      ) : (
        <div className="space-y-5 p-5">
          <fieldset disabled={sending}>
            <legend className="mb-2 text-sm font-medium">誰と誰を？</legend>
            <div className="flex items-center gap-3">
              {([0, 1] as const).map((slot) => (
                <React.Fragment key={slot}>
                  {slot === 1 && <span aria-hidden="true">と</span>}
                  <ResidentCombobox
                    label={`${slot + 1}人目を選ぶ`}
                    options={candidates.filter((c) => c.id !== picked[1 - slot])}
                    value={picked[slot]}
                    onChange={(id) => pick(slot, id)}
                    disabled={sending}
                  />
                </React.Fragment>
              ))}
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
              disabled={sending}
              autoComplete="off"
              placeholder="例：並んで空を見上げている"
              className="w-full rounded-[10px] border border-black/10 bg-white/70 px-3 py-2 text-base"
            />
            <p className="mt-1.5 text-xs text-slate-600">どんなふうに過ごすかは、2人しだいです。</p>
          </div>

          <div className="flex items-center gap-3">
            <span id="invite-timing" className="text-sm font-medium">いつごろ？</span>
            <Select value={timing} onValueChange={(v) => { setMessage(null); setTiming(v as InviteTiming); }} disabled={sending}>
              <SelectTrigger aria-labelledby="invite-timing" className="h-9 w-[130px] rounded-[10px] border border-black/10 bg-white/70 px-3 text-base text-slate-700">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(INVITE_TIMINGS).map(([key, { label }]) => (
                  <SelectItem key={key} value={key}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div aria-live="polite" className="min-h-[1.25rem] text-sm">{message}</div>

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
