import {
  createServerClient,
  parseCookieHeader,
  serializeCookieHeader,
  type CookieMethodsServer,
  type CookieOptions,
} from "@supabase/ssr";
import {
  isAuthRetryableFetchError,
  type SupabaseClient,
} from "@supabase/supabase-js";
import { mapPgErrorCode } from "@/lib/db/errors";
import type {
  AdminDb,
  AdminQuestionStatRecord,
  AdminResult,
  AdminRoomRecord,
  AdminSessionResult,
  AdminStatsRecord,
  ClosingPhraseRecord,
  CreateClosingPhraseInput,
  CreateQuestionTemplateInput,
  ListClosingPhrasesFilter,
  QuestionOutcome,
  QuestionTemplateRecord,
  RoomStatus,
  RoomType,
  UpdateClosingPhraseInput,
  UpdateQuestionTemplateInput,
} from "@/lib/db/types";

interface TemplateRow {
  id: string;
  key: string;
  text: string;
  default_threshold_pct: number;
  is_active: boolean;
  sort_order: number;
}

interface PhraseRow {
  id: string;
  template_id: string | null;
  outcome: QuestionOutcome;
  text: string;
  is_active: boolean;
}

interface AdminRoomRow {
  id: string;
  code: string;
  name: string;
  type: RoomType;
  status: RoomStatus;
  expected_total: number;
  member_count: number | string;
  question_count: number | string;
  revealed_count: number | string;
  created_at: string;
  closed_at: string | null;
}

interface PendingCookie {
  name: string;
  value: string;
  options: CookieOptions;
}

const TEMPLATE_COLUMNS =
  "id, key, text, default_threshold_pct, is_active, sort_order";
const PHRASE_COLUMNS = "id, template_id, outcome, text, is_active";

function logAdminDbError(operation: string, code: string | undefined): void {
  console.error(`[db:admin:${operation}] error code=${code ?? "unknown"}`);
}

function toTemplateRecord(row: TemplateRow): QuestionTemplateRecord {
  return {
    id: row.id,
    key: row.key,
    text: row.text,
    defaultThresholdPct: row.default_threshold_pct,
    isActive: row.is_active,
    sortOrder: row.sort_order,
  };
}

function toPhraseRecord(row: PhraseRow): ClosingPhraseRecord {
  return {
    id: row.id,
    templateId: row.template_id,
    outcome: row.outcome,
    text: row.text,
    isActive: row.is_active,
  };
}

function toAdminRoomRecord(row: AdminRoomRow): AdminRoomRecord {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    type: row.type,
    status: row.status,
    expectedTotal: Number(row.expected_total),
    memberCount: Number(row.member_count),
    questionCount: Number(row.question_count),
    revealedCount: Number(row.revealed_count),
    createdAt: row.created_at,
    closedAt: row.closed_at,
  };
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "string" && value.trim() === "") {
    return null;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function toNonNegativeInteger(value: unknown): number | null {
  if (typeof value === "string" && value.trim() === "") {
    return null;
  }
  if (typeof value !== "number" && typeof value !== "string") {
    return null;
  }
  const num = Number(value);
  return Number.isInteger(num) && num >= 0 ? num : null;
}

function parseAdminQuestionStatRow(
  raw: unknown,
): AdminQuestionStatRecord | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const row = raw as Record<string, unknown>;
  const uses = toNonNegativeInteger(row.uses);
  const revealed = toNonNegativeInteger(row.revealed);
  if (
    (row.template_id !== null && typeof row.template_id !== "string") ||
    typeof row.text !== "string" ||
    uses === null ||
    revealed === null
  ) {
    return null;
  }
  return {
    templateId: row.template_id,
    text: row.text,
    uses,
    revealed,
    passRate: toNullableNumber(row.pass_rate),
    avgSecondsToReveal: toNullableNumber(row.avg_seconds_to_reveal),
  };
}

function parseAdminStatsRecord(raw: unknown): AdminStatsRecord | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const row = raw as Record<string, unknown>;
  const billRooms = toNonNegativeInteger(row.bill_rooms);
  const signalRooms = toNonNegativeInteger(row.signal_rooms);
  if (billRooms === null || signalRooms === null) {
    return null;
  }
  const rawQuestions = row.questions ?? [];
  if (!Array.isArray(rawQuestions)) {
    return null;
  }
  const questions: AdminQuestionStatRecord[] = [];
  for (const item of rawQuestions) {
    const parsed = parseAdminQuestionStatRow(item);
    if (!parsed) {
      return null;
    }
    questions.push(parsed);
  }
  return { billRooms, signalRooms, questions };
}

function getPublicSupabaseEnv(): { url: string; publishableKey: string } {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!url || !publishableKey) {
    throw new Error("Missing Supabase public environment variables");
  }

  return { url, publishableKey };
}

export type AdminServerClientFactory = (
  cookies: CookieMethodsServer,
) => SupabaseClient;

function defaultClientFactory(cookies: CookieMethodsServer): SupabaseClient {
  const { url, publishableKey } = getPublicSupabaseEnv();
  return createServerClient(url, publishableKey, { cookies });
}

/** 建立後台資料層實例。呼叫端需傳入以管理員 cookie session 建立的 client。 */
export function createAdminDb(client: SupabaseClient): AdminDb {
  async function listTemplates(): Promise<
    AdminResult<QuestionTemplateRecord[]>
  > {
    const { data, error } = await client
      .from("question_templates")
      .select(TEMPLATE_COLUMNS)
      .order("sort_order", { ascending: true })
      .order("key", { ascending: true })
      .returns<TemplateRow[]>();

    if (error) {
      logAdminDbError("listTemplates", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }

    return { ok: true, data: (data ?? []).map(toTemplateRecord) };
  }

  async function createTemplate(
    input: CreateQuestionTemplateInput,
  ): Promise<AdminResult<QuestionTemplateRecord>> {
    const { data, error } = await client
      .from("question_templates")
      .insert({
        key: input.key,
        text: input.text,
        default_threshold_pct: input.defaultThresholdPct,
        is_active: input.isActive,
        sort_order: input.sortOrder,
      })
      .select(TEMPLATE_COLUMNS)
      .single<TemplateRow>();

    if (error) {
      logAdminDbError("createTemplate", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }

    return { ok: true, data: toTemplateRecord(data) };
  }

  async function updateTemplate(
    id: string,
    input: UpdateQuestionTemplateInput,
  ): Promise<AdminResult<QuestionTemplateRecord>> {
    const patch: Record<string, unknown> = {};
    if (input.key !== undefined) patch.key = input.key;
    if (input.text !== undefined) patch.text = input.text;
    if (input.defaultThresholdPct !== undefined) {
      patch.default_threshold_pct = input.defaultThresholdPct;
    }
    if (input.isActive !== undefined) patch.is_active = input.isActive;
    if (input.sortOrder !== undefined) patch.sort_order = input.sortOrder;

    const { data, error } = await client
      .from("question_templates")
      .update(patch)
      .eq("id", id)
      .select(TEMPLATE_COLUMNS)
      .maybeSingle<TemplateRow>();

    if (error) {
      logAdminDbError("updateTemplate", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }

    if (!data) {
      return { ok: false, reason: "not_found" };
    }

    return { ok: true, data: toTemplateRecord(data) };
  }

  async function listPhrases(
    filter: ListClosingPhrasesFilter = {},
  ): Promise<AdminResult<ClosingPhraseRecord[]>> {
    let query = client.from("closing_phrases").select(PHRASE_COLUMNS);

    if (filter.templateId === null) {
      query = query.is("template_id", null);
    } else if (filter.templateId !== undefined) {
      query = query.eq("template_id", filter.templateId);
    }

    if (filter.outcome !== undefined) {
      query = query.eq("outcome", filter.outcome);
    }

    const { data, error } = await query
      .order("template_id", { ascending: true, nullsFirst: true })
      .order("outcome", { ascending: true })
      .order("text", { ascending: true })
      .returns<PhraseRow[]>();

    if (error) {
      logAdminDbError("listPhrases", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }

    return { ok: true, data: (data ?? []).map(toPhraseRecord) };
  }

  async function createPhrase(
    input: CreateClosingPhraseInput,
  ): Promise<AdminResult<ClosingPhraseRecord>> {
    const { data, error } = await client
      .from("closing_phrases")
      .insert({
        template_id: input.templateId,
        outcome: input.outcome,
        text: input.text,
        is_active: input.isActive,
      })
      .select(PHRASE_COLUMNS)
      .single<PhraseRow>();

    if (error) {
      logAdminDbError("createPhrase", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }

    return { ok: true, data: toPhraseRecord(data) };
  }

  async function updatePhrase(
    id: string,
    input: UpdateClosingPhraseInput,
  ): Promise<AdminResult<ClosingPhraseRecord>> {
    const patch: Record<string, unknown> = {};
    if (input.templateId !== undefined) patch.template_id = input.templateId;
    if (input.outcome !== undefined) patch.outcome = input.outcome;
    if (input.text !== undefined) patch.text = input.text;
    if (input.isActive !== undefined) patch.is_active = input.isActive;

    const { data, error } = await client
      .from("closing_phrases")
      .update(patch)
      .eq("id", id)
      .select(PHRASE_COLUMNS)
      .maybeSingle<PhraseRow>();

    if (error) {
      logAdminDbError("updatePhrase", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }

    if (!data) {
      return { ok: false, reason: "not_found" };
    }

    return { ok: true, data: toPhraseRecord(data) };
  }

  async function deletePhrase(id: string): Promise<AdminResult<{ id: string }>> {
    const { data, error } = await client
      .from("closing_phrases")
      .delete()
      .eq("id", id)
      .select("id")
      .maybeSingle<{ id: string }>();

    if (error) {
      logAdminDbError("deletePhrase", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }

    if (!data) {
      return { ok: false, reason: "not_found" };
    }

    return { ok: true, data: { id: data.id } };
  }

  async function listRooms(): Promise<AdminResult<AdminRoomRecord[]>> {
    const { data, error } = await client.rpc("admin_list_rooms");

    if (error) {
      logAdminDbError("admin_list_rooms", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }

    if (!Array.isArray(data)) {
      return { ok: false, reason: "internal_error" };
    }

    return { ok: true, data: (data as AdminRoomRow[]).map(toAdminRoomRecord) };
  }

  async function findRoomId(id: string): Promise<AdminResult<string | null>> {
    const { data, error } = await client
      .rpc("admin_list_rooms")
      .select("id")
      .eq("id", id)
      .maybeSingle<{ id: string }>();

    if (error) {
      logAdminDbError("admin_list_rooms", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }

    return { ok: true, data: data?.id ?? null };
  }

  async function closeRoom(
    id: string,
  ): Promise<AdminResult<{ id: string; roomStatus: "closed" }>> {
    const roomRes = await findRoomId(id);
    if (!roomRes.ok) {
      return roomRes;
    }
    if (!roomRes.data) {
      return { ok: false, reason: "not_found" };
    }

    const roomId = roomRes.data;
    const { error } = await client.rpc("admin_close_room", {
      p_room_id: roomId,
    });
    if (error) {
      logAdminDbError("admin_close_room", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }

    return { ok: true, data: { id: roomId, roomStatus: "closed" } };
  }

  async function deleteRoom(id: string): Promise<AdminResult<{ id: string }>> {
    const roomRes = await findRoomId(id);
    if (!roomRes.ok) {
      return roomRes;
    }
    if (!roomRes.data) {
      return { ok: false, reason: "not_found" };
    }

    const roomId = roomRes.data;
    const { error } = await client.rpc("admin_delete_room", {
      p_room_id: roomId,
    });
    if (error) {
      logAdminDbError("admin_delete_room", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }

    return { ok: true, data: { id: roomId } };
  }

  async function getStats(): Promise<AdminResult<AdminStatsRecord>> {
    const { data, error } = await client.rpc("admin_stats");

    if (error) {
      logAdminDbError("admin_stats", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }

    const parsed = parseAdminStatsRecord(data);
    if (!parsed) {
      return { ok: false, reason: "internal_error" };
    }

    return { ok: true, data: parsed };
  }

  return {
    listTemplates,
    createTemplate,
    updateTemplate,
    listPhrases,
    createPhrase,
    updatePhrase,
    deletePhrase,
    listRooms,
    closeRoom,
    deleteRoom,
    getStats,
  };
}

/** 依 request cookie 建立獨立的 Supabase SSR client，驗證登入狀態與管理員權限。 */
export async function openAdminSession(
  request: Request,
  clientFactory: AdminServerClientFactory = defaultClientFactory,
): Promise<AdminSessionResult> {
  const pendingCookies: PendingCookie[] = [];
  const pendingHeaders: Record<string, string> = {};

  const client = clientFactory({
    getAll() {
      return parseCookieHeader(request.headers.get("cookie") ?? "");
    },
    setAll(cookiesToSet, headers) {
      pendingCookies.push(...cookiesToSet);
      Object.assign(pendingHeaders, headers);
    },
  });

  function applyCookies(response: Response): Response {
    for (const { name, value, options } of pendingCookies) {
      response.headers.append(
        "Set-Cookie",
        serializeCookieHeader(name, value, options),
      );
    }
    for (const [key, value] of Object.entries(pendingHeaders)) {
      response.headers.set(key, value);
    }
    return response;
  }

  const {
    data: { user },
    error: authError,
  } = await client.auth.getUser();

  if (
    authError &&
    (isAuthRetryableFetchError(authError) ||
      authError.status === undefined ||
      authError.status === 0 ||
      authError.status >= 500)
  ) {
    logAdminDbError("getUser", String(authError.status ?? authError.name));
    return { ok: false, reason: "internal_error", applyCookies };
  }

  if (authError || !user) {
    return { ok: false, reason: "unauthorized", applyCookies };
  }

  const { data: isAdmin, error: adminError } = await client.rpc("is_admin");
  if (adminError) {
    logAdminDbError("is_admin", adminError.code);
    return { ok: false, reason: mapPgErrorCode(adminError.code), applyCookies };
  }

  if (isAdmin !== true) {
    return { ok: false, reason: "forbidden", applyCookies };
  }

  return { ok: true, db: createAdminDb(client), applyCookies };
}
