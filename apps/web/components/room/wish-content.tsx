'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { useRouter } from 'next/navigation';
import { LogDetailPanelContent, type LogDetail } from '@/components/logs/log-detail-panel';
import { ResidentCombobox } from '@/components/room/resident-combobox';
import { useDeskTransition } from '@/components/room/room-transition-context';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { fetchEventById } from '@/lib/data/notifications';
import { replaceResidentIds, useResidentNameMap, useResidents } from '@/lib/data/residents';
import { useWorldWeather } from '@/lib/data/use-world-weather';
import { useSync } from '@/lib/sync/use-sync';
import { readDayRollover } from '@/lib/use-settings';
import { parseSystemLine } from '@/lib/utils/parse-system-line';
import { previewWish, useWishes, useWishTestMode, writeWish, type WishFailure } from '@/lib/wishes/use-wishes';
import {
  hasWishedToday, WISH_MAX_LENGTH, WISH_TIMINGS, wishOutcome, type Wish, type WishTiming,
} from '@repo/shared/logic/wish';
import type { ConversationEventPayload, EventLogStrict } from '@repo/shared/types/conversation';

const FAILURE_MESSAGES: Record<WishFailure, string> = {
  wish_open: '前の願い事の結果が、まだ出ていません。',
  wish_already_used: '今日の願い事は、もう書いてあります。',
  no_common_time: 'その時間帯は、2人とも起きている時間がありません。「いつごろ」を変えてみてください。',
  unauthenticated: 'ログインの期限が切れています。ログインし直してください。',
  error: 'うまく書けませんでした。少し待ってから、もう一度試してください。',
};

function formatDay(iso: string) {
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

type Conversation = Pick<ConversationEventPayload, 'topic' | 'lines'> & { systemLine?: string };

function toLogDetail(id: string, conversation: Conversation, iso: string, names: Record<string, string>): LogDetail {
  const nameOf = (value: string) => names[value] ?? replaceResidentIds(value, names);
  const at = new Date(iso);
  return {
    id,
    title: conversation.topic ?? '2人が話している。',
    date: at.toLocaleDateString('ja-JP'),
    weekday: new Intl.DateTimeFormat('ja-JP', { weekday: 'short' }).format(at),
    time: at.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' }),
    lines: conversation.lines.map((line) => ({
      speaker: nameOf(line.speaker),
      text: replaceResidentIds(line.text, names),
    })),
    system: conversation.systemLine ? parseSystemLine(conversation.systemLine, names) : [],
  };
}

async function loadLogDetail(id: string, names: Record<string, string>): Promise<LogDetail | null> {
  const event = (await fetchEventById(id)) as EventLogStrict | null;
  if (event?.kind !== 'conversation') return null;
  return toLogDetail(id, event.payload as ConversationEventPayload, event.updated_at, names);
}

export function WishContent() {
  const router = useRouter();
  const deskTransition = useDeskTransition();
  const { syncNow } = useSync();
  const { data: residents = [] } = useResidents();
  const nameMap = useResidentNameMap();
  const { data: wishes = [] } = useWishes();
  const { data: weather } = useWorldWeather();
  const testMode = useWishTestMode();

  const [picked, setPicked] = useState<[string | null, string | null]>([null, null]);
  const [text, setText] = useState('');
  const [timing, setTiming] = useState<WishTiming>('any');
  const [busy, setBusy] = useState<'writing' | 'previewing' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [dayRollover] = useState(readDayRollover);
  const [now, setNow] = useState(() => new Date());
  const [log, setLog] = useState<LogDetail | null>(null);
  const [overlayRoot, setOverlayRoot] = useState<HTMLElement | null>(null);

  useEffect(() => {
    setOverlayRoot(document.getElementById('desk-panel-overlay'));
    // 開いたままでも、結果が出たら表示を切り替える
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const options = residents.map((r) => ({ id: r.id, name: r.name ?? '住人', yomigana: r.yomigana }));
  const waiting = wishes.some((w) => wishOutcome(w, now) === 'waiting');
  const usedToday = hasWishedToday(wishes, now, dayRollover);
  const [first, second] = picked;
  const filled = Boolean(first && second) && text.trim().length > 0 && !busy;
  const blocked = busy !== 'writing' && (waiting || usedToday);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!filled || blocked || !first || !second) return;
    setBusy('writing');
    setMessage(null);
    const failure = await writeWish({ participants: [first, second], text, timing, dayRollover });
    if (failure) {
      setMessage(FAILURE_MESSAGES[failure]);
    } else {
      await syncNow();
      setPicked([null, null]);
      setText('');
      setTiming('any');
    }
    setNow(new Date());
    setBusy(null);
  };

  const preview = async () => {
    if (!filled || !first || !second) return;
    setBusy('previewing');
    setMessage(null);
    const result = await previewWish({
      participants: [first, second], text, timing, weather: weather?.current.kind,
    });
    if (result) setLog(toLogDetail('preview', result, result.at, nameMap));
    else setMessage('試し見に失敗しました。もう一度試してください。');
    setBusy(null);
  };

  const goHome = () => {
    const delay = deskTransition?.beginDeskTransition('home') ?? 0;
    window.setTimeout(() => router.push('/home'), delay);
  };

  const renderResult = (wish: Wish) => {
    switch (wishOutcome(wish, now)) {
      case 'happened':
        return (
          <button
            type="button"
            className="underline underline-offset-4 hover:text-white"
            onClick={async () => {
              if (wish.conversationId) setLog(await loadLogDetail(wish.conversationId, nameMap));
            }}
          >
            会話を見る
          </button>
        );
      case 'nothing':
        return '今回は、特になにもなかったみたい';
      default:
        return '結果はまだわからない';
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">願い事</h1>
        <Button variant="outline" className="h-10 rounded-xl text-sm" onClick={goHome}>
          ホームに戻る
        </Button>
      </div>

      {blocked && (
        <p className="rounded-2xl border border-white/55 bg-white/20 px-5 py-4 text-base" aria-live="polite">
          {waiting ? '結果が出るまで、次の願い事は書けません。' : `${dayRollover} を過ぎたら、次の願い事を書けます。`}
        </p>
      )}

      {(!blocked || testMode) && (
        <form
          onSubmit={submit}
          aria-label="願い事を書く"
          className="space-y-3 rounded-2xl border border-white/55 bg-white/20 p-5"
        >
          <div className="flex items-center gap-3">
            {([0, 1] as const).map((slot) => (
              <React.Fragment key={slot}>
                <ResidentCombobox
                  label={slot === 0 ? '誰' : '誰か'}
                  options={options.filter((o) => o.id !== picked[1 - slot])}
                  value={picked[slot]}
                  onChange={(id) => {
                    setMessage(null);
                    setPicked((prev) => (slot === 0 ? [id, prev[1]] : [prev[0], id]));
                  }}
                  disabled={busy !== null}
                />
                <span>{slot === 0 ? 'と' : 'に'}</span>
              </React.Fragment>
            ))}
          </div>
          <input
            aria-label="してほしいこと"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={WISH_MAX_LENGTH}
            disabled={busy !== null}
            autoComplete="off"
            placeholder="こうしてほしい"
            className="w-full rounded-[10px] border border-black/10 bg-white/70 px-3 py-2 text-base text-slate-700 placeholder:text-slate-500"
          />
          <div className="flex items-center gap-3">
            <span id="wish-timing" className="text-sm">いつごろ</span>
            <Select value={timing} onValueChange={(v) => { setMessage(null); setTiming(v as WishTiming); }} disabled={busy !== null}>
              <SelectTrigger
                aria-labelledby="wish-timing"
                className="h-10 w-[130px] rounded-[10px] border border-black/10 bg-white/70 px-3 text-base text-slate-700"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(WISH_TIMINGS).map(([key, { label }]) => (
                  <SelectItem key={key} value={key}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="flex-1 text-right text-sm" aria-live="polite">
              {busy === 'previewing' ? '会話を作っています…' : message}
            </span>
            {testMode && (
              <button
                type="button"
                disabled={!filled}
                onClick={preview}
                className="rounded-[10px] border border-white/60 px-4 py-1.5 text-base text-white/90 transition enabled:hover:bg-white/15 disabled:opacity-50"
              >
                試しに見る
              </button>
            )}
            <button
              type="submit"
              disabled={!filled || blocked}
              className="rounded-[10px] border border-black/10 bg-white/75 px-6 py-1.5 text-base font-medium text-slate-700 transition enabled:hover:bg-white/90 disabled:opacity-50"
            >
              書いておく
            </button>
          </div>
          <p className="text-sm text-white/75">起こるかもしれないし、起こらないかもしれません。</p>
          {testMode && (
            <p className="text-sm text-white/75">
              「試しに見る」は開発用です。起きたときの会話をその場で作り、何も保存しません。
            </p>
          )}
        </form>
      )}

      <ul className="space-y-3" aria-label="これまでの願い事">
        {wishes.map((wish) => (
          <li
            key={wish.id}
            className="grid grid-cols-[3.5rem_1fr] gap-y-1 rounded-2xl border border-white/55 bg-white/25 px-5 py-3"
          >
            <span className="text-sm leading-6 text-white/70">{formatDay(wish.wishedAt)}</span>
            <span className="text-base">{wish.names[0]}と{wish.names[1]}に　{wish.text}</span>
            <span className="col-start-2 text-sm text-white/80">{renderResult(wish)}</span>
          </li>
        ))}
      </ul>

      {overlayRoot && createPortal(
        <AnimatePresence>
          {log && (
            <>
              <motion.div
                key="wish-log-backdrop"
                className="pointer-events-auto absolute inset-0 z-20 rounded-[28px] bg-white/10 backdrop-blur-[6px]"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setLog(null)}
              />
              <motion.aside
                key="wish-log"
                initial={{ x: '100%' }}
                animate={{ x: '-16px' }}
                exit={{ x: '100%' }}
                transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }}
                className="pointer-events-auto absolute inset-y-16 right-6 z-30 w-full max-w-[520px] rounded-[24px] border border-white/70 bg-white/45 text-base text-slate-700 shadow-[0_18px_40px_rgba(6,18,32,0.18)] backdrop-blur-md [&_*]:text-slate-700 [&_.text-muted-foreground]:!text-slate-500"
              >
                <LogDetailPanelContent data={log} onClose={() => setLog(null)} />
              </motion.aside>
            </>
          )}
        </AnimatePresence>,
        overlayRoot,
      )}
    </div>
  );
}
