import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AdminDb,
  AdminSessionResult,
  ClosingPhraseRecord,
  QuestionTemplateRecord,
} from "@/lib/db/types";

const TEMPLATE_1_ID = "10000000-0000-0000-0000-000000000001";
const PHRASE_1_ID = "20000000-0000-0000-0000-000000000001";
const MISSING_ID = "99999999-9999-9999-9999-999999999999";

const state = vi.hoisted(() => ({
  authMode: "admin" as "anon" | "user" | "admin",
  templates: new Map<string, QuestionTemplateRecord>(),
  phrases: new Map<string, ClosingPhraseRecord>(),
  appliedCookieCount: 0,
  nextSeq: 10,
}));

function makeFakeDb(): AdminDb {
  return {
    listTemplates: vi.fn(async () => ({
      ok: true as const,
      data: Array.from(state.templates.values()),
    })),
    createTemplate: vi.fn(async (input) => {
      const exists = Array.from(state.templates.values()).some(
        (t) => t.key === input.key,
      );
      if (exists) {
        return { ok: false as const, reason: "conflict" as const };
      }
      state.nextSeq += 1;
      const id = `10000000-0000-0000-0000-${String(state.nextSeq).padStart(12, "0")}`;
      const record: QuestionTemplateRecord = { id, ...input };
      state.templates.set(id, record);
      return { ok: true as const, data: record };
    }),
    updateTemplate: vi.fn(async (id, input) => {
      const existing = state.templates.get(id);
      if (!existing) {
        return { ok: false as const, reason: "not_found" as const };
      }
      if (
        input.key !== undefined &&
        input.key !== existing.key &&
        Array.from(state.templates.values()).some((t) => t.key === input.key)
      ) {
        return { ok: false as const, reason: "conflict" as const };
      }
      const updated: QuestionTemplateRecord = {
        ...existing,
        ...input,
      };
      state.templates.set(id, updated);
      return { ok: true as const, data: updated };
    }),
    listPhrases: vi.fn(async (filter = {}) => {
      const items = Array.from(state.phrases.values()).filter((p) => {
        if (filter.templateId === null && p.templateId !== null) return false;
        if (
          typeof filter.templateId === "string" &&
          p.templateId !== filter.templateId
        ) {
          return false;
        }
        if (filter.outcome !== undefined && p.outcome !== filter.outcome) {
          return false;
        }
        return true;
      });
      return { ok: true as const, data: items };
    }),
    createPhrase: vi.fn(async (input) => {
      if (input.templateId !== null && !state.templates.has(input.templateId)) {
        return { ok: false as const, reason: "invalid_input" as const };
      }
      state.nextSeq += 1;
      const id = `20000000-0000-0000-0000-${String(state.nextSeq).padStart(12, "0")}`;
      const record: ClosingPhraseRecord = { id, ...input };
      state.phrases.set(id, record);
      return { ok: true as const, data: record };
    }),
    updatePhrase: vi.fn(async (id, input) => {
      const existing = state.phrases.get(id);
      if (!existing) {
        return { ok: false as const, reason: "not_found" as const };
      }
      if (
        input.templateId !== undefined &&
        input.templateId !== null &&
        !state.templates.has(input.templateId)
      ) {
        return { ok: false as const, reason: "invalid_input" as const };
      }
      const updated: ClosingPhraseRecord = {
        ...existing,
        ...input,
      };
      state.phrases.set(id, updated);
      return { ok: true as const, data: updated };
    }),
    deletePhrase: vi.fn(async (id) => {
      if (!state.phrases.delete(id)) {
        return { ok: false as const, reason: "not_found" as const };
      }
      return { ok: true as const, data: { id } };
    }),
    listRooms: vi.fn(async () => ({ ok: true as const, data: [] })),
    closeRoom: vi.fn(async () => ({ ok: false as const, reason: "not_found" as const })),
    deleteRoom: vi.fn(async () => ({ ok: false as const, reason: "not_found" as const })),
    getStats: vi.fn(async () => ({
      ok: true as const,
      data: { billRooms: 0, signalRooms: 0, tripRooms: 0, questions: [] },
    })),
  };
}

vi.mock("@/lib/db/admin", () => ({
  openAdminSession: vi.fn(async (): Promise<AdminSessionResult> => {
    const applyCookies = (response: Response) => {
      state.appliedCookieCount += 1;
      return response;
    };
    if (state.authMode === "anon") {
      return { ok: false, reason: "unauthorized", applyCookies };
    }
    if (state.authMode === "user") {
      return { ok: false, reason: "forbidden", applyCookies };
    }
    return { ok: true, db: makeFakeDb(), applyCookies };
  }),
}));

import {
  DELETE as deletePhrase,
  PATCH as patchPhrase,
} from "@/app/api/admin/phrases/[id]/route";
import { GET as getPhrases, POST as postPhrase } from "@/app/api/admin/phrases/route";
import { PATCH as patchTemplate } from "@/app/api/admin/templates/[id]/route";
import {
  GET as getTemplates,
  POST as postTemplate,
} from "@/app/api/admin/templates/route";

beforeEach(() => {
  state.authMode = "admin";
  state.appliedCookieCount = 0;
  state.nextSeq = 10;
  state.templates.clear();
  state.phrases.clear();

  state.templates.set(TEMPLATE_1_ID, {
    id: TEMPLATE_1_ID,
    key: "end",
    text: "該散了嗎",
    defaultThresholdPct: 50,
    isActive: true,
    sortOrder: 1,
  });
  state.phrases.set(PHRASE_1_ID, {
    id: PHRASE_1_ID,
    templateId: TEMPLATE_1_ID,
    outcome: "passed",
    text: "可以散了",
    isActive: true,
  });
});

function jsonReq(url: string, method: string, body?: unknown) {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("後台題目模板 API", () => {
  it("所有題目模板端點未登入回 401，非管理員回 403，且套用 cookie", async () => {
    state.authMode = "anon";
    const anonResponses = await Promise.all([
      getTemplates(new Request("http://localhost/api/admin/templates")),
      postTemplate(
        jsonReq("http://localhost/api/admin/templates", "POST", {
          key: "new_q",
          text: "新題目",
        }),
      ),
      patchTemplate(
        jsonReq(`http://localhost/api/admin/templates/${TEMPLATE_1_ID}`, "PATCH", {
          isActive: false,
        }),
        { params: Promise.resolve({ id: TEMPLATE_1_ID }) },
      ),
    ]);
    for (const res of anonResponses) {
      expect(res.status).toBe(401);
      expect((await res.json()).error).toBe("unauthorized");
    }

    state.authMode = "user";
    const userResponses = await Promise.all([
      getTemplates(new Request("http://localhost/api/admin/templates")),
      postTemplate(
        jsonReq("http://localhost/api/admin/templates", "POST", {
          key: "new_q",
          text: "新題目",
        }),
      ),
      patchTemplate(
        jsonReq(`http://localhost/api/admin/templates/${TEMPLATE_1_ID}`, "PATCH", {
          isActive: false,
        }),
        { params: Promise.resolve({ id: TEMPLATE_1_ID }) },
      ),
    ]);
    for (const res of userResponses) {
      expect(res.status).toBe(403);
      expect((await res.json()).error).toBe("forbidden");
    }
    expect(state.appliedCookieCount).toBe(6);
  });

  it("清單、新增、編輯（含停用與設預設門檻）成功，標頭含 no-store", async () => {
    const listRes = await getTemplates(
      new Request("http://localhost/api/admin/templates"),
    );
    expect(listRes.status).toBe(200);
    expect(listRes.headers.get("Cache-Control")).toBe("no-store");
    expect((await listRes.json()).templates).toHaveLength(1);

    const createRes = await postTemplate(
      jsonReq("http://localhost/api/admin/templates", "POST", {
        key: "after",
        text: " 要續攤嗎 ",
        defaultThresholdPct: 60,
        sortOrder: 2,
      }),
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()).template as QuestionTemplateRecord;
    expect(created.text).toBe("要續攤嗎");
    expect(created.defaultThresholdPct).toBe(60);
    expect(created.isActive).toBe(true);

    const patchRes = await patchTemplate(
      jsonReq(`http://localhost/api/admin/templates/${created.id}`, "PATCH", {
        isActive: false,
        defaultThresholdPct: 75,
      }),
      { params: Promise.resolve({ id: created.id }) },
    );
    expect(patchRes.status).toBe(200);
    const updated = (await patchRes.json()).template as QuestionTemplateRecord;
    expect(updated.isActive).toBe(false);
    expect(updated.defaultThresholdPct).toBe(75);
  });

  it("重複 key 回 409，格式錯誤回 400，不存在或壞 UUID 回 404", async () => {
    const dupRes = await postTemplate(
      jsonReq("http://localhost/api/admin/templates", "POST", {
        key: "end",
        text: "重複",
      }),
    );
    expect(dupRes.status).toBe(409);

    await postTemplate(
      jsonReq("http://localhost/api/admin/templates", "POST", {
        key: "other",
        text: "另一題",
      }),
    );
    const dupPatchRes = await patchTemplate(
      jsonReq(`http://localhost/api/admin/templates/${TEMPLATE_1_ID}`, "PATCH", {
        key: "other",
      }),
      { params: Promise.resolve({ id: TEMPLATE_1_ID }) },
    );
    expect(dupPatchRes.status).toBe(409);

    const badJson = await postTemplate(
      new Request("http://localhost/api/admin/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{bad",
      }),
    );
    expect(badJson.status).toBe(400);

    const badInput = await postTemplate(
      jsonReq("http://localhost/api/admin/templates", "POST", {
        key: "bad",
        text: "字".repeat(41),
      }),
    );
    expect(badInput.status).toBe(400);

    const emptyPatch = await patchTemplate(
      jsonReq(`http://localhost/api/admin/templates/${TEMPLATE_1_ID}`, "PATCH", {}),
      { params: Promise.resolve({ id: TEMPLATE_1_ID }) },
    );
    expect(emptyPatch.status).toBe(400);

    const badUuid = await patchTemplate(
      jsonReq("http://localhost/api/admin/templates/not-uuid", "PATCH", {
        isActive: false,
      }),
      { params: Promise.resolve({ id: "not-uuid" }) },
    );
    expect(badUuid.status).toBe(404);

    const missing = await patchTemplate(
      jsonReq(`http://localhost/api/admin/templates/${MISSING_ID}`, "PATCH", {
        isActive: false,
      }),
      { params: Promise.resolve({ id: MISSING_ID }) },
    );
    expect(missing.status).toBe(404);
  });
});

describe("後台台詞 API", () => {
  it("所有台詞端點未登入回 401，非管理員回 403，且套用 cookie", async () => {
    state.authMode = "anon";
    const anonResponses = await Promise.all([
      getPhrases(new Request("http://localhost/api/admin/phrases")),
      postPhrase(
        jsonReq("http://localhost/api/admin/phrases", "POST", {
          outcome: "passed",
          text: "測試",
        }),
      ),
      patchPhrase(
        jsonReq(`http://localhost/api/admin/phrases/${PHRASE_1_ID}`, "PATCH", {
          isActive: false,
        }),
        { params: Promise.resolve({ id: PHRASE_1_ID }) },
      ),
      deletePhrase(
        new Request(`http://localhost/api/admin/phrases/${PHRASE_1_ID}`, {
          method: "DELETE",
        }),
        { params: Promise.resolve({ id: PHRASE_1_ID }) },
      ),
    ]);
    for (const res of anonResponses) {
      expect(res.status).toBe(401);
      expect((await res.json()).error).toBe("unauthorized");
    }

    state.authMode = "user";
    const userResponses = await Promise.all([
      getPhrases(new Request("http://localhost/api/admin/phrases")),
      postPhrase(
        jsonReq("http://localhost/api/admin/phrases", "POST", {
          outcome: "passed",
          text: "測試",
        }),
      ),
      patchPhrase(
        jsonReq(`http://localhost/api/admin/phrases/${PHRASE_1_ID}`, "PATCH", {
          isActive: false,
        }),
        { params: Promise.resolve({ id: PHRASE_1_ID }) },
      ),
      deletePhrase(
        new Request(`http://localhost/api/admin/phrases/${PHRASE_1_ID}`, {
          method: "DELETE",
        }),
        { params: Promise.resolve({ id: PHRASE_1_ID }) },
      ),
    ]);
    for (const res of userResponses) {
      expect(res.status).toBe(403);
      expect((await res.json()).error).toBe("forbidden");
    }
    expect(state.appliedCookieCount).toBe(8);
  });

  it("清單篩選、新增（含通用台詞）、編輯停用、刪除成功", async () => {
    const createRes = await postPhrase(
      jsonReq("http://localhost/api/admin/phrases", "POST", {
        outcome: "failed",
        text: "手機算好了：不成立",
      }),
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()).phrase as ClosingPhraseRecord;
    expect(created.templateId).toBeNull();

    const genericList = await getPhrases(
      new Request(
        "http://localhost/api/admin/phrases?templateId=null&outcome=failed",
      ),
    );
    expect(genericList.status).toBe(200);
    expect((await genericList.json()).phrases).toEqual([created]);

    const patchRes = await patchPhrase(
      jsonReq(`http://localhost/api/admin/phrases/${created.id}`, "PATCH", {
        isActive: false,
        text: "先不成立",
      }),
      { params: Promise.resolve({ id: created.id }) },
    );
    expect(patchRes.status).toBe(200);
    expect((await patchRes.json()).phrase).toMatchObject({
      isActive: false,
      text: "先不成立",
    });

    const delRes = await deletePhrase(
      new Request(`http://localhost/api/admin/phrases/${created.id}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: created.id }) },
    );
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ status: "ok", id: created.id });
  });

  it("格式錯誤回 400，不存在模板回 400，不存在台詞或壞 UUID 回 404", async () => {
    const badFilter = await getPhrases(
      new Request("http://localhost/api/admin/phrases?outcome=invalid"),
    );
    expect(badFilter.status).toBe(400);

    const missingTemplate = await postPhrase(
      jsonReq("http://localhost/api/admin/phrases", "POST", {
        templateId: MISSING_ID,
        outcome: "passed",
        text: "無效模板",
      }),
    );
    expect(missingTemplate.status).toBe(400);

    const badText = await postPhrase(
      jsonReq("http://localhost/api/admin/phrases", "POST", {
        outcome: "passed",
        text: "   ",
      }),
    );
    expect(badText.status).toBe(400);

    const badPatch = await patchPhrase(
      jsonReq(`http://localhost/api/admin/phrases/${PHRASE_1_ID}`, "PATCH", {}),
      { params: Promise.resolve({ id: PHRASE_1_ID }) },
    );
    expect(badPatch.status).toBe(400);

    const missingTemplatePatch = await patchPhrase(
      jsonReq(`http://localhost/api/admin/phrases/${PHRASE_1_ID}`, "PATCH", {
        templateId: MISSING_ID,
      }),
      { params: Promise.resolve({ id: PHRASE_1_ID }) },
    );
    expect(missingTemplatePatch.status).toBe(400);

    const badUuidPatch = await patchPhrase(
      jsonReq("http://localhost/api/admin/phrases/bad-id", "PATCH", {
        isActive: false,
      }),
      { params: Promise.resolve({ id: "bad-id" }) },
    );
    expect(badUuidPatch.status).toBe(404);

    const missingPhrase = await patchPhrase(
      jsonReq(`http://localhost/api/admin/phrases/${MISSING_ID}`, "PATCH", {
        isActive: false,
      }),
      { params: Promise.resolve({ id: MISSING_ID }) },
    );
    expect(missingPhrase.status).toBe(404);

    const badUuidDel = await deletePhrase(
      new Request("http://localhost/api/admin/phrases/bad-id", {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: "bad-id" }) },
    );
    expect(badUuidDel.status).toBe(404);

    const missingDel = await deletePhrase(
      new Request(`http://localhost/api/admin/phrases/${MISSING_ID}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: MISSING_ID }) },
    );
    expect(missingDel.status).toBe(404);
  });
});
