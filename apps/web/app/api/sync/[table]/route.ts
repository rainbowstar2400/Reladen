// apps/web/app/api/sync/[table]/route.ts

export const runtime = 'nodejs';

import { NextRequest } from 'next/server';
import { randomUUID } from 'crypto';
import { createClient } from '@supabase/supabase-js';
import { syncRequestSchema, syncResponseSchema, allowedTables, type AllowedTable } from '@/lib/schemas/server/sync';
import { DEFAULT_WORLD_ID } from '@/lib/data/world-id';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL!;
const SUPABASE_ANON_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY!;

function jsonWithHeaders(data: unknown, status = 200, requestId?: string) {
  const headers = new Headers();
  headers.set('Content-Type', 'application/json');
  headers.set('X-Server-Time', new Date().toISOString());
  if (requestId) headers.set('X-Request-Id', requestId);
  return new Response(JSON.stringify(data), { status, headers });
}

// リクエスト毎に Authorization を伝播
function createAuthedClient(req: NextRequest) {
  const authz = req.headers.get('authorization') || '';
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: authz ? { Authorization: authz } : {} },
  });
}

// Supabaseエラーを 400/401 に成形
function asHttpError(prefix: string, err: any) {
  const m = err?.message ?? String(err);
  const isAuth = /JWT|permission|RLS|row level|row-level|authorization/i.test(m);
  const status = isAuth ? 401 : 400;
  return jsonWithHeaders({ message: `${prefix}: ${m}` }, status);
}

function pickFirst<T>(...values: Array<T | null | undefined>): T | undefined {
  for (const value of values) {
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

function parseDateMs(value: unknown): number | null {
  if (typeof value !== 'string' || value.trim().length === 0) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

const REJECT_REASON_INVALID_UPDATED_AT = 'invalid_updated_at';

type PushRejectedRow = {
  index: number;
  reason: string;
  id?: string;
};

type LegacySyncCursor = {
  updated_at: string;
  id: string;
};

type SyncVersionCursor = bigint;

const SYNC_PULL_PAGE_SIZE = 500;

function buildCursorFilter(cursor: LegacySyncCursor): string {
  return `updated_at.gt.${cursor.updated_at},and(updated_at.eq.${cursor.updated_at},id.gt.${cursor.id})`;
}

function parseSyncVersion(value: unknown): SyncVersionCursor | null {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) return null;
    return BigInt(Math.trunc(value));
  }
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    try {
      return BigInt(value);
    } catch {
      return null;
    }
  }
  return null;
}

function formatSyncVersion(value: SyncVersionCursor | null): string | null {
  if (value === null) return null;
  return value.toString();
}

function computeMaxSyncVersion(rows: any[]): SyncVersionCursor | null {
  if (!rows.length) return null;
  let max: SyncVersionCursor | null = null;

  for (const row of rows) {
    const parsed = parseSyncVersion(row?.sync_version);
    if (parsed === null) continue;
    if (max === null || parsed > max) {
      max = parsed;
    }
  }

  return max;
}

/**
 * PostgREST は timestamptz を "+00:00" 付きで返すが、クライアントとの契約は UTC の "Z" 形式。
 * 応答前に揃えないとサーバー・クライアント双方のスキーマ検証で同期全体が失敗する。
 */
function normalizeRowUpdatedAt<T extends { updated_at?: unknown }>(row: T): T {
  const ms = parseDateMs(row.updated_at);
  return ms === null ? row : { ...row, updated_at: new Date(ms).toISOString() };
}

function computeMaxCursor(rows: any[]): LegacySyncCursor | null {
  if (!rows.length) return null;
  let max = rows[0] as { updated_at?: string; id?: string };

  for (const row of rows) {
    const rowUpdatedAt = String(row?.updated_at ?? '');
    const maxUpdatedAt = String(max?.updated_at ?? '');
    if (rowUpdatedAt > maxUpdatedAt) {
      max = row;
      continue;
    }
    if (rowUpdatedAt === maxUpdatedAt && String(row?.id ?? '') > String(max?.id ?? '')) {
      max = row;
    }
  }

  return {
    updated_at: String(max.updated_at),
    id: String(max.id),
  };
}

/**
 * 含む列が同じ行ごとにまとめる。
 * 列の異なる行を1回で upsert すると、欠けている列が null で上書きされる（NOT NULL 列なら全行失敗する）。
 */
function groupRowsByColumns(rows: Record<string, unknown>[]): Record<string, unknown>[][] {
  const groups = new Map<string, Record<string, unknown>[]>();
  for (const row of rows) {
    const key = Object.keys(row).filter((column) => row[column] !== undefined).sort().join(',');
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()];
}

/** ユーザー固有 ID の世界をローカルの固定 ID に戻す。旧形式（固定 ID のまま）の行もあれば新しい方だけ返す */
function toLocalWorldRows(rows: any[], userId: string): any[] {
  const isPlayerWorld = (row: any) => row.id === userId || row.id === DEFAULT_WORLD_ID;
  const [latest] = rows
    .filter(isPlayerWorld)
    .sort((a, b) => (parseDateMs(b.updated_at) ?? 0) - (parseDateMs(a.updated_at) ?? 0));
  const others = rows.filter((row) => !isPlayerWorld(row));
  return latest ? [...others, { ...latest, id: DEFAULT_WORLD_ID }] : others;
}

async function pullRowsByKeyset(
  sb: ReturnType<typeof createAuthedClient>,
  table: AllowedTable,
  startCursor: LegacySyncCursor | null,
): Promise<any[]> {
  const rows: any[] = [];
  let cursor = startCursor;

  while (true) {
    let query = sb
      .from(table)
      .select('*');

    if (cursor) {
      query = query.or(buildCursorFilter(cursor));
    }

    const { data, error } = await query
      .order('updated_at', { ascending: true })
      .order('id', { ascending: true })
      .limit(SYNC_PULL_PAGE_SIZE);
    if (error) throw asHttpError('select failed', error);

    const page = data ?? [];
    rows.push(...page);
    if (page.length < SYNC_PULL_PAGE_SIZE) break;

    const last = page[page.length - 1] as { updated_at?: unknown; id?: unknown };
    if (typeof last?.updated_at !== 'string' || typeof last?.id !== 'string') break;
    cursor = { updated_at: last.updated_at, id: last.id };
  }

  return rows;
}

async function pullRowsBySyncVersion(
  sb: ReturnType<typeof createAuthedClient>,
  table: AllowedTable,
  afterVersion: SyncVersionCursor | null,
): Promise<any[]> {
  const rows: any[] = [];
  let cursor = afterVersion ?? -1n;

  while (true) {
    const { data, error } = await sb
      .from(table)
      .select('*')
      .gt('sync_version', cursor.toString())
      .order('sync_version', { ascending: true })
      .limit(SYNC_PULL_PAGE_SIZE);
    if (error) throw asHttpError('select failed', error);

    const page = data ?? [];
    rows.push(...page);
    if (page.length < SYNC_PULL_PAGE_SIZE) break;

    const last = page[page.length - 1] as { sync_version?: unknown };
    const lastVersion = parseSyncVersion(last?.sync_version);
    if (lastVersion === null) break;
    cursor = lastVersion;
  }

  return rows;
}

function resolveIncomingUpdatedAt(incomingData: Record<string, any>, fallbackUpdatedAt?: string): string | null {
  const candidate = pickFirst(
    incomingData.updated_at,
    incomingData.updatedAt,
    incomingData.updatedat,
    fallbackUpdatedAt,
  );
  const candidateMs = parseDateMs(candidate);
  if (candidateMs === null) return null;
  const normalized = new Date(candidateMs).toISOString();
  incomingData.updated_at = normalized;
  return normalized;
}

function shouldApplyIncomingByLww(currentUpdatedAt: unknown, incomingUpdatedAt: unknown): boolean {
  const incomingMs = parseDateMs(incomingUpdatedAt);
  if (incomingMs === null) return false;
  const currentMs = parseDateMs(currentUpdatedAt);
  if (currentMs === null) return true;
  // 同値時は既存優先 no-op。incoming が新しい時のみ採用。
  return incomingMs > currentMs;
}

function isUniqueViolation(error: any): boolean {
  const code = String(error?.code ?? '');
  const message = String(error?.message ?? '');
  return code === '23505' || /duplicate key value violates unique constraint/i.test(message);
}

function buildConsultAnswerPayload(
  incomingData: Record<string, any>,
  allowedCols: Set<string>,
  resolvedUpdatedAt: string,
) {
  const payload: Record<string, any> = {};
  const id = incomingData.id;
  const selectedChoiceId = pickFirst(
    incomingData.selectedChoiceId,
    incomingData.selected_choice_id,
  );
  const decidedAt = pickFirst(
    incomingData.decidedAt,
    incomingData.decided_at,
  );

  if (id && allowedCols.has('id')) payload.id = id;
  if (allowedCols.has('updated_at')) {
    payload.updated_at = resolvedUpdatedAt;
  }
  if (typeof incomingData.deleted === 'boolean' && allowedCols.has('deleted')) {
    payload.deleted = incomingData.deleted;
  }

  if (allowedCols.has('selected_choice_id')) payload.selected_choice_id = selectedChoiceId ?? null;
  if (allowedCols.has('decided_at')) payload.decided_at = decidedAt ?? null;

  return payload;
}

function normalizeConsultAnswerRowForResponse(row: Record<string, any>) {
  const normalized = { ...row };
  // DBは snake_case に統一済みなので、そのまま返す
  return normalized;
}

async function pushConsultAnswersRows(args: {
  sb: ReturnType<typeof createAuthedClient>;
  table: AllowedTable;
  incoming: Array<{ data: Record<string, any>; updated_at?: string; deleted?: boolean }>;
  allowedCols: Set<string>;
  ownerId: string;
}) {
  const { sb, table, incoming, allowedCols, ownerId } = args;
  let pushed = 0;
  const consumedIndexes: number[] = [];
  const rejected: PushRejectedRow[] = [];

  for (const [index, change] of incoming.entries()) {
    const incomingData = { ...(change.data ?? {}) };
    const resolvedUpdatedAt = resolveIncomingUpdatedAt(incomingData, change.updated_at);
    if (!resolvedUpdatedAt) {
      rejected.push({
        index,
        reason: REJECT_REASON_INVALID_UPDATED_AT,
        id: typeof incomingData.id === 'string' ? incomingData.id : undefined,
      });
      continue;
    }
    if (incomingData.deleted == null && typeof change.deleted === 'boolean') {
      incomingData.deleted = change.deleted;
    }
    if (!incomingData.id) continue;

    const payload = buildConsultAnswerPayload(incomingData, allowedCols, resolvedUpdatedAt);
    if (allowedCols.has('owner_id')) payload.owner_id = ownerId;
    const { error } = await sb.from(table).insert(payload);
    if (!error) {
      pushed += 1;
      consumedIndexes.push(index);
      continue;
    }
    if (isUniqueViolation(error)) {
      // first-write-wins: 既存回答が正。後着は no-op 扱い。
      consumedIndexes.push(index);
      continue;
    }
    throw asHttpError('insert failed', error);
  }

  return {
    pushed,
    consumedIndexes,
    rejected,
  };
}

// 1回で返る行数と URL の長さに上限があるため、分けて問い合わせる
const EXISTING_LOOKUP_CHUNK = 200;

async function fetchExistingUpdatedAtById(args: {
  sb: ReturnType<typeof createAuthedClient>;
  table: AllowedTable;
  ids: string[];
}) {
  const uniqueIds = [...new Set(args.ids.filter((id) => typeof id === 'string' && id.length > 0))];
  if (uniqueIds.length === 0) return new Map<string, string>();

  const map = new Map<string, string>();
  for (let i = 0; i < uniqueIds.length; i += EXISTING_LOOKUP_CHUNK) {
    const chunk = uniqueIds.slice(i, i + EXISTING_LOOKUP_CHUNK);
    const { data, error } = await args.sb.from(args.table).select('id,updated_at').in('id', chunk);
    if (error) throw asHttpError('select failed', error);

    for (const row of data ?? []) {
      if (typeof row?.id !== 'string') continue;
      if (typeof row?.updated_at === 'string') {
        map.set(row.id, row.updated_at);
      }
    }
  }
  return map;
}

// 許可リストを DB の snake_case カラム名に統一する

// residents の許可カラム（DBにあるものだけ）
const RESIDENTS_ALLOWED = new Set([
  'id', 'name', 'updated_at', 'deleted', 'owner_id',
  'mbti', 'traits', 'speech_preset', 'gender', 'age',
  'birthday', 'occupation', 'first_person', 'interests', 'sleep_profile',
  'trust_to_player', 'nickname_tendency', 'profile_notes', 'yomigana'
]);

// relations の許可カラム
const RELATIONS_ALLOWED = new Set([
  'id', 'a_id', 'b_id', 'type', 'updated_at', 'deleted', 'owner_id', 'family_sub_type', 'about'
]);

// feelings の許可カラム
const FEELINGS_ALLOWED = new Set([
  'id', 'from_id', 'to_id', 'label', 'score', 'updated_at', 'deleted', 'owner_id',
  'recent_deltas', 'last_contacted_at', 'base_label', 'special_label', 'base_before_special'
]);

// nicknames の許可カラム
const NICKNAMES_ALLOWED = new Set([
  'id', 'from_id', 'to_id', 'nickname', 'updated_at', 'deleted', 'owner_id', 'locked'
]);

// events の許可カラム
const EVENTS_ALLOWED = new Set([
  'id', 'kind', 'payload', 'updated_at', 'deleted', 'owner_id'
]);

// presets の許可カラム
const PRESETS_ALLOWED = new Set([
  'id', 'category', 'label', 'description', 'example',
  'is_managed', 'owner_id', 'updated_at', 'deleted',
  'speech_profile_data',
]);

// world_states の許可カラム
const WORLD_STATES_ALLOWED = new Set([
  'id', 'weather_current', 'weather_quiet_hours', 'weather_comment',
  'owner_id', 'updated_at', 'deleted'
]);

// consult_answers の許可カラム
const CONSULT_ANSWERS_ALLOWED = new Set([
  'id',
  'updated_at',
  'deleted',
  'selected_choice_id',
  'decided_at',
  'owner_id',
]);

// player_profiles の許可カラム
const PLAYER_PROFILES_ALLOWED = new Set([
  'id', 'player_name', 'privacy_accepted_at', 'onboarding_completed',
  'owner_id', 'updated_at', 'deleted',
]);

// 許可リストのマップ (キーは sync.ts と一致)
const ALLOWED_COLUMNS_MAP: Record<AllowedTable, Set<string>> = {
  residents: RESIDENTS_ALLOWED,
  relations: RELATIONS_ALLOWED,
  feelings: FEELINGS_ALLOWED,
  nicknames: NICKNAMES_ALLOWED,
  events: EVENTS_ALLOWED,
  presets: PRESETS_ALLOWED,
  consult_answers: CONSULT_ANSWERS_ALLOWED,
  world_states: WORLD_STATES_ALLOWED,
  player_profiles: PLAYER_PROFILES_ALLOWED,
};

export async function POST(req: NextRequest, { params }: { params: { table: string } }) {
  const started = Date.now();
  const requestId = randomUUID();
  const clientIp = req.headers.get('x-forwarded-for') || 'unknown';
  const userAgent = req.headers.get('user-agent') || 'unknown';
  let table: AllowedTable | string = params.table;

  const camelToSnake = (s: string) => s.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return jsonWithHeaders({ message: 'supabase env missing' }, 500, requestId);
  }

  const sb = createAuthedClient(req);

  try {
    // --- 入力 ---
    const body = await req.json().catch(() => ({}));
    const parsed = syncRequestSchema.safeParse({ ...body, table });
    if (!parsed.success) {
      const errors = parsed.error.flatten();
      return jsonWithHeaders({ message: 'invalid payload', errors }, 400, requestId);
    }
    ({ table } = parsed.data);
    if (!allowedTables.includes(table as AllowedTable)) {
      return jsonWithHeaders({ message: 'table not allowed' }, 400, requestId);
    }

    // RLSポリシーを満たすため、ここでユーザーIDを取得する
    const {
      data: { user },
      error: authError,
    } = await sb.auth.getUser();
    if (authError || !user) {
      return jsonWithHeaders({ message: 'auth error: ' + (authError?.message ?? 'no user') }, 401, requestId);
    }

    const sinceVersion = parseSyncVersion(parsed.data.sinceVersion ?? null);
    const sinceCursor = parsed.data.sinceCursor ?? null;
    const sinceLegacy = (parsed.data.since && new Date(parsed.data.since).toISOString()) || null;

    if (sinceVersion === null && !sinceCursor && !sinceLegacy) {
      const { data: nullSyncRows, error: nullSyncError } = await sb
        .from(table)
        .select('id')
        .is('sync_version', null)
        .limit(1);
      if (nullSyncError) throw asHttpError('select failed', nullSyncError);

      if ((nullSyncRows ?? []).length > 0) {
        console.error(JSON.stringify({
          lvl: 'error',
          at: 'sync.pull.null_sync_version',
          requestId,
          table,
          message: 'sync_version IS NULL rows detected. Apply migration 0021_backfill_sync_version_triggers_indexes.sql.',
        }));
        return jsonWithHeaders(
          {
            message: `${table} has rows without sync_version. Apply migration 0021_backfill_sync_version_triggers_indexes.sql.`,
          },
          409,
          requestId,
        );
      }
    }

    // --- push (upsert) ---
    // push ロジックを汎用化
    const incoming = parsed.data.changes ?? [];
    let pushed = 0;
    const consumedIndexes: number[] = [];
    const rejectedRows: PushRejectedRow[] = [];
    if (incoming.length > 0) {

      // 1. snake_case の許可リストを取得
      const allowedCols = ALLOWED_COLUMNS_MAP[table as AllowedTable];

      if (!allowedCols) {
        return jsonWithHeaders({ message: `table ${table} sync not configured` }, 500, requestId);
      }

      // consult_answers は first-write-wins を守るため専用処理（insert + duplicate no-op）
      if (table === 'consult_answers') {
        const consultPushResult = await pushConsultAnswersRows({
          sb,
          table: table as AllowedTable,
          incoming: incoming as Array<{ data: Record<string, any>; updated_at?: string; deleted?: boolean }>,
          allowedCols,
          ownerId: user.id,
        });
        pushed = consultPushResult.pushed;
        consumedIndexes.push(...consultPushResult.consumedIndexes);
        rejectedRows.push(...consultPushResult.rejected);
      // 2. 許可リストが空の場合は upsert をスキップ
      } else if (allowedCols.size === 0) {
        console.warn(JSON.stringify({ lvl: 'warn', at: 'sync.skip', requestId, table, reason: 'allowed columns list is empty' }));
      } else {
        // 3. 許可リストがある場合、キーを変換して upsert
        const rowsWithMeta: Array<{
          index: number;
          payload: Record<string, any>;
          id: string | null;
          updatedAt: string;
        }> = [];
        for (const [index, c] of incoming.entries()) {
          const incomingData = { ...(c.data as Record<string, any>) }; // camelCase キー
          const payload: Record<string, any> = {}; // snake_case キー
          const resolvedUpdatedAt = resolveIncomingUpdatedAt(incomingData, c.updated_at);
          if (!resolvedUpdatedAt) {
            rejectedRows.push({
              index,
              reason: REJECT_REASON_INVALID_UPDATED_AT,
              id: typeof incomingData.id === 'string' ? incomingData.id : undefined,
            });
            continue;
          }

          // 4. incomingData (camelCase) をループ
          for (const camelKey of Object.keys(incomingData)) {
            // 5. キーを snake_case に変換
            const snakeKey = camelToSnake(camelKey);

            // 6. 変換後のキーが snake_case 許可リストにあるかチェック
            if (allowedCols.has(snakeKey)) {
              // 7. payload には snake_case のキーで格納
              payload[snakeKey] = incomingData[camelKey];
            }
          }

          // 8. 'id' と 'deleted' はキー変換されないため、手動でチェック
          if (incomingData.id && allowedCols.has('id')) {
            payload.id = incomingData.id;
          }
          if (typeof incomingData.deleted === 'boolean' && allowedCols.has('deleted')) {
            payload.deleted = incomingData.deleted;
          }
          if (allowedCols.has('updated_at')) {
            payload.updated_at = resolvedUpdatedAt;
          }

          // world_states はローカルでは全員同じ固定 ID。主キーが他ユーザーと衝突しないよう読み替える
          if (table === 'world_states' && payload.id === DEFAULT_WORLD_ID) {
            payload.id = user.id;
          }

          // 9. owner_id は対象テーブルが許可する場合のみ注入
          if (allowedCols.has('owner_id')) {
            payload.owner_id = user.id;
          }

          rowsWithMeta.push({
            index,
            payload, // 最終的な payload は snake_case のキーを持つ
            id: typeof payload.id === 'string' ? payload.id : null,
            updatedAt: resolvedUpdatedAt,
          });
        }

        const ids = rowsWithMeta
          .map((row) => row.id)
          .filter((id): id is string => typeof id === 'string' && id.length > 0);
        const existingUpdatedAtById = await fetchExistingUpdatedAtById({
          sb,
          table: table as AllowedTable,
          ids,
        });

        const rowsToUpsert = rowsWithMeta.filter((row) => {
          if (!row.id) return true;
          const currentUpdatedAt = existingUpdatedAtById.get(row.id);
          if (!currentUpdatedAt) {
            // クラウドにない行の削除は、登録しない。登録すると、クラウドから完全に消した行が
            // 端末に残った削除済みの行から戻ってしまう
            if (row.payload.deleted === true) {
              consumedIndexes.push(row.index);
              return false;
            }
            return true;
          }
          const shouldApply = shouldApplyIncomingByLww(currentUpdatedAt, row.updatedAt);
          if (!shouldApply) consumedIndexes.push(row.index);
          return shouldApply;
        });
        const rows = rowsToUpsert.map((row) => row.payload);

        // 10. upsert (snake_case のデータを送信)
        for (const group of groupRowsByColumns(rows)) {
          const { error } = await sb.from(table).upsert(group, { onConflict: 'id' });
          if (error) throw asHttpError('upsert failed', error);
        }
        consumedIndexes.push(...rowsToUpsert.map((row) => row.index));
        pushed = rows.length;
      }
    }

    // --- pull (select) ---
    let cloud: any[] = [];
    if (sinceVersion !== null) {
      cloud = await pullRowsBySyncVersion(sb, table as AllowedTable, sinceVersion);
    } else if (sinceCursor) {
      cloud = await pullRowsByKeyset(sb, table as AllowedTable, sinceCursor);
    } else if (sinceLegacy) {
      const { data, error } = await sb.from(table).select('*').gte('updated_at', sinceLegacy);
      if (error) throw asHttpError('select failed', error);
      cloud = data ?? [];
    } else {
      cloud = await pullRowsBySyncVersion(sb, table as AllowedTable, null);
    }
    cloud = cloud.map(normalizeRowUpdatedAt);
    const maxSyncVersion = formatSyncVersion(computeMaxSyncVersion(cloud));
    const maxCursor = computeMaxCursor(cloud);
    if (table === 'world_states') cloud = toLocalWorldRows(cloud, user.id);

    const pushResult = {
      consumedIndexes: [...new Set(consumedIndexes)].sort((a, b) => a - b),
      rejected: [...rejectedRows].sort((a, b) => a.index - b.index),
    };

    const resp = syncResponseSchema.parse({
      table,
      changes: cloud.map((row) => ({
        data: table === 'consult_answers'
          ? normalizeConsultAnswerRowForResponse(row as Record<string, any>)
          : row, // DBからは snake_case で返る (client-side Drizzle が処理する)
        updated_at: row.updated_at,
        deleted: !!row.deleted,
      })),
      pushResult,
      maxSyncVersion,
      maxCursor,
    });

    const durationMs = Date.now() - started;
    console.log(JSON.stringify({
      lvl: 'info',
      at: 'sync.ok',
      requestId,
      clientIp,
      userAgent,
      table,
      pushed,
      consumed: resp.pushResult?.consumedIndexes.length ?? 0,
      rejected: resp.pushResult?.rejected.length ?? 0,
      pulled: resp.changes.length,
      durationMs,
    }));
    return jsonWithHeaders(resp, 200, requestId);
  } catch (e: any) {
    const durationMs = Date.now() - started;
    const isResp =
      e instanceof Response ||
      (typeof e === 'object' &&
        e !== null &&
        typeof e.status === 'number' &&
        typeof e.text === 'function');
    const status = isResp ? e.status : 500;
    let body = { message: 'internal error', requestId };
    if (isResp) {
      try {
        body = JSON.parse(await e.text());
      } catch {
        body = { message: 'upstream error', requestId };
      }
    }
    console.error(JSON.stringify({ lvl: 'error', at: 'sync.fail', requestId, clientIp, userAgent, table, durationMs, status, body, stack: e?.stack }));
    return jsonWithHeaders(body, status, requestId);
  }
}
