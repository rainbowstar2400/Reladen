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
import { PLAYER_CALL_CATEGORY, shouldAskPlayerCall } from "@repo/shared/logic/player-call";
import { parseProfileNotes } from "@repo/shared/types/profile-notes";
import { getKV, listActiveKV } from "@/lib/db/kv-server";
import { sbServer } from "@/lib/supabase/server";

const PENDING_PLAYER_NAME = "_pending";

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

export function getTrust(resident: any) {
  const trust: number = resident.trustToPlayer ?? resident.trust_to_player ?? 50;
  const band = getTrustBand(trust);
  return { trust, band, tone: TRUST_BAND_TONE[band] };
}

/** その子の話の種を選ぶ。その子の情報も最近の会話もなければ、決まった一覧から選ぶ */
export async function loadConsultMaterial(resident: any, now: Date): Promise<ConsultMaterial> {
  const loadEvents = async (kind: "conversation" | "consult", limit: number, maxAgeDays: number) => {
    const { data, error } = await sbServer()
      .from("events")
      .select("*")
      .eq("kind", kind)
      .eq("deleted", false)
      .contains("payload", { participants: [resident.id] })
      .gte("updated_at", new Date(now.getTime() - maxAgeDays * 24 * 60 * 60 * 1000).toISOString())
      .order("updated_at", { ascending: false })
      .limit(limit);
    if (error) throw error;
    return (data ?? []) as any[];
  };
  const [conversations, consults, residents] = await Promise.all([
    // 何か月も前の会話を「最近のこと」として話さない
    loadEvents("conversation", 3, 7), loadEvents("consult", 4, 60), listActiveKV<any>("residents"),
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

export async function loadPlayerName(): Promise<string | null> {
  const profiles = await listActiveKV<any>("player_profiles");
  const name = profiles.find((p) => p.player_name)?.player_name;
  return typeof name === "string" && name !== PENDING_PLAYER_NAME ? name : null;
}

/** 呼び方を聞きに来るときなら、管理人の名前を返す。そうでなければ null */
export async function loadPlayerNameToAskCall(resident: any, now: Date): Promise<string | null> {
  const { trust } = getTrust(resident);
  const { playerCall } = parseProfileNotes(resident.profile_notes);
  // 信頼度が足りないうちは、問い合わせもしない
  if (!shouldAskPlayerCall({ trust, playerCall, playerName: "-", consults: [], nowMs: now.getTime() })) return null;

  const [playerName, { data, error }] = await Promise.all([
    loadPlayerName(),
    sbServer().from("events").select("*").eq("kind", "consult").eq("deleted", false)
      .contains("payload", { residentId: resident.id, category: PLAYER_CALL_CATEGORY })
      .order("updated_at", { ascending: false })
      .limit(5),
  ]);
  if (error) throw error;
  return shouldAskPlayerCall({ trust, playerCall, playerName, consults: (data ?? []) as any[], nowMs: now.getTime() })
    ? playerName
    : null;
}
