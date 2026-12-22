export const runtime = 'nodejs';

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { generateWeatherComment } from '@/lib/weather/generate-weather-comment';
import type { Resident } from '@/types';
import type { WeatherKind } from '@repo/shared/types';
import { getUserOrThrow } from '@/lib/supabase/get-user';
import { getKV } from '@/lib/db/kv-server';

const payloadSchema = z.object({
  resident: z.any(), // 軽いバリデーション。詳細は generateWeatherComment に委譲
  weatherKind: z.string(),
  now: z.string().datetime(),
});

/** 住人が持つプリセット ID を、AI に渡せる名前に直す。取得できなければ未設定として扱う */
async function resolvePresetLabel(id: unknown): Promise<string | undefined> {
  if (!z.string().uuid().safeParse(id).success) return undefined;
  try {
    const preset = await getKV<{ label?: string }>('presets', id as string);
    return preset?.label;
  } catch (error) {
    console.warn('[weather/comment] failed to load preset', error);
    return undefined;
  }
}

export async function POST(req: Request) {
  try {
    await getUserOrThrow();

    const body = await req.json();
    const parsed = payloadSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'invalid_payload' }, { status: 400 });
    }

    const { resident, weatherKind, now } = parsed.data;
    const [speechPreset, firstPerson] = await Promise.all([
      resolvePresetLabel(resident?.speechPreset ?? resident?.speech_preset),
      resolvePresetLabel(resident?.firstPerson ?? resident?.first_person),
    ]);
    const text = await generateWeatherComment({
      resident: { ...resident, speechPreset, firstPerson } as Resident,
      weatherKind: weatherKind as WeatherKind,
      now: new Date(now),
    });

    if (!text) return NextResponse.json({ error: 'generation_failed' }, { status: 500 });

    return NextResponse.json({ text });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message === 'No authenticated user found' || message.startsWith('Failed to get user:')) {
      return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
    }
    console.error('[weather/comment] failed', error);
    return NextResponse.json({ error: 'internal_error' }, { status: 500 });
  }
}
