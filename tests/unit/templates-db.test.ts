import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import {
  createTemplatesDb,
  listAllTemplates,
  TEMPLATE_COLUMNS,
  type TemplateRow,
} from "@/lib/db/templates";

interface FakeQueryCall {
  table: string;
  selectCols?: string;
  filters: Array<{ method: string; args: unknown[] }>;
}

function createFakeTemplatesClient(options: {
  rows?: TemplateRow[];
  rawData?: unknown;
  error?: { code?: string; message?: string } | null;
}) {
  const calls: FakeQueryCall[] = [];

  const client = {
    from: vi.fn((table: string) => {
      const record: FakeQueryCall = { table, filters: [] };
      calls.push(record);

      const chain = {
        select: vi.fn((cols?: string) => {
          record.selectCols = cols;
          return chain;
        }),
        eq: vi.fn((...args: unknown[]) => {
          record.filters.push({ method: "eq", args });
          return chain;
        }),
        order: vi.fn((...args: unknown[]) => {
          record.filters.push({ method: "order", args });
          return chain;
        }),
        returns: vi.fn(async () => {
          if (options.error) {
            return { data: null, error: options.error };
          }
          if ("rawData" in options) {
            return { data: options.rawData, error: null };
          }

          let result = [...(options.rows ?? [])];
          for (const filter of record.filters) {
            if (filter.method === "eq") {
              const [col, val] = filter.args;
              result = result.filter(
                (row) => (row as unknown as Record<string, unknown>)[String(col)] === val,
              );
            }
          }

          const orderFilters = record.filters.filter((f) => f.method === "order");
          if (orderFilters.length > 0) {
            result.sort((a, b) => {
              for (const orderFilter of orderFilters) {
                const [col, opts] = orderFilter.args as [
                  string,
                  { ascending?: boolean } | undefined,
                ];
                const av = (a as unknown as Record<string, unknown>)[col];
                const bv = (b as unknown as Record<string, unknown>)[col];
                if (av === bv) continue;
                const cmp = av! < bv! ? -1 : 1;
                return opts?.ascending === false ? -cmp : cmp;
              }
              return 0;
            });
          }

          const selectedCols = (record.selectCols ?? "")
            .split(",")
            .map((c) => c.trim())
            .filter(Boolean);

          const projected = result.map((row) => {
            const out: Record<string, unknown> = {};
            for (const col of selectedCols) {
              out[col] = (row as unknown as Record<string, unknown>)[col];
            }
            return out;
          });

          return { data: projected, error: null };
        }),
      };

      return {
        select: vi.fn((cols?: string) => chain.select(cols)),
      };
    }),
  };

  return {
    client: client as unknown as SupabaseClient,
    calls,
  };
}

const SAMPLE_ROWS: TemplateRow[] = [
  {
    id: "10000000-0000-0000-0000-000000000002",
    key: "after",
    text: "要續攤嗎",
    default_threshold_pct: 60,
    is_active: true,
    sort_order: 2,
  },
  {
    id: "10000000-0000-0000-0000-000000000003",
    key: "disabled_q",
    text: "停用中的題目",
    default_threshold_pct: 50,
    is_active: false,
    sort_order: 0,
  },
  {
    id: "10000000-0000-0000-0000-000000000004",
    key: "beta",
    text: "同排序後項",
    default_threshold_pct: 70,
    is_active: true,
    sort_order: 1,
  },
  {
    id: "10000000-0000-0000-0000-000000000001",
    key: "alpha",
    text: "該散了嗎",
    default_threshold_pct: 50,
    is_active: true,
    sort_order: 1,
  },
];

describe("公開題目模板資料層", () => {
  it("只查啟用中的模板，依 sort_order 與 key 遞增排序，且不回傳管理用欄位", async () => {
    const fake = createFakeTemplatesClient({ rows: SAMPLE_ROWS });
    const db = createTemplatesDb(fake.client);

    const res = await db.listActiveTemplates();

    expect(res).toEqual({
      ok: true,
      templates: [
        {
          id: "10000000-0000-0000-0000-000000000001",
          text: "該散了嗎",
          defaultThresholdPct: 50,
        },
        {
          id: "10000000-0000-0000-0000-000000000004",
          text: "同排序後項",
          defaultThresholdPct: 70,
        },
        {
          id: "10000000-0000-0000-0000-000000000002",
          text: "要續攤嗎",
          defaultThresholdPct: 60,
        },
      ],
    });

    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]).toEqual({
      table: "question_templates",
      selectCols: "id, text, default_threshold_pct",
      filters: [
        { method: "eq", args: ["is_active", true] },
        { method: "order", args: ["sort_order", { ascending: true }] },
        { method: "order", args: ["key", { ascending: true }] },
      ],
    });
  });

  it("沒有啟用中的模板或回傳 null 時回傳空陣列", async () => {
    const onlyInactive = createFakeTemplatesClient({
      rows: [SAMPLE_ROWS[1]],
    });
    expect(await createTemplatesDb(onlyInactive.client).listActiveTemplates()).toEqual({
      ok: true,
      templates: [],
    });

    const nullData = createFakeTemplatesClient({ rawData: null });
    expect(await createTemplatesDb(nullData.client).listActiveTemplates()).toEqual({
      ok: true,
      templates: [],
    });
  });

  it("資料庫錯誤或非陣列回傳時轉成 internal_error", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const dbErr = createFakeTemplatesClient({
        error: { code: "08006", message: "connection failure" },
      });
      expect(await createTemplatesDb(dbErr.client).listActiveTemplates()).toEqual({
        ok: false,
        reason: "internal_error",
      });

      const malformed = createFakeTemplatesClient({ rawData: { invalid: true } });
      expect(await createTemplatesDb(malformed.client).listActiveTemplates()).toEqual({
        ok: false,
        reason: "internal_error",
      });
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("listAllTemplates 不過濾停用狀態並回傳完整模板欄位", async () => {
    const fake = createFakeTemplatesClient({ rows: SAMPLE_ROWS });
    const res = await listAllTemplates(fake.client, "test:all");

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data).toHaveLength(4);
      expect(res.data[0]).toEqual({
        id: "10000000-0000-0000-0000-000000000003",
        key: "disabled_q",
        text: "停用中的題目",
        defaultThresholdPct: 50,
        isActive: false,
        sortOrder: 0,
      });
    }
    expect(fake.calls[0]).toEqual({
      table: "question_templates",
      selectCols: TEMPLATE_COLUMNS,
      filters: [
        { method: "order", args: ["sort_order", { ascending: true }] },
        { method: "order", args: ["key", { ascending: true }] },
      ],
    });
  });
});
