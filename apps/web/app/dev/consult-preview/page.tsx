'use client';

import { useEffect, useState } from 'react';
import { listLocal } from '@/lib/db-local';
import type { Resident } from '@/types';

type Choice = { id: string; label: string; favorability?: string; input?: boolean };

type Variant = {
  quality: string;
  title: string;
  content: string;
  choices: Choice[];
  suggestion?: string;
  reply?: string;
  picked?: string;
};

/** 答えたあとにだけ見せる、裏で決めてあった響き方 */
const FEELINGS: Record<string, string> = { positive: '（嬉しい）', neutral: '（まあまあ）', negative: '（違う…）' };

async function request(body: unknown) {
  const res = await fetch('/api/consults/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

/** 相談の試し見（開発用）。何も保存しない */
export default function ConsultPreviewPage() {
  const [residents, setResidents] = useState<Resident[]>([]);
  const [residentId, setResidentId] = useState('');
  const [seed, setSeed] = useState('');
  const [variants, setVariants] = useState<Variant[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    void listLocal<Resident>('residents').then((rows) => {
      const active = rows.filter((r) => !r.deleted);
      setResidents(active);
      setResidentId(active[0]?.id ?? '');
    });
  }, []);

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setMessage('');
    try {
      await task();
    } catch {
      setMessage('失敗しました。もう一度試してください。');
    }
    setBusy(false);
  };

  const preview = (playerCall = false) => run(async () => {
    const result = await request({ residentId, playerCall });
    setSeed(result.seed);
    setVariants(result.variants);
  });

  const answer = (variant: Variant, choice: Choice) => run(async () => {
    // 呼び方の相談だけ、決まった呼び方も渡す
    let decidedCall: string | null | undefined;
    let label = choice.label;
    if (variant.suggestion) {
      decidedCall = choice.id === 'keep' ? null : variant.suggestion;
      if (choice.input) {
        decidedCall = window.prompt('呼んでほしい呼び方')?.trim().slice(0, 20);
        if (!decidedCall) return;
        label = `「${decidedCall}」って呼んでほしい`;
      }
    }
    const { reply } = await request({
      residentId, answer: { quality: variant.quality, content: variant.content, choice: label, favorability: choice.favorability, decidedCall },
    });
    setVariants((rows) => rows.map((v) => (v.quality === variant.quality ? { ...v, reply, picked: choice.label } : v)));
  });

  return (
    <main className="mx-auto min-h-screen max-w-4xl space-y-4 bg-white p-6 text-slate-800">
      <h1 className="text-xl font-bold">相談の試し見（開発用・保存しません）</h1>
      <div className="flex items-center gap-3">
        <select
          aria-label="住人"
          className="rounded border border-slate-300 bg-white px-3 py-2"
          value={residentId}
          disabled={busy}
          onChange={(e) => { setResidentId(e.target.value); setVariants([]); setSeed(''); }}
        >
          {residents.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        <button
          type="button"
          className="rounded bg-slate-800 px-4 py-2 text-white disabled:opacity-50"
          disabled={busy || !residentId}
          onClick={() => preview()}
        >
          {busy ? '生成中…' : '試しに見る'}
        </button>
        <button
          type="button"
          className="rounded border border-slate-400 px-4 py-2 disabled:opacity-50"
          disabled={busy || !residentId}
          onClick={() => preview(true)}
        >
          呼び方の相談を見る
        </button>
        {message && <p className="text-red-600">{message}</p>}
      </div>
      {seed && <p className="text-sm text-slate-500">話の種: {seed}</p>}
      <div className="grid gap-4 md:grid-cols-2">
        {variants.map((v) => (
          <section key={v.quality} className="space-y-3 rounded border border-slate-300 p-4">
            <p className="text-xs text-slate-500">{v.quality === 'light' ? 'A（今のモデル）' : 'B（会話と同じモデル）'}</p>
            <h2 className="font-bold">{v.title}</h2>
            <p>{v.content}</p>
            <div className="space-y-2">
              {v.choices.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  disabled={busy}
                  onClick={() => answer(v, c)}
                  className={`block w-full rounded border px-3 py-2 text-left disabled:opacity-60 ${v.picked === c.label ? 'border-slate-800 bg-slate-100' : 'border-slate-300'}`}
                >
                  {c.label}
                  {v.picked && c.favorability && <span className="ml-2 text-xs text-slate-500">{FEELINGS[c.favorability]}</span>}
                </button>
              ))}
            </div>
            {v.reply && <p className="border-t border-slate-200 pt-3">{v.reply}</p>}
          </section>
        ))}
      </div>
    </main>
  );
}
