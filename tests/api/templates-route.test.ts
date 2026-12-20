import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicTemplatesQueryResult, QuestionTemplateRecord } from "@/lib/db/types";

const state = vi.hoisted(() => ({
  templates: [] as QuestionTemplateRecord[],
  forcedFailure: null as "internal_error" | null,
}));

vi.mock("@/lib/db/templates", () => ({
  listActiveTemplates: vi.fn(async (): Promise<PublicTemplatesQueryResult> => {
    if (state.forcedFailure) {
      return { ok: false, reason: state.forcedFailure };
    }
    const active = state.templates
      .filter((t) => t.isActive)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.key.localeCompare(b.key))
      .map(({ id, text, defaultThresholdPct }) => ({
        id,
        text,
        defaultThresholdPct,
      }));
    return { ok: true, templates: active };
  }),
}));

import { GET } from "@/app/api/templates/route";

const ALLOWED_TEMPLATE_KEYS = ["defaultThresholdPct", "id", "text"];

beforeEach(() => {
  state.forcedFailure = null;
  state.templates = [
    {
      id: "10000000-0000-0000-0000-000000000002",
      key: "after",
      text: "要續攤嗎",
      defaultThresholdPct: 60,
      isActive: true,
      sortOrder: 2,
    },
    {
      id: "10000000-0000-0000-0000-000000000003",
      key: "hidden",
      text: "停用中的模板",
      defaultThresholdPct: 50,
      isActive: false,
      sortOrder: 0,
    },
    {
      id: "10000000-0000-0000-0000-000000000001",
      key: "end",
      text: "該散了嗎",
      defaultThresholdPct: 50,
      isActive: true,
      sortOrder: 1,
    },
  ];
});

describe("GET /api/templates", () => {
  it("任何人都能呼叫，回傳啟用中的模板、固定排序且只含公開欄位", async () => {
    const res = await GET(new Request("http://localhost/api/templates"));

    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");

    const body = (await res.json()) as {
      templates: Array<Record<string, unknown>>;
    };
    expect(Object.keys(body)).toEqual(["templates"]);
    expect(body.templates).toEqual([
      {
        id: "10000000-0000-0000-0000-000000000001",
        text: "該散了嗎",
        defaultThresholdPct: 50,
      },
      {
        id: "10000000-0000-0000-0000-000000000002",
        text: "要續攤嗎",
        defaultThresholdPct: 60,
      },
    ]);

    for (const template of body.templates) {
      expect(Object.keys(template).sort()).toEqual(ALLOWED_TEMPLATE_KEYS);
    }
  });

  it("停用的模板不出現在結果中", async () => {
    const res = await GET(new Request("http://localhost/api/templates"));
    const body = (await res.json()) as {
      templates: Array<{ id: string; text: string }>;
    };

    expect(res.status).toBe(200);
    expect(body.templates.some((t) => t.text === "停用中的模板")).toBe(false);
  });

  it("沒有啟用中的模板時回傳空陣列", async () => {
    state.templates = [];
    const emptyRes = await GET(new Request("http://localhost/api/templates"));
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.headers.get("Cache-Control")).toBe("no-store");
    expect(await emptyRes.json()).toEqual({ templates: [] });

    state.templates = [
      {
        id: "10000000-0000-0000-0000-000000000003",
        key: "hidden",
        text: "停用中的模板",
        defaultThresholdPct: 50,
        isActive: false,
        sortOrder: 0,
      },
    ];
    const allInactiveRes = await GET(new Request("http://localhost/api/templates"));
    expect(allInactiveRes.status).toBe(200);
    expect(await allInactiveRes.json()).toEqual({ templates: [] });
  });

  it("資料庫錯誤時回傳 500 internal_error", async () => {
    state.forcedFailure = "internal_error";

    const res = await GET(new Request("http://localhost/api/templates"));
    expect(res.status).toBe(500);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ error: "internal_error" });
  });
});
