import { NextResponse } from 'next/server';
import { z } from 'zod';
import { weatherKindEnum } from '@repo/shared/types';
import { WishError, runWish } from '@/lib/wishes/wish-store';
import { ConversationStartError, runConversationFromApi } from '@/lib/conversation/run-conversation';
import { KvUnauthenticatedError } from '@/lib/db/kv-server';

const startConversationSchema = z.union([
  z.object({
    threadId: z.string().uuid(),
  }).strict(),
  z.object({
    participants: z.tuple([z.string().uuid(), z.string().uuid()]),
  }).strict(),
  z.object({
    wishId: z.string().uuid(),
    weather: weatherKindEnum.optional(),
  }).strict(),
]);

export async function POST(req: Request) {
  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }

  const parsed = startConversationSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'invalid_payload', details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  try {
    const input = parsed.data;
    const { eventId, threadId: ensuredThreadId } = "wishId" in input
      ? await runWish(input.wishId, (wish) => runConversationFromApi({ wish, weather: input.weather }))
      : await runConversationFromApi(input);

    return NextResponse.json({ eventId, threadId: ensuredThreadId });
  } catch (error) {
    // 別のタブが先に作ったなど、よくある行き違い
    if (error instanceof WishError) {
      return NextResponse.json({ error: error.code }, { status: error.status });
    }

    const err = error as any;

    console.error('[Conversations API] Failed to run conversation', {
      name: err?.name,
      message: err?.message,
      stack: err?.stack,
    });

    if (error instanceof KvUnauthenticatedError) {
      return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
    }
    if (error instanceof ConversationStartError) {
      return NextResponse.json({ error: error.code }, { status: error.status });
    }

    return NextResponse.json(
      {
        error: 'conversation_failed',
        name: err?.name ?? 'UnknownError',
        message: err?.message ?? 'Unknown error',
      },
      { status: 500 },
    );
  }
}
