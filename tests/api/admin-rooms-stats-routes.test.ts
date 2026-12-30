import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AdminDb,
  AdminRoomRecord,
  AdminSessionResult,
  AdminStatsRecord,
} from "@/lib/db/types";

const ROOM_OPEN_ID = "30000000-0000-0000-0000-000000000001";
const ROOM_CLOSED_ID = "30000000-0000-0000-0000-000000000002";
const MISSING_ID = "99999999-9999-9999-9999-999999999999";

const state = vi.hoisted(() => ({
  authMode: "admin" as "anon" | "user" | "admin",
  rooms: new Map<string, AdminRoomRecord>(),
  stats: null as AdminStatsRecord | null,
  appliedCookieCount: 0,
  dbFailure: null as "forbidden" | "internal_error" | null,
}));

function makeFakeDb(): AdminDb {
  return {
    listTemplates: vi.fn(async () => ({ ok: true as const, data: [] })),
    createTemplate: vi.fn(async () => ({
      ok: false as const,
      reason: "internal_error" as const,
    })),
    updateTemplate: vi.fn(async () => ({
      ok: false as const,
      reason: "not_found" as const,
    })),
    listPhrases: vi.fn(async () => ({ ok: true as const, data: [] })),
    createPhrase: vi.fn(async () => ({
      ok: false as const,
      reason: "internal_error" as const,
    })),
    updatePhrase: vi.fn(async () => ({
      ok: false as const,
      reason: "not_found" as const,
    })),
    deletePhrase: vi.fn(async () => ({
      ok: false as const,
      reason: "not_found" as const,
    })),
    listRooms: vi.fn(async () => {
      if (state.dbFailure) {
        return { ok: false as const, reason: state.dbFailure };
      }
      return { ok: true as const, data: Array.from(state.rooms.values()) };
    }),
    closeRoom: vi.fn(async (id) => {
      if (state.dbFailure) {
        return { ok: false as const, reason: state.dbFailure };
      }
      const room = state.rooms.get(id);
      if (!room) {
        return { ok: false as const, reason: "not_found" as const };
      }
      if (room.status === "open") {
        room.status = "closed";
        room.closedAt = "2026-12-20T12:00:00Z";
      }
      return { ok: true as const, data: { id, roomStatus: "closed" as const } };
    }),
    deleteRoom: vi.fn(async (id) => {
      if (state.dbFailure) {
        return { ok: false as const, reason: state.dbFailure };
      }
      if (!state.rooms.delete(id)) {
        return { ok: false as const, reason: "not_found" as const };
      }
      return { ok: true as const, data: { id } };
    }),
    getStats: vi.fn(async () => {
      if (state.dbFailure) {
        return { ok: false as const, reason: state.dbFailure };
      }
      return { ok: true as const, data: state.stats! };
    }),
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

import { POST as postCloseRoom } from "@/app/api/admin/rooms/[id]/close/route";
import { DELETE as deleteRoom } from "@/app/api/admin/rooms/[id]/route";
import { GET as getRooms } from "@/app/api/admin/rooms/route";
import { GET as getStats } from "@/app/api/admin/stats/route";

beforeEach(() => {
  state.authMode = "admin";
  state.appliedCookieCount = 0;
  state.dbFailure = null;
  state.rooms.clear();

  state.rooms.set(ROOM_OPEN_ID, {
    id: ROOM_OPEN_ID,
    code: "K7M2QX",
    name: "聚餐分帳",
    type: "bill",
    status: "open",
    expectedTotal: 5,
    memberCount: 5,
    questionCount: 2,
    revealedCount: 1,
    createdAt: "2026-12-20T10:00:00Z",
    closedAt: null,
  });
  state.rooms.set(ROOM_CLOSED_ID, {
    id: ROOM_CLOSED_ID,
    code: "WXYZBB",
    name: "已關閉房",
    type: "signal",
    status: "closed",
    expectedTotal: 4,
    memberCount: 0,
    questionCount: 1,
    revealedCount: 0,
    createdAt: "2026-12-20T09:00:00Z",
    closedAt: "2026-12-20T11:00:00Z",
  });
  state.stats = {
    billRooms: 1,
    signalRooms: 1,
    tripRooms: 1,
    questions: [
      {
        templateId: "10000000-0000-0000-0000-000000000001",
        text: "該散了嗎",
        uses: 2,
        revealed: 1,
        passRate: 1,
        avgSecondsToReveal: 600,
      },
    ],
  };
});

describe("後台房間管理 API", () => {
  it.each([
    ["同網域的其他子網域", { "sec-fetch-site": "same-site", origin: "https://other.example.com" }],
    ["別的網站", { "sec-fetch-site": "cross-site", origin: "https://evil.example" }],
    ["舊瀏覽器，別的網站", { origin: "https://evil.example" }],
    ["舊瀏覽器，來源不明", { origin: "null" }],
    ["舊瀏覽器，同網域但不是 https", { origin: "http://split.example", host: "split.example", "x-forwarded-proto": "https" }],
  ])("%s 代替管理員送出時回 403，房間不變", async (_, headers) => {
    const res = await postCloseRoom(
      new Request(`http://localhost/api/admin/rooms/${ROOM_OPEN_ID}/close`, {
        method: "POST",
        headers,
      }),
      { params: Promise.resolve({ id: ROOM_OPEN_ID }) },
    );
    expect(res.status).toBe(403);
    expect(state.rooms.get(ROOM_OPEN_ID)?.status).toBe("open");
  });

  it.each([
    ["同一個網站", { "sec-fetch-site": "same-origin", origin: "http://localhost" }],
    ["舊瀏覽器，同一個網站", { origin: "http://localhost" }],
    ["舊瀏覽器，正式站", { origin: "https://split.example", host: "split.example:443", "x-forwarded-proto": "https" }],
  ])("%s 送出時照常關閉房間", async (_, headers) => {
    const res = await postCloseRoom(
      new Request(`http://localhost/api/admin/rooms/${ROOM_OPEN_ID}/close`, {
        method: "POST",
        headers,
      }),
      { params: Promise.resolve({ id: ROOM_OPEN_ID }) },
    );
    expect(res.status).toBe(200);
  });

  it("所有房間管理端點未登入回 401，非管理員回 403，且套用 cookie", async () => {
    state.authMode = "anon";
    const anonResponses = await Promise.all([
      getRooms(new Request("http://localhost/api/admin/rooms")),
      postCloseRoom(
        new Request(`http://localhost/api/admin/rooms/${ROOM_OPEN_ID}/close`, {
          method: "POST",
        }),
        { params: Promise.resolve({ id: ROOM_OPEN_ID }) },
      ),
      deleteRoom(
        new Request(`http://localhost/api/admin/rooms/${ROOM_OPEN_ID}`, {
          method: "DELETE",
        }),
        { params: Promise.resolve({ id: ROOM_OPEN_ID }) },
      ),
    ]);
    for (const res of anonResponses) {
      expect(res.status).toBe(401);
      expect((await res.json()).error).toBe("unauthorized");
    }

    state.authMode = "user";
    const userResponses = await Promise.all([
      getRooms(new Request("http://localhost/api/admin/rooms")),
      postCloseRoom(
        new Request(`http://localhost/api/admin/rooms/${ROOM_OPEN_ID}/close`, {
          method: "POST",
        }),
        { params: Promise.resolve({ id: ROOM_OPEN_ID }) },
      ),
      deleteRoom(
        new Request(`http://localhost/api/admin/rooms/${ROOM_OPEN_ID}`, {
          method: "DELETE",
        }),
        { params: Promise.resolve({ id: ROOM_OPEN_ID }) },
      ),
    ]);
    for (const res of userResponses) {
      expect(res.status).toBe(403);
      expect((await res.json()).error).toBe("forbidden");
    }
    expect(state.appliedCookieCount).toBe(6);
  });

  it("房間清單符合雙盲白名單，不含任何票數或房主金鑰雜湊", async () => {
    const res = await getRooms(new Request("http://localhost/api/admin/rooms"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");

    const json = await res.json();
    expect(Object.keys(json)).toEqual(["rooms"]);
    expect(json.rooms).toHaveLength(2);
    for (const room of json.rooms) {
      expect(Object.keys(room).sort()).toEqual([
        "closedAt",
        "code",
        "createdAt",
        "expectedTotal",
        "id",
        "memberCount",
        "name",
        "questionCount",
        "revealedCount",
        "status",
        "type",
      ]);
    }
  });

  it("手動關閉與刪除房間成功，重複關閉保持冪等，不存在與壞 UUID 回 404", async () => {
    const closeRes = await postCloseRoom(
      new Request(`http://localhost/api/admin/rooms/${ROOM_OPEN_ID}/close`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: ROOM_OPEN_ID }) },
    );
    expect(closeRes.status).toBe(200);
    expect(await closeRes.json()).toEqual({
      status: "ok",
      id: ROOM_OPEN_ID,
      roomStatus: "closed",
    });
    expect(state.rooms.get(ROOM_OPEN_ID)?.status).toBe("closed");

    const closeAgain = await postCloseRoom(
      new Request(`http://localhost/api/admin/rooms/${ROOM_OPEN_ID}/close`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: ROOM_OPEN_ID }) },
    );
    expect(closeAgain.status).toBe(200);

    const badCloseId = await postCloseRoom(
      new Request("http://localhost/api/admin/rooms/bad-uuid/close", {
        method: "POST",
      }),
      { params: Promise.resolve({ id: "bad-uuid" }) },
    );
    expect(badCloseId.status).toBe(404);

    const missingClose = await postCloseRoom(
      new Request(`http://localhost/api/admin/rooms/${MISSING_ID}/close`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: MISSING_ID }) },
    );
    expect(missingClose.status).toBe(404);

    const delRes = await deleteRoom(
      new Request(`http://localhost/api/admin/rooms/${ROOM_OPEN_ID}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: ROOM_OPEN_ID }) },
    );
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ status: "ok", id: ROOM_OPEN_ID });
    expect(state.rooms.has(ROOM_OPEN_ID)).toBe(false);
    expect(state.rooms.has(ROOM_CLOSED_ID)).toBe(true);

    const badDelId = await deleteRoom(
      new Request("http://localhost/api/admin/rooms/bad-uuid", {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: "bad-uuid" }) },
    );
    expect(badDelId.status).toBe(404);

    const missingDel = await deleteRoom(
      new Request(`http://localhost/api/admin/rooms/${MISSING_ID}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: MISSING_ID }) },
    );
    expect(missingDel.status).toBe(404);
  });

  it("資料庫回 forbidden（42501）轉為 403", async () => {
    state.dbFailure = "forbidden";
    const res = await getRooms(new Request("http://localhost/api/admin/rooms"));
    expect(res.status).toBe(403);
  });
});

describe("後台數據摘要 API", () => {
  it("未登入回 401，非管理員回 403", async () => {
    state.authMode = "anon";
    expect(
      (await getStats(new Request("http://localhost/api/admin/stats"))).status,
    ).toBe(401);

    state.authMode = "user";
    expect(
      (await getStats(new Request("http://localhost/api/admin/stats"))).status,
    ).toBe(403);
  });

  it("回傳三種房間的數量、各題目使用與成立率，不含票數", async () => {
    const res = await getStats(new Request("http://localhost/api/admin/stats"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");

    const json = await res.json();
    expect(Object.keys(json).sort()).toEqual([
      "billRooms",
      "questions",
      "signalRooms",
      "tripRooms",
    ]);
    expect(Object.keys(json.questions[0]).sort()).toEqual([
      "avgSecondsToReveal",
      "passRate",
      "revealed",
      "templateId",
      "text",
      "uses",
    ]);
    expect(json.billRooms).toBe(1);
    expect(json.signalRooms).toBe(1);
    expect(json.tripRooms).toBe(1);
    expect(json.questions[0].passRate).toBe(1);
    expect(json.questions[0].avgSecondsToReveal).toBe(600);
  });

  it("資料庫回 forbidden（42501）轉為 403", async () => {
    state.dbFailure = "forbidden";
    const res = await getStats(new Request("http://localhost/api/admin/stats"));
    expect(res.status).toBe(403);
  });
});
