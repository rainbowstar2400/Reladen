// apps/web/app/api/consults/generate/route.ts
// 相談生成 API: キャラ情報からGPTで相談テーマを生成し、event + notification を作成

import { NextResponse } from "next/server";
import { z } from "zod";
import {
  putKV as putAny,
  getKV as getAny,
  getRawKV as getRawAny,
} from "@/lib/db/kv-server";
import { KvUnauthenticatedError } from "@/lib/db/kv-server";
import { newId } from "@/lib/newId";
import { loadSpeakingCharacter } from "@/lib/characters/load-character";
import { getTrust, loadConsultMaterial, loadPlayerNameToAskCall } from "@/lib/consults/consult-character";
import { describeNow } from "@repo/shared/logic/jst-time";
import { buildPlayerCallChoices, PLAYER_CALL_CATEGORY } from "@repo/shared/logic/player-call";
import { generateConsultTheme, generatePlayerCall } from "@/lib/gpt/call-gpt-for-consult";
import {
  buildTransitionChoices,
  CONSULT_EXPIRY_HOURS,
} from "@repo/shared/logic/consult";
import { relationTriggerEventPayloadSchema } from "@repo/shared/types/conversation";

const generateRequestSchema = z.object({
  residentId: z.string().uuid(),
  triggerId: z.string().uuid().optional(),
});

export async function POST(req: Request) {
  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = generateRequestSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_payload", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const { residentId, triggerId } = parsed.data;

  try {
    const now = new Date();

    // 関係遷移トリガーかどうか判定
    let isTransition = false;
    let triggerEvent: any = null;
    let participants: string[] = [residentId];
    let consultResidentId = residentId;
    let triggerPayload: z.infer<typeof relationTriggerEventPayloadSchema> | null = null;

    if (triggerId) {
      triggerEvent = await getRawAny<any>("events", triggerId);
      if (triggerEvent && (triggerEvent.kind !== "relation_trigger" || triggerEvent.deleted)) {
        triggerEvent = null;
      }
      if (triggerEvent) {
        const payloadParsed = relationTriggerEventPayloadSchema.safeParse(triggerEvent.payload ?? {});
        if (!payloadParsed.success) {
          return NextResponse.json(
            { error: "invalid_trigger_payload", details: payloadParsed.error.flatten() },
            { status: 422 },
          );
        }
        if (payloadParsed.data.handled) {
          return NextResponse.json({ error: "trigger_already_handled" }, { status: 409 });
        }
        isTransition = true;
        triggerPayload = payloadParsed.data;
        consultResidentId = payloadParsed.data.residentId;
        participants = [payloadParsed.data.residentId, payloadParsed.data.targetId];
      }
    }

    const resident = await getAny<any>("residents", consultResidentId);

    // 住人情報を取得
    if (!resident) {
      return NextResponse.json({ error: "resident_not_found" }, { status: 404 });
    }

    const { band: trustBand, tone: trustBandTone } = getTrust(resident);
    const character = await loadSpeakingCharacter(resident);

    let themeResult;
    let suggestedCall: string | undefined;
    let category: string;
    let seed: string;
    let playerNameToAsk: string | null = null;

    if (isTransition && triggerEvent) {
      // 関係遷移相談: 選択肢はテンプレートを使い、相談の文章だけを生成する
      const trigger = triggerPayload!.trigger;
      category = "relation_transition";
      seed = trigger;
      const theme = await generateConsultTheme({
        character,
        trustBandTone,
        material: { label: trigger === "confession" ? "好きな人に告白するか迷っている" : "恋人と別れるか迷っている" },
        isTransition: true,
        now: describeNow(now),
      });
      themeResult = { ...theme, choices: buildTransitionChoices(trigger) };
    } else if ((playerNameToAsk = await loadPlayerNameToAskCall(resident, now))) {
      // 呼び方の相談: 信頼度が高くなった住人が、なんて呼んでほしいかを聞きに来る
      category = PLAYER_CALL_CATEGORY;
      seed = "呼び方のこと";
      const { content, suggestion } = await generatePlayerCall({ character, trustBandTone, playerName: playerNameToAsk });
      suggestedCall = suggestion;
      themeResult = { title: seed, content, choices: buildPlayerCallChoices(suggestion) };
    } else {
      // 日常相談: その子に書かれていることや、最近の会話を種にする
      const material = await loadConsultMaterial(resident, now);
      category = material.category;
      seed = material.seed;
      themeResult = await generateConsultTheme({
        character,
        trustBandTone,
        material: { label: material.seed, detail: material.detail },
        now: describeNow(now),
      });
    }

    // event 作成
    const eventId = newId();
    const expiresAt = new Date(now.getTime() + CONSULT_EXPIRY_HOURS * 60 * 60 * 1000).toISOString();
    const consultPayload = {
      title: themeResult.title,
      content: themeResult.content,
      choices: themeResult.choices,
      residentId: consultResidentId,
      participants,
      triggerEventId: triggerId ?? null,
      category,
      seed,
      trustBand,
      suggestedCall,
      expiresAt,
    };

    await putAny("events", {
      id: eventId,
      kind: "consult",
      payload: consultPayload,
      updated_at: now.toISOString(),
      deleted: false,
    } as any);

    // notification 作成
    const notifId = newId();
    const snippet = themeResult.content.slice(0, 30) + (themeResult.content.length > 30 ? "…" : "");
    await putAny("notifications", {
      id: notifId,
      type: "consult",
      linked_event_id: eventId,
      thread_id: null,
      participants,
      snippet,
      occurred_at: now.toISOString(),
      status: "unread",
      priority: isTransition ? 1 : 0,
      updated_at: now.toISOString(),
    });

    // relation_trigger の handled を反映
    if (isTransition && triggerEvent && triggerPayload) {
      await putAny("events", {
        ...triggerEvent,
        payload: {
          ...triggerPayload,
          handled: true,
        },
        updated_at: now.toISOString(),
      });
    }

    return NextResponse.json({ eventId, consultPayload });
  } catch (error) {
    if (error instanceof KvUnauthenticatedError) {
      return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
    }
    console.error("[Consult Generate API] Failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
