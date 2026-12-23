import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getTrust, loadConsultCharacter, loadConsultMaterial, loadPlayerName } from '@/lib/consults/consult-character';
import { TRUST_BAND_TONE } from '@repo/shared/logic/consult';
import { buildPlayerCallChoices } from '@repo/shared/logic/player-call';
import { PLAYER_CALL_MAX_LENGTH } from '@repo/shared/types/profile-notes';
import { getKV, KvUnauthenticatedError } from '@/lib/db/kv-server';
import { CONSULT_QUALITIES, generateConsultReply, generateConsultTheme, generatePlayerCall } from '@/lib/gpt/call-gpt-for-consult';

const bodySchema = z.object({
  residentId: z.string().uuid(),
  /** 信頼度に関係なく、呼び方の相談を作る */
  playerCall: z.boolean().optional(),
  /** あれば、その返事を作る。なければ相談を作る */
  answer: z.object({
    quality: z.enum(CONSULT_QUALITIES),
    content: z.string().min(1).max(300),
    choice: z.string().min(1).max(100),
    favorability: z.enum(['positive', 'neutral', 'negative']).optional(),
    /** 呼び方の相談のとき。決まった呼び方（今のままなら null） */
    decidedCall: z.string().max(PLAYER_CALL_MAX_LENGTH).nullable().optional(),
  }).optional(),
});

/** 相談の試し見（開発用）。同じ話の種で、使うモデルごとの違いを見比べる。何も保存しない */
export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'invalid_payload' }, { status: 400 });
  const { residentId, answer, playerCall } = parsed.data;
  try {
    const resident = await getKV<Record<string, unknown>>('residents', residentId);
    if (!resident) return NextResponse.json({ error: 'resident_not_found' }, { status: 404 });
    const character = await loadConsultCharacter(resident);
    const trustBandTone = getTrust(resident).tone;
    if (answer) {
      return NextResponse.json(await generateConsultReply({
        character, trustBandTone, consultContent: answer.content, selectedChoiceLabel: answer.choice,
        favorability: answer.favorability,
        decidedCall: answer.decidedCall,
      }, answer.quality));
    }
    if (playerCall) {
      const playerName = await loadPlayerName();
      if (!playerName) return NextResponse.json({ error: 'player_name_required' }, { status: 409 });
      const variants = await Promise.all(CONSULT_QUALITIES.map(async (quality) => {
        const { content, suggestion } = await generatePlayerCall({ character, trustBandTone: TRUST_BAND_TONE.intimate, playerName }, quality);
        return { quality, title: '呼び方のこと', content, suggestion, choices: buildPlayerCallChoices(suggestion) };
      }));
      return NextResponse.json({ seed: '呼び方のこと', variants });
    }
    const material = await loadConsultMaterial(resident);
    const variants = await Promise.all(CONSULT_QUALITIES.map(async (quality) => ({
      quality,
      ...await generateConsultTheme({
        character, trustBandTone, material: { label: material.seed, detail: material.detail },
      }, quality),
    })));
    return NextResponse.json({ seed: material.seed, variants });
  } catch (error) {
    if (error instanceof KvUnauthenticatedError) {
      return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
    }
    console.error('[Consults API] Failed to preview', error);
    return NextResponse.json({ error: 'preview_failed' }, { status: 500 });
  }
}
