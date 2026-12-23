import { NextResponse } from 'next/server';
import { wishInputSchema } from '@repo/shared/logic/wish';
import { KvUnauthenticatedError } from '@/lib/db/kv-server';
import { createWish, WishError } from '@/lib/wishes/wish-store';

export async function POST(req: Request) {
  const parsed = wishInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'invalid_payload' }, { status: 400 });
  }
  try {
    return NextResponse.json(await createWish(parsed.data));
  } catch (error) {
    if (error instanceof WishError) {
      return NextResponse.json({ error: error.code }, { status: error.status });
    }
    if (error instanceof KvUnauthenticatedError) {
      return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
    }
    console.error('[Wishes API] Failed to create wish', error);
    return NextResponse.json({ error: 'wish_failed' }, { status: 500 });
  }
}
