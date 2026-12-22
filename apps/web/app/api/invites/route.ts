import { NextResponse } from 'next/server';
import { inviteInputSchema } from '@repo/shared/logic/invite';
import { KvUnauthenticatedError } from '@/lib/db/kv-server';
import { createInvite, InviteError } from '@/lib/invites/invite-store';

export async function POST(req: Request) {
  const parsed = inviteInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'invalid_payload' }, { status: 400 });
  }
  try {
    return NextResponse.json(await createInvite(parsed.data));
  } catch (error) {
    if (error instanceof InviteError) {
      return NextResponse.json({ error: error.code }, { status: error.status });
    }
    if (error instanceof KvUnauthenticatedError) {
      return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
    }
    console.error('[Invites API] Failed to create invite', error);
    return NextResponse.json({ error: 'invite_failed' }, { status: 500 });
  }
}
