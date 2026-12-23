// apps/web/app/api/peeks/route.ts
// 覗く機能 API: 住人の「今の様子」を GPT で生成

import { NextResponse } from "next/server";
import { z } from "zod";
import { describeNow } from "@repo/shared/logic/jst-time";
import { loadRecentConversations, loadSpeakingCharacter, strings } from "@/lib/characters/load-character";
import { getKV, KvUnauthenticatedError } from "@/lib/db/kv-server";
import { callGptForPeek } from "@/lib/gpt/call-gpt-for-peek";

const peekRequestSchema = z.object({
  residentId: z.string().uuid(),
  /** 就寝中か。就寝時刻は端末側で決めているため、端末から受け取る */
  asleep: z.boolean().optional(),
  weather: z.string().optional(),
});

export async function POST(req: Request) {
  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = peekRequestSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_payload", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const { residentId, asleep, weather } = parsed.data;

  try {
    const resident = await getKV<any>("residents", residentId);
    if (!resident || resident.deleted) {
      return NextResponse.json({ error: "resident_not_found" }, { status: 404 });
    }

    const now = new Date();
    const [character, recentConversations] = await Promise.all([
      loadSpeakingCharacter(resident),
      loadRecentConversations(residentId, now),
    ]);
    const result = await callGptForPeek({
      character,
      interests: strings(resident.interests),
      now: describeNow(now),
      weather,
      asleep: asleep ?? false,
      recentConversations,
    });

    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof KvUnauthenticatedError) {
      return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
    }
    console.error("[Peek API] Failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
