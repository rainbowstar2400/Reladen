// apps/web/lib/consults/consult-character.ts
// 相談の文章を作るために、住人の情報と話の種をそろえる

import type { ConsultCharacter } from "@repo/shared/gpt/prompts/consult-prompt";
import {
  getTrustBand,
  pickCategoryAndSeed,
  pickConsultMaterial,
  TRUST_BAND_TONE,
  type ConsultMaterial,
} from "@repo/shared/logic/consult";
import type { SpeechProfile } from "@repo/shared/types/conversation-generation";
import { parseProfileNotes } from "@repo/shared/types/profile-notes";
import { getKV, listActiveKV } from "@/lib/db/kv-server";
import { sbServer } from "@/lib/supabase/server";

const GENDER_LABELS: Record<string, string> = { male: "男性", female: "女性" };

const strings = (value: unknown): string[] =>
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

export async function loadConsultCharacter(resident: any): Promise<ConsultCharacter> {
  const load = (id: unknown) => (typeof id === "string" ? getKV<any>("presets", id) : null);
  const [speech, firstPerson, occupation] = await Promise.all([
    load(resident.speech_preset), load(resident.first_person), load(resident.occupation),
  ]);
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
  };
}

export function getTrust(resident: any) {
  const trust: number = resident.trustToPlayer ?? resident.trust_to_player ?? 50;
  const band = getTrustBand(trust);
  return { trust, band, tone: TRUST_BAND_TONE[band] };
}

/** その子の話の種を選ぶ。その子の情報も最近の会話もなければ、決まった一覧から選ぶ */
export async function loadConsultMaterial(resident: any): Promise<ConsultMaterial> {
  const loadEvents = async (kind: "conversation" | "consult", limit: number) => {
    const { data, error } = await sbServer()
      .from("events")
      .select("*")
      .eq("kind", kind)
      .eq("deleted", false)
      .contains("payload", { participants: [resident.id] })
      .order("updated_at", { ascending: false })
      .limit(limit);
    if (error) throw error;
    return (data ?? []) as any[];
  };
  const [conversations, consults, residents] = await Promise.all([
    loadEvents("conversation", 3), loadEvents("consult", 4), listActiveKV<any>("residents"),
  ]);
  const nameMap = new Map<string, string>(residents.map((r) => [r.id, r.name]));

  return pickConsultMaterial({
    interests: strings(resident.interests),
    notes: parseProfileNotes(resident.profile_notes),
    nameMap,
    conversations: conversations.map((e) => ({
      partnerName: nameMap.get(strings(e.payload?.participants).find((id) => id !== resident.id) ?? "") ?? "ほかの住人",
      topics: strings(e.payload?.meta?.memory?.topicsCovered),
      summary: typeof e.payload?.meta?.memory?.summary === "string" ? e.payload.meta.memory.summary : "",
    })),
    recentSeeds: consults.map((e) => e.payload?.seed).filter((s) => typeof s === "string"),
  }) ?? pickCategoryAndSeed(getTrust(resident).band);
}
