import type { SupabaseClient } from "@supabase/supabase-js";
import { mapPgErrorCode } from "@/lib/db/errors";
import { getServiceRoleClient } from "@/lib/db/supabase";
import type {
  AdminResult,
  DbErrorResult,
  PublicQuestionTemplateRecord,
  PublicTemplatesQueryResult,
  QuestionTemplateRecord,
  TemplatesDb,
} from "@/lib/db/types";

interface PublicTemplateRow {
  id: string;
  text: string;
  default_threshold_pct: number;
}

export interface TemplateRow extends PublicTemplateRow {
  key: string;
  is_active: boolean;
  sort_order: number;
}

const PUBLIC_TEMPLATE_COLUMNS = "id, text, default_threshold_pct";
export const TEMPLATE_COLUMNS =
  "id, key, text, default_threshold_pct, is_active, sort_order";

function toPublicTemplateRecord(
  row: PublicTemplateRow,
): PublicQuestionTemplateRecord {
  return {
    id: row.id,
    text: row.text,
    defaultThresholdPct: row.default_threshold_pct,
  };
}

export function toTemplateRecord(row: TemplateRow): QuestionTemplateRecord {
  return {
    ...toPublicTemplateRecord(row),
    key: row.key,
    isActive: row.is_active,
    sortOrder: row.sort_order,
  };
}

async function queryTemplateRows<TRow>(
  client: SupabaseClient,
  columns: string,
  options: { activeOnly?: boolean; logScope: string },
): Promise<{ ok: true; data: TRow[] } | DbErrorResult> {
  let query = client.from("question_templates").select(columns);
  if (options.activeOnly) {
    query = query.eq("is_active", true);
  }

  const { data, error } = await query
    .order("sort_order", { ascending: true })
    .order("key", { ascending: true })
    .returns<TRow[]>();

  if (error) {
    console.error(`[${options.logScope}] error code=${error.code ?? "unknown"}`);
    return { ok: false, reason: mapPgErrorCode(error.code) };
  }

  if (data !== null && !Array.isArray(data)) {
    console.error(`[${options.logScope}] unexpected non-array payload`);
    return { ok: false, reason: "internal_error" };
  }

  return { ok: true, data: data ?? [] };
}

/** 查詢全部題目模板（含停用），固定依 sort_order、key 遞增排序，供後台資料層使用。 */
export async function listAllTemplates(
  client: SupabaseClient,
  logScope = "db:templates:listAllTemplates",
): Promise<AdminResult<QuestionTemplateRecord[]>> {
  const res = await queryTemplateRows<TemplateRow>(client, TEMPLATE_COLUMNS, {
    logScope,
  });

  if (!res.ok) {
    return res;
  }

  return { ok: true, data: res.data.map(toTemplateRecord) };
}

/** 建立公開題目模板資料層實例。未傳入 client 時使用伺服器 service role 連線。 */
export function createTemplatesDb(client?: SupabaseClient): TemplatesDb {
  const resolveClient = () => client ?? getServiceRoleClient();

  async function listActiveTemplates(): Promise<PublicTemplatesQueryResult> {
    const res = await queryTemplateRows<PublicTemplateRow>(
      resolveClient(),
      PUBLIC_TEMPLATE_COLUMNS,
      {
        activeOnly: true,
        logScope: "db:templates:listActiveTemplates",
      },
    );

    if (!res.ok) {
      return res;
    }

    return { ok: true, templates: res.data.map(toPublicTemplateRecord) };
  }

  return {
    listActiveTemplates,
  };
}

const defaultTemplatesDb = createTemplatesDb();

export const listActiveTemplates = defaultTemplatesDb.listActiveTemplates;
