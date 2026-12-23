// apps/web/lib/characters/load-character.ts
// 相談や覗くの文章を作るために、住人の情報と最近の会話をそろえる

import type { SpeakingCharacter } from "@repo/shared/gpt/prompts/speaking-character";
import type { SpeechProfile } from "@repo/shared/types/conversation-generation";
import { parseProfileNotes } from "@repo/shared/types/profile-notes";
import { getKV, listActiveKV } from "@/lib/db/kv-server";
import { sbServer } from "@/lib/supabase/server";

const GENDER_LABELS: Record<string, string> = { male: "男性", female: "女性" };

export const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

function toSpeechProfile(preset: any): SpeechProfile | null {
  if (!preset?.label) return null;
  const data = preset.speech_profile_data ?? {};
  return {
    label: preset.label,
    description: preset.description ?? preset.label,
    endings: strings(data.endings),
    frequentPhrases: strings(data.frequentPhrases),
    avoidedPhrases: strings(data.avoidedPhrases),
    examples: strings(data.examples),
    sampleAnswer: preset.example ?? undefined,
  };
}

export async function loadSpeakingCharacter(resident: any): Promise<SpeakingCharacter> {
  const load = (id: unknown) => (typeof id === "string" ? getKV<any>("presets", id) : null);
  const [speech, firstPerson, occupation, nicknames, residents] = await Promise.all([
    load(resident.speech_preset), load(resident.first_person), load(resident.occupation),
    listActiveKV<any>("nicknames"), listActiveKV<any>("residents"),
  ]);
  const names = new Map<string, string>(residents.map((r) => [r.id, r.name]));
  return {
    name: resident.name ?? "住人",
    gender: GENDER_LABELS[resident.gender] ?? null,
    age: resident.age,
    mbti: resident.mbti,
    occupation: occupation?.label ?? null,
    firstPerson: firstPerson?.label ?? null,
    traits: resident.traits ?? {},
    speechProfile: toSpeechProfile(speech),
    notes: parseProfileNotes(resident.profile_notes),
    calls: nicknames
      .filter((n) => n.from_id === resident.id && n.nickname && names.has(n.to_id))
      .map((n) => ({ name: names.get(n.to_id) ?? "", call: n.nickname })),
  };
}

/** その住人が関わったイベントを、新しい順に取る */
export async function loadResidentEvents(
  residentId: string,
  kind: "conversation" | "consult",
  { limit, maxAgeDays, now }: { limit: number; maxAgeDays: number; now: Date },
) {
  const { data, error } = await sbServer()
    .from("events")
    .select("*")
    .eq("kind", kind)
    .eq("deleted", false)
    .contains("payload", { participants: [residentId] })
    .gte("updated_at", new Date(now.getTime() - maxAgeDays * 24 * 60 * 60 * 1000).toISOString())
    .order("updated_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []) as any[];
}

/** 最近の会話。何か月も前のことを「最近」として扱わないよう、7日以内に限る */
export async function loadRecentConversations(residentId: string, now: Date) {
  const [events, residents] = await Promise.all([
    loadResidentEvents(residentId, "conversation", { limit: 3, maxAgeDays: 7, now }),
    listActiveKV<any>("residents"),
  ]);
  const names = new Map<string, string>(residents.map((r) => [r.id, r.name]));
  return events.map((e) => ({
    partnerName: names.get(strings(e.payload?.participants).find((id) => id !== residentId) ?? "") ?? "ほかの住人",
    topics: strings(e.payload?.meta?.memory?.topicsCovered),
    summary: typeof e.payload?.meta?.memory?.summary === "string" ? (e.payload.meta.memory.summary as string) : "",
  }));
}
