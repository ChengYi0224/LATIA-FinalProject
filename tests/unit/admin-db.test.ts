import type { CookieMethodsServer } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { createAdminDb, openAdminSession } from "@/lib/db/admin";
import { mapDbFailureToHttp, mapPgErrorCode } from "@/lib/db/errors";
import {
  createClosingPhraseBodySchema,
  createQuestionTemplateBodySchema,
  parsePhrasesFilter,
  updateClosingPhraseBodySchema,
  updateQuestionTemplateBodySchema,
} from "@/lib/validation/admin";

interface QueryOutcome {
  data: unknown;
  error: { code?: string; message?: string } | null;
}

function createFakeAdminClient(handlers: {
  user?: { id: string } | null;
  authError?: { status?: number; message?: string } | null;
  from?: (
    table: string,
    op: "select" | "insert" | "update" | "delete",
    payload?: unknown,
  ) => QueryOutcome;
  rpc?: (fn: string, params: Record<string, unknown>) => QueryOutcome;
}) {
  const fromCalls: Array<{
    table: string;
    op: "select" | "insert" | "update" | "delete";
    payload?: unknown;
    filters: Array<{ method: string; args: unknown[] }>;
  }> = [];
  const rpcCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];

  const client = {
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: handlers.user ?? null },
        error: handlers.authError ?? null,
      })),
    },
    from: vi.fn((table: string) => {
      const makeChain = (
        op: "select" | "insert" | "update" | "delete",
        payload?: unknown,
      ) => {
        const record: (typeof fromCalls)[number] = {
          table,
          op,
          payload,
          filters: [],
        };
        fromCalls.push(record);
        const execute = async () =>
          handlers.from?.(table, op, payload) ?? { data: null, error: null };

        const chain = {
          select: vi.fn(() => chain),
          eq: vi.fn((...args: unknown[]) => {
            record.filters.push({ method: "eq", args });
            return chain;
          }),
          is: vi.fn((...args: unknown[]) => {
            record.filters.push({ method: "is", args });
            return chain;
          }),
          order: vi.fn((...args: unknown[]) => {
            record.filters.push({ method: "order", args });
            return chain;
          }),
          single: vi.fn(execute),
          maybeSingle: vi.fn(execute),
          returns: vi.fn(async () => {
            const res = await execute();
            return { data: res.data ?? [], error: res.error };
          }),
        };
        return chain;
      };

      return {
        select: vi.fn(() => makeChain("select")),
        insert: vi.fn((payload: unknown) => makeChain("insert", payload)),
        update: vi.fn((payload: unknown) => makeChain("update", payload)),
        delete: vi.fn(() => makeChain("delete")),
      };
    }),
    rpc: vi.fn((fn: string, params: Record<string, unknown> = {}) => {
      rpcCalls.push({ fn, params });
      const result = handlers.rpc?.(fn, params) ?? { data: null, error: null };
      return {
        returns: vi.fn(async () => result),
        then: (
          resolve: (value: QueryOutcome) => unknown,
          reject?: (reason: unknown) => unknown,
        ) => Promise.resolve(result).then(resolve, reject),
      };
    }),
  };

  return {
    client: client as unknown as SupabaseClient,
    fromCalls,
    rpcCalls,
  };
}

const TEMPLATE_ID = "10000000-0000-0000-0000-000000000001";
const PHRASE_ID = "20000000-0000-0000-0000-000000000001";
const ROOM_ID = "30000000-0000-0000-0000-000000000001";
const MISSING_ID = "99999999-9999-9999-9999-999999999999";

describe("後台錯誤對照", () => {
  it("新增錯誤代碼 23502、23503、23505 與 unauthorized/conflict HTTP 狀態", () => {
    expect(mapPgErrorCode("23502")).toBe("invalid_input");
    expect(mapPgErrorCode("23503")).toBe("invalid_input");
    expect(mapPgErrorCode("23505")).toBe("conflict");
    expect(mapDbFailureToHttp("unauthorized")).toEqual({
      status: 401,
      error: "unauthorized",
    });
    expect(mapDbFailureToHttp("conflict")).toEqual({
      status: 409,
      error: "conflict",
    });
  });
});

describe("後台 cookie session 驗證", () => {
  it("正確解析 request cookie 並將更新後的 auth cookies 與標頭寫回回應", async () => {
    let seenCookies: Array<{ name: string; value: string }> | null = null;
    const fake = createFakeAdminClient({
      user: { id: "user-admin" },
      rpc: (fn) => (fn === "is_admin" ? { data: true, error: null } : { data: null, error: null }),
    });

    const factory = (cookies: CookieMethodsServer) => {
      seenCookies = cookies.getAll() as Array<{ name: string; value: string }>;
      cookies.setAll?.(
        [{ name: "sb-access-token", value: "refreshed-token", options: { path: "/", httpOnly: true } }],
        {
          "Cache-Control": "private, no-cache, no-store, must-revalidate, max-age=0",
          Expires: "0",
          Pragma: "no-cache",
        },
      );
      return fake.client;
    };

    const req = new Request("http://localhost/api/admin/stats", {
      headers: { cookie: "sb-access-token=old-token; other=value" },
    });
    const session = await openAdminSession(req, factory);

    expect(session.ok).toBe(true);
    expect(seenCookies).toEqual([
      { name: "sb-access-token", value: "old-token" },
      { name: "other", value: "value" },
    ]);

    const res = session.applyCookies(Response.json({ ok: true }));
    expect(res.headers.get("Set-Cookie")).toContain("sb-access-token=refreshed-token");
    expect(res.headers.get("Set-Cookie")).toContain("HttpOnly");
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(res.headers.get("Pragma")).toBe("no-cache");
    expect(res.headers.get("Expires")).toBe("0");
  });

  it("未登入時回 unauthorized（401）且不呼叫 is_admin", async () => {
    const fake = createFakeAdminClient({
      user: null,
      authError: { status: 400, message: "Auth session missing!" },
    });

    const session = await openAdminSession(
      new Request("http://localhost/api/admin/rooms"),
      () => fake.client,
    );

    expect(session.ok).toBe(false);
    if (!session.ok) {
      expect(session.reason).toBe("unauthorized");
    }
    expect(fake.rpcCalls).toHaveLength(0);
  });

  it("已登入但非管理員時回 forbidden（403）", async () => {
    const fake = createFakeAdminClient({
      user: { id: "regular-user" },
      rpc: () => ({ data: false, error: null }),
    });

    const session = await openAdminSession(
      new Request("http://localhost/api/admin/rooms"),
      () => fake.client,
    );

    expect(session.ok).toBe(false);
    if (!session.ok) {
      expect(session.reason).toBe("forbidden");
    }
  });

  it("Auth 服務回 5xx 時回 internal_error", async () => {
    const fake = createFakeAdminClient({
      user: null,
      authError: { status: 503, message: "service unavailable" },
    });

    const session = await openAdminSession(
      new Request("http://localhost/api/admin/rooms"),
      () => fake.client,
    );

    expect(session.ok).toBe(false);
    if (!session.ok) {
      expect(session.reason).toBe("internal_error");
    }
  });
});

describe("後台資料層 CRUD 與 RPC", () => {
  it("題目模板支援清單、新增、編輯，並轉譯重複 key 與不存在", async () => {
    const fake = createFakeAdminClient({
      from: (table, op) => {
        expect(table).toBe("question_templates");
        if (op === "select") {
          return {
            data: [
              {
                id: TEMPLATE_ID,
                key: "end",
                text: "該散了嗎",
                default_threshold_pct: 50,
                is_active: true,
                sort_order: 1,
              },
            ],
            error: null,
          };
        }
        if (op === "insert") {
          return { data: null, error: { code: "23505" } };
        }
        return { data: null, error: null };
      },
    });

    const db = createAdminDb(fake.client);
    const listRes = await db.listTemplates();
    expect(listRes).toEqual({
      ok: true,
      data: [
        {
          id: TEMPLATE_ID,
          key: "end",
          text: "該散了嗎",
          defaultThresholdPct: 50,
          isActive: true,
          sortOrder: 1,
        },
      ],
    });

    const dupRes = await db.createTemplate({
      key: "end",
      text: "重複",
      defaultThresholdPct: 50,
      isActive: true,
      sortOrder: 2,
    });
    expect(dupRes).toEqual({ ok: false, reason: "conflict" });

    const missingRes = await db.updateTemplate(MISSING_ID, { isActive: false });
    expect(missingRes).toEqual({ ok: false, reason: "not_found" });
  });

  it("台詞支援 templateId=null 與 outcome 篩選，新增遇不存在模板轉為 invalid_input", async () => {
    const fake = createFakeAdminClient({
      from: (table, op) => {
        expect(table).toBe("closing_phrases");
        if (op === "select") {
          return {
            data: [
              {
                id: PHRASE_ID,
                template_id: null,
                outcome: "passed",
                text: "手機算好了：成立",
                is_active: true,
              },
            ],
            error: null,
          };
        }
        if (op === "insert") {
          return { data: null, error: { code: "23503" } };
        }
        if (op === "delete") {
          return { data: null, error: null };
        }
        return {
          data: {
            id: PHRASE_ID,
            template_id: null,
            outcome: "failed",
            text: "更新台詞",
            is_active: false,
          },
          error: null,
        };
      },
    });

    const db = createAdminDb(fake.client);
    const listRes = await db.listPhrases({ templateId: null, outcome: "passed" });
    expect(listRes.ok).toBe(true);
    expect(fake.fromCalls[0].filters).toEqual(
      expect.arrayContaining([
        { method: "is", args: ["template_id", null] },
        { method: "eq", args: ["outcome", "passed"] },
      ]),
    );

    const fkRes = await db.createPhrase({
      templateId: MISSING_ID,
      outcome: "passed",
      text: "新台詞",
      isActive: true,
    });
    expect(fkRes).toEqual({ ok: false, reason: "invalid_input" });

    const updateRes = await db.updatePhrase(PHRASE_ID, {
      outcome: "failed",
      text: "更新台詞",
      isActive: false,
    });
    expect(updateRes).toEqual({
      ok: true,
      data: {
        id: PHRASE_ID,
        templateId: null,
        outcome: "failed",
        text: "更新台詞",
        isActive: false,
      },
    });

    const deleteMissing = await db.deletePhrase(MISSING_ID);
    expect(deleteMissing).toEqual({ ok: false, reason: "not_found" });
  });

  it("關閉或刪除房間前檢查存在，找不到時回 not_found 且不呼叫寫入函式", async () => {
    const fake = createFakeAdminClient({
      rpc: (fn) => {
        if (fn === "admin_list_rooms") {
          return {
            data: [
              {
                id: ROOM_ID,
                code: "K7M2QX",
                name: "聚餐",
                type: "bill",
                status: "open",
                expected_total: 4,
                member_count: "4",
                question_count: "1",
                revealed_count: "0",
                created_at: "2026-12-20T10:00:00Z",
                closed_at: null,
              },
            ],
            error: null,
          };
        }
        return { data: null, error: null };
      },
    });

    const db = createAdminDb(fake.client);

    const roomsRes = await db.listRooms();
    expect(roomsRes).toEqual({
      ok: true,
      data: [
        {
          id: ROOM_ID,
          code: "K7M2QX",
          name: "聚餐",
          type: "bill",
          status: "open",
          expectedTotal: 4,
          memberCount: 4,
          questionCount: 1,
          revealedCount: 0,
          createdAt: "2026-12-20T10:00:00Z",
          closedAt: null,
        },
      ],
    });

    const missingClose = await db.closeRoom(MISSING_ID);
    expect(missingClose).toEqual({ ok: false, reason: "not_found" });
    expect(fake.rpcCalls.some((c) => c.fn === "admin_close_room")).toBe(false);

    const missingDelete = await db.deleteRoom(MISSING_ID);
    expect(missingDelete).toEqual({ ok: false, reason: "not_found" });
    expect(fake.rpcCalls.some((c) => c.fn === "admin_delete_room")).toBe(false);

    expect(await db.closeRoom(ROOM_ID)).toEqual({
      ok: true,
      data: { id: ROOM_ID, roomStatus: "closed" },
    });
    expect(await db.deleteRoom(ROOM_ID)).toEqual({
      ok: true,
      data: { id: ROOM_ID },
    });
  });

  it("數據摘要正確轉換 camelCase 與數值欄位，不含票數", async () => {
    const fake = createFakeAdminClient({
      rpc: () => ({
        data: {
          bill_rooms: "3",
          signal_rooms: 2,
          questions: [
            {
              template_id: TEMPLATE_ID,
              text: "該散了嗎",
              uses: "5",
              revealed: 4,
              pass_rate: "0.75",
              avg_seconds_to_reveal: "180",
            },
            {
              template_id: null,
              text: "自訂題目",
              uses: 1,
              revealed: 0,
              pass_rate: null,
              avg_seconds_to_reveal: null,
            },
          ],
        },
        error: null,
      }),
    });

    const db = createAdminDb(fake.client);
    const res = await db.getStats();
    expect(res).toEqual({
      ok: true,
      data: {
        billRooms: 3,
        signalRooms: 2,
        questions: [
          {
            templateId: TEMPLATE_ID,
            text: "該散了嗎",
            uses: 5,
            revealed: 4,
            passRate: 0.75,
            avgSecondsToReveal: 180,
          },
          {
            templateId: null,
            text: "自訂題目",
            uses: 1,
            revealed: 0,
            passRate: null,
            avgSecondsToReveal: null,
          },
        ],
      },
    });
  });
});

describe("後台輸入驗證", () => {
  it("題目模板驗證 key、文字 1 到 40 字、預設門檻 1 到 100", () => {
    const ok = createQuestionTemplateBodySchema.safeParse({
      key: "go_home_1",
      text: " 該散了嗎 ",
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.text).toBe("該散了嗎");
      expect(ok.data.defaultThresholdPct).toBe(50);
      expect(ok.data.isActive).toBe(true);
      expect(ok.data.sortOrder).toBe(0);
    }

    expect(
      createQuestionTemplateBodySchema.safeParse({
        key: "BAD-KEY",
        text: "題目",
      }).success,
    ).toBe(false);
    expect(
      createQuestionTemplateBodySchema.safeParse({
        key: "blank",
        text: "   ",
      }).success,
    ).toBe(false);
    expect(
      createQuestionTemplateBodySchema.safeParse({
        key: "too_long",
        text: "字".repeat(41),
      }).success,
    ).toBe(false);
    expect(
      createQuestionTemplateBodySchema.safeParse({
        key: "bad_pct",
        text: "題目",
        defaultThresholdPct: 0,
      }).success,
    ).toBe(false);
    expect(
      createQuestionTemplateBodySchema.safeParse({
        key: "bad_pct",
        text: "題目",
        defaultThresholdPct: 101,
      }).success,
    ).toBe(false);
    expect(updateQuestionTemplateBodySchema.safeParse({}).success).toBe(false);
    expect(
      updateQuestionTemplateBodySchema.safeParse({ id: TEMPLATE_ID }).success,
    ).toBe(false);
  });

  it("台詞驗證文字 1 到 60 字、結果、空 PATCH 與查詢篩選", () => {
    const ok = createClosingPhraseBodySchema.safeParse({
      outcome: "passed",
      text: " 可以散了 ",
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.templateId).toBeNull();
      expect(ok.data.isActive).toBe(true);
      expect(ok.data.text).toBe("可以散了");
    }

    expect(
      createClosingPhraseBodySchema.safeParse({
        outcome: "other",
        text: "台詞",
      }).success,
    ).toBe(false);
    expect(
      createClosingPhraseBodySchema.safeParse({
        outcome: "passed",
        text: "字".repeat(61),
      }).success,
    ).toBe(false);
    expect(updateClosingPhraseBodySchema.safeParse({}).success).toBe(false);

    expect(
      parsePhrasesFilter(
        new URL("http://localhost/api/admin/phrases?templateId=null&outcome=failed"),
      ),
    ).toEqual({
      ok: true,
      filter: { templateId: null, outcome: "failed" },
    });
    expect(
      parsePhrasesFilter(
        new URL(`http://localhost/api/admin/phrases?templateId=${TEMPLATE_ID}`),
      ),
    ).toEqual({
      ok: true,
      filter: { templateId: TEMPLATE_ID },
    });
    expect(
      parsePhrasesFilter(
        new URL("http://localhost/api/admin/phrases?templateId=bad"),
      ),
    ).toEqual({ ok: false });
    expect(
      parsePhrasesFilter(
        new URL("http://localhost/api/admin/phrases?outcome=maybe"),
      ),
    ).toEqual({ ok: false });
  });
});
