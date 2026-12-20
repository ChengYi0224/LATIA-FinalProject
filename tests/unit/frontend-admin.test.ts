import { afterEach, describe, expect, it, vi } from "vitest";
import { hasSupabaseAuthCookie } from "@/proxy";
import {
  closeAdminRoom,
  createAdminPhrase,
  createAdminTemplate,
  deleteAdminPhrase,
  deleteAdminRoom,
  fetchAdminPhrases,
  fetchAdminRooms,
  fetchAdminStats,
  fetchAdminTemplates,
  getAdminErrorMessage,
  updateAdminPhrase,
  updateAdminTemplate,
} from "@/components/client/admin-api";
import {
  filterRooms,
  formatDurationSeconds,
  formatPassRate,
  formatRoomDate,
  groupPhrasesByOutcome,
  validatePhraseDraft,
  validateTemplateDraft,
} from "@/components/client/admin-form";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("後台 proxy auth cookie 檢查", () => {
  it("辨識單一與分塊的 Supabase auth cookie", () => {
    expect(hasSupabaseAuthCookie([])).toBe(false);
    expect(hasSupabaseAuthCookie(["theme", "session_id"])).toBe(false);
    expect(hasSupabaseAuthCookie(["sb-abcdef-auth-token"])).toBe(true);
    expect(hasSupabaseAuthCookie(["sb-abcdef-auth-token.0"])).toBe(true);
    expect(hasSupabaseAuthCookie(["sb-my-proj-auth-token.1"])).toBe(true);
  });
});

describe("後台表單驗證與格式化", () => {
  it("驗證題目模板欄位（代號、字數、門檻、排序）", () => {
    expect(
      validateTemplateDraft({
        key: "end_early",
        text: "該散了嗎",
        defaultThresholdPct: 50,
        sortOrder: 1,
        isActive: true,
      }),
    ).toBeNull();

    const invalid = validateTemplateDraft({
      key: "Bad-Key!",
      text: "   ",
      defaultThresholdPct: 0,
      sortOrder: 1.5,
      isActive: true,
    });
    expect(invalid?.key).toBeTruthy();
    expect(invalid?.text).toBeTruthy();
    expect(invalid?.defaultThresholdPct).toBeTruthy();
    expect(invalid?.sortOrder).toBeTruthy();

    const tooLong = validateTemplateDraft({
      key: "ok_key",
      text: "字".repeat(41),
      defaultThresholdPct: 101,
      sortOrder: 0,
      isActive: true,
    });
    expect(tooLong?.text).toBeTruthy();
    expect(tooLong?.defaultThresholdPct).toBeTruthy();
  });

  it("驗證台詞欄位（1 到 60 字，拒絕空白與 NUL）", () => {
    expect(
      validatePhraseDraft({
        templateId: null,
        outcome: "passed",
        text: "可以散了",
        isActive: true,
      }),
    ).toBeNull();

    expect(
      validatePhraseDraft({
        templateId: null,
        outcome: "failed",
        text: "  ",
        isActive: true,
      })?.text,
    ).toBe("1 到 60 字");

    expect(
      validatePhraseDraft({
        templateId: null,
        outcome: "failed",
        text: "字".repeat(61),
        isActive: true,
      })?.text,
    ).toBe("1 到 60 字");

    expect(
      validatePhraseDraft({
        templateId: null,
        outcome: "failed",
        text: "abc\u0000def",
        isActive: true,
      })?.text,
    ).toBe("1 到 60 字");
  });

  it("依成立與不成立分組台詞", () => {
    const grouped = groupPhrasesByOutcome([
      { id: "1", templateId: null, outcome: "passed", text: "A", isActive: true },
      { id: "2", templateId: null, outcome: "failed", text: "B", isActive: false },
      { id: "3", templateId: null, outcome: "passed", text: "C", isActive: true },
    ]);
    expect(grouped.passed.map((item) => item.id)).toEqual(["1", "3"]);
    expect(grouped.failed.map((item) => item.id)).toEqual(["2"]);
  });

  it("篩選房間狀態", () => {
    const rooms = [
      {
        id: "r1",
        code: "ABCDEF",
        name: "A",
        type: "bill" as const,
        status: "open" as const,
        expectedTotal: 4,
        memberCount: 4,
        questionCount: 1,
        revealedCount: 0,
        createdAt: "2026-12-20T10:00:00Z",
        closedAt: null,
      },
      {
        id: "r2",
        code: "GHJKMN",
        name: "B",
        type: "signal" as const,
        status: "closed" as const,
        expectedTotal: 5,
        memberCount: 0,
        questionCount: 1,
        revealedCount: 1,
        createdAt: "2026-12-20T11:00:00Z",
        closedAt: "2026-12-20T12:00:00Z",
      },
    ];
    expect(filterRooms(rooms, "all")).toHaveLength(2);
    expect(filterRooms(rooms, "open").map((r) => r.id)).toEqual(["r1"]);
    expect(filterRooms(rooms, "closed").map((r) => r.id)).toEqual(["r2"]);
  });

  it("格式化成立率、揭曉時長與日期", () => {
    expect(formatPassRate(null)).toBe("—");
    expect(formatPassRate(0.754)).toBe("75%");
    expect(formatPassRate(1.2)).toBe("100%");

    expect(formatDurationSeconds(null)).toBe("—");
    expect(formatDurationSeconds(-5)).toBe("—");
    expect(formatDurationSeconds(45)).toBe("45 秒");
    expect(formatDurationSeconds(180)).toBe("3 分");
    expect(formatDurationSeconds(3600)).toBe("1 時");
    expect(formatDurationSeconds(5400)).toBe("1 時 30 分");

    expect(formatRoomDate(null)).toBe("—");
    expect(formatRoomDate("not-a-date")).toBe("—");
    expect(formatRoomDate("2026-12-20T10:05:00Z")).toMatch(/^\d{2}\/\d{2} \d{2}:\d{2}$/);
  });
});

describe("後台 API 用戶端", () => {
  it("對應錯誤碼轉為白話訊息", () => {
    expect(getAdminErrorMessage("unauthorized")).toBe("請重新登入");
    expect(getAdminErrorMessage("forbidden")).toBe("沒有權限");
    expect(getAdminErrorMessage("conflict")).toBe("代號重複");
    expect(getAdminErrorMessage("invalid_input")).toBe("內容有誤");
    expect(getAdminErrorMessage("not_found")).toBe("找不到資料");
    expect(getAdminErrorMessage("unknown")).toBe("暫時連不上，晚點再試");
  });

  it("呼叫各後台端點時使用正確網址、方法與篩選參數", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await fetchAdminTemplates();
    await createAdminTemplate({
      key: "go_home",
      text: "該散了嗎",
      defaultThresholdPct: 60,
      isActive: true,
      sortOrder: 1,
    });
    await updateAdminTemplate("t-1", { isActive: false });
    await fetchAdminPhrases({ templateId: null, outcome: "passed" });
    await createAdminPhrase({
      templateId: null,
      outcome: "failed",
      text: "先不急",
      isActive: true,
    });
    await updateAdminPhrase("p-1", { text: "再坐一下" });
    await deleteAdminPhrase("p-1");
    await fetchAdminRooms();
    await closeAdminRoom("r-1");
    await deleteAdminRoom("r-1");
    await fetchAdminStats();

    expect(fetchMock.mock.calls.map((call) => [call[0], call[1]?.method ?? "GET"])).toEqual([
      ["/api/admin/templates", "GET"],
      ["/api/admin/templates", "POST"],
      ["/api/admin/templates/t-1", "PATCH"],
      ["/api/admin/phrases?templateId=null&outcome=passed", "GET"],
      ["/api/admin/phrases", "POST"],
      ["/api/admin/phrases/p-1", "PATCH"],
      ["/api/admin/phrases/p-1", "DELETE"],
      ["/api/admin/rooms", "GET"],
      ["/api/admin/rooms/r-1/close", "POST"],
      ["/api/admin/rooms/r-1", "DELETE"],
      ["/api/admin/stats", "GET"],
    ]);
  });

  it("正確處理 401、403、409 與網路錯誤", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 })),
    );
    const r401 = await fetchAdminRooms();
    expect(r401).toEqual({
      ok: false,
      status: 401,
      error: "unauthorized",
      message: "請重新登入",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "forbidden" }), { status: 403 })),
    );
    const r403 = await fetchAdminStats();
    expect(r403.ok).toBe(false);
    if (!r403.ok) {
      expect(r403.status).toBe(403);
      expect(r403.error).toBe("forbidden");
    }

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "conflict" }), { status: 409 })),
    );
    const r409 = await createAdminTemplate({
      key: "dup",
      text: "重複",
      defaultThresholdPct: 50,
      isActive: true,
      sortOrder: 0,
    });
    expect(r409.ok).toBe(false);
    if (!r409.ok) {
      expect(r409.status).toBe(409);
      expect(r409.message).toBe("代號重複");
    }

    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("offline");
    }));
    const netErr = await fetchAdminTemplates();
    expect(netErr).toEqual({
      ok: false,
      status: 0,
      error: "network_error",
      message: "連不上網路",
    });
  });
});
