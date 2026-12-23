// apps/web/lib/consults/consult-character.ts
// 相談の話の種と、呼び方を聞きに来るかどうかを決める

import {
  getTrustBand,
  pickCategoryAndSeed,
  pickConsultMaterial,
  TRUST_BAND_TONE,
  type ConsultMaterial,
} from "@repo/shared/logic/consult";
import { PLAYER_CALL_CATEGORY, shouldAskPlayerCall } from "@repo/shared/logic/player-call";
import { parseProfileNotes } from "@repo/shared/types/profile-notes";
import { loadRecentConversations, loadResidentEvents, strings } from "@/lib/characters/load-character";
import { RELATION_LABELS } from "@/lib/constants/labels";
import { listActiveKV } from "@/lib/db/kv-server";
import { sbServer } from "@/lib/supabase/server";

const PENDING_PLAYER_NAME = "_pending";

export function getTrust(resident: any) {
  const trust: number = resident.trustToPlayer ?? resident.trust_to_player ?? 50;
  const band = getTrustBand(trust);
  return { trust, band, tone: TRUST_BAND_TONE[band] };
}

/** その子の話の種を選ぶ。その子の情報も最近の会話もなければ、決まった一覧から選ぶ */
export async function loadConsultMaterial(resident: any, now: Date): Promise<ConsultMaterial> {
  const [conversations, consults, residents, relations] = await Promise.all([
    loadRecentConversations(resident.id, now),
    loadResidentEvents(resident.id, "consult", { limit: 4, maxAgeDays: 60, now }),
    listActiveKV<any>("residents"),
    listActiveKV<any>("relations"),
  ]);
  const relationMap = new Map<string, string>(
    relations
      .filter((r) => r.type !== "none" && [r.a_id, r.b_id].includes(resident.id))
      .map((r) => [r.a_id === resident.id ? r.b_id : r.a_id, RELATION_LABELS[r.type as keyof typeof RELATION_LABELS]]),
  );

  return pickConsultMaterial({
    interests: strings(resident.interests),
    notes: parseProfileNotes(resident.profile_notes),
    nameMap: new Map(residents.map((r) => [r.id, r.name])),
    relationMap,
    conversations,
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
