import { NextResponse } from 'next/server';
import { previewWishTime, wishPreviewInputSchema } from '@repo/shared/logic/wish';
import { previewWish } from '@/lib/conversation/run-conversation';
import { KvUnauthenticatedError } from '@/lib/db/kv-server';

/**
 * 願い事の試し見（開発用）。確率や1日1つの制限に関係なく、その場で会話を作って返す。
 * 何も保存しないので、同じ2人で何度でも試せる。AI は毎回呼ぶ。
 */
export async function POST(req: Request) {
  const parsed = wishPreviewInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'invalid_payload' }, { status: 400 });
  }
  const { participants, text, timing, weather } = parsed.data;
  const now = new Date();
  const at = previewWishTime(now, timing);
  try {
    const conversation = await previewWish({
      wish: { participants, text, scheduledAt: at.toISOString() },
      // 別の時間帯として作るときは、今の天気を使わない
      weather: at.getTime() === now.getTime() ? weather : undefined,
    });
    return NextResponse.json({ ...conversation, at: at.toISOString() });
  } catch (error) {
    if (error instanceof KvUnauthenticatedError) {
      return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
    }
    console.error('[Wishes API] Failed to preview', error);
    return NextResponse.json({ error: 'preview_failed' }, { status: 500 });
  }
}
