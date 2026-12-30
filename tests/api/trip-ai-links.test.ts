import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TripDataRecord } from "@/lib/db/trip";
import type { DbMutationFailure, RoomRecord } from "@/lib/db/types";
import { hashAiToken, hashOwnerKey } from "@/lib/vote/crypto";

const ROOM_ID = "00000000-0000-0000-0000-000000000020";
const M_A = "30000000-0000-0000-0000-000000000001";
const M_B = "30000000-0000-0000-0000-000000000002";
const I_1 = "40000000-0000-0000-0000-000000000001";
const P_1 = "50000000-0000-0000-0000-000000000001";
const OWNER_KEY = "owner-key-trip-room-secret";

const state = vi.hoisted(() => ({
  room: null as unknown as RoomRecord,
  trip: null as unknown as TripDataRecord,
  links: new Map<string, string>(),
  failure: null as DbMutationFailure | null,
  quota: true,
}));

vi.mock("@/lib/db/vote", () => ({
  getRoomByCode: vi.fn(async (code: string) => ({
    ok: true,
    room: code === state.room.code ? state.room : null,
  })),
}));
vi.mock("@/lib/db/bill", () => ({
  takeRoomQuota: vi.fn(async () => state.quota),
}));
vi.mock("@/lib/db/trip", () => {
  const mutateItem = (id: string) =>
    state.failure ? { ok: false, reason: state.failure } : { ok: true, id };
  return {
    getTripByRoom: vi.fn(async () => ({ ok: true, trip: state.trip })),
    saveTripItem: vi.fn(async (_room: string, item: { id: string } | null) =>
      mutateItem(item?.id ?? I_1),
    ),
    deleteTripItem: vi.fn(async (_room: string, item: { id: string }) => mutateItem(item.id)),
    saveTripPayment: vi.fn(async (_room: string, payment: { id: string } | null) =>
      mutateItem(payment?.id ?? P_1),
    ),
    deleteTripPayment: vi.fn(async (_room: string, payment: { id: string }) =>
      mutateItem(payment.id),
    ),
    createTripMember: vi.fn(async () => mutateItem("new-member")),
    updateTripMember: vi.fn(async (_room: string, id: string, patch: object) =>
      state.failure
        ? { ok: false, reason: state.failure }
        : { ok: true, member: { id, name: "小華", isActive: true, ...patch } },
    ),
    setTripAiLink: vi.fn(async (roomId: string, memberId: string, tokenHash: string) => {
      if (roomId !== state.room.id || state.room.type !== "trip") {
        return { ok: false, reason: "not_found" };
      }
      if (state.room.status === "closed") {
        return { ok: false, reason: "room_closed" };
      }
      if (!state.trip.members.some((member) => member.id === memberId)) {
        return { ok: false, reason: "not_found" };
      }
      state.links.set(memberId, tokenHash);
      return { ok: true };
    }),
    revokeTripAiLink: vi.fn(async (roomId: string, memberId: string) => {
      if (roomId !== state.room.id || state.room.type !== "trip") {
        return { ok: false, reason: "not_found" };
      }
      if (!state.trip.members.some((member) => member.id === memberId)) {
        return { ok: false, reason: "not_found" };
      }
      state.links.delete(memberId);
      return { ok: true };
    }),
    getTripAiLinkStatus: vi.fn(async (roomId: string, memberId: string) => {
      if (roomId !== state.room.id || state.room.type !== "trip") {
        return { ok: true, active: null };
      }
      if (!state.trip.members.some((member) => member.id === memberId)) {
        return { ok: true, active: null };
      }
      return { ok: true, active: state.links.has(memberId) };
    }),
    listTripAiLinks: vi.fn(async (roomId: string) => {
      if (roomId !== state.room.id || state.room.type !== "trip") {
        return { ok: true, members: null };
      }
      return {
        ok: true,
        members: state.trip.members.map((member) => ({
          id: member.id,
          name: member.name,
          aiLinkActive: state.links.has(member.id),
        })),
      };
    }),
    resolveTripAiLink: vi.fn(async (tokenHash: string) => {
      if (state.failure === "internal_error") {
        return { ok: false, reason: "internal_error" };
      }
      if (state.room.type !== "trip") {
        return { ok: true, link: null };
      }
      for (const member of state.trip.members) {
        if (state.links.get(member.id) === tokenHash) {
          return {
            ok: true,
            link: {
              roomId: state.room.id,
              roomName: state.room.name,
              roomStatus: state.room.status,
              memberId: member.id,
            },
          };
        }
      }
      return { ok: true, link: null };
    }),
  };
});

import { POST as mcpPost } from "@/app/api/mcp/route";
import { GET as getManageAiLinks } from "@/app/api/rooms/[code]/manage/ai-links/route";
import { DELETE as ownerRevokeAiLink } from "@/app/api/rooms/[code]/manage/members/[id]/ai-link/route";
import {
  DELETE as memberRevokeAiLink,
  GET as memberGetAiLink,
  POST as memberCreateAiLink,
} from "@/app/api/rooms/[code]/members/[id]/ai-link/route";
import { takeRoomQuota } from "@/lib/db/bill";
import {
  createTripMember,
  deleteTripItem,
  deleteTripPayment,
  getTripByRoom,
  resolveTripAiLink,
  saveTripItem,
  saveTripPayment,
  updateTripMember,
} from "@/lib/db/trip";

const roomCtx = { params: Promise.resolve({ code: "TRPAAA" }) };
const memberCtx = (id: string) => ({ params: Promise.resolve({ code: "TRPAAA", id }) });

function req(method: string, headers: Record<string, string> = {}) {
  return new Request("https://split.cyic.top/api/test", {
    method,
    headers: { "x-vercel-forwarded-for": "203.0.113.7", ...headers },
  });
}

async function generateLink(memberId = M_A): Promise<string> {
  const res = await memberCreateAiLink(req("POST"), memberCtx(memberId));
  expect(res.status).toBe(201);
  const body = (await res.json()) as { memberId: string; aiLink: string };
  expect(body.memberId).toBe(memberId);
  expect(body.aiLink).toMatch(/^https:\/\/split\.cyic\.top\/api\/mcp\?ai=[A-Za-z0-9_-]{32}$/);
  return body.aiLink;
}

async function rawMcp(url: string, method: string, params: unknown) {
  const res = await mcpPost(
    new Request(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-06-18",
        "x-vercel-forwarded-for": "203.0.113.7",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  const text = await res.text();
  const data = text.split("\n").find((line) => line.startsWith("data:"));
  return { status: res.status, text, json: JSON.parse(data ? data.slice(5) : text) };
}

async function call(url: string, name: string, args: Record<string, unknown> = {}) {
  const { status, json } = await rawMcp(url, "tools/call", { name, arguments: args });
  expect(status).toBe(200);
  const { result } = json;
  return { isError: Boolean(result.isError), text: result.content[0].text as string };
}

let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-key");
  state.links.clear();
  state.failure = null;
  state.quota = true;
  state.room = {
    id: ROOM_ID,
    code: "TRPAAA",
    name: "花蓮",
    type: "trip",
    status: "open",
    ownerKeyHash: hashOwnerKey(OWNER_KEY),
  };
  state.trip = {
    settlementMethod: "net",
    members: [
      { id: M_A, name: "阿義", isActive: true, payment: null },
      { id: M_B, name: "小華", isActive: true, payment: { bankCode: "812", account: "1234567890" } },
    ],
    payments: [
      {
        id: P_1,
        fromMemberId: M_A,
        toMemberId: M_B,
        amount: 50,
        editorMemberId: M_A,
        revision: 2,
      },
    ],
    items: [
      {
        id: I_1,
        name: "火車票",
        price: 1500,
        currency: "TWD",
        originalAmount: null,
        exchangeRate: null,
        splitMode: "equal",
        payerMemberId: M_B,
        editorMemberId: M_A,
        revision: 3,
        weights: { [M_A]: 1, [M_B]: 1 },
      },
    ],
  };
});

afterEach(() => {
  errorSpy.mockRestore();
});

describe("旅行 AI 專用連結 REST API", () => {
  it("產生後只存雜湊，重新產生覆蓋舊連結，本人與房主都只看得到布林狀態", async () => {
    const emptyStatus = await memberGetAiLink(req("GET"), memberCtx(M_A));
    expect(emptyStatus.status).toBe(200);
    expect(await emptyStatus.json()).toEqual({ memberId: M_A, active: false });

    const first = await generateLink(M_A);
    const firstToken = new URL(first).searchParams.get("ai")!;
    expect(state.links.get(M_A)).toBe(hashAiToken(firstToken));

    const activeStatus = await memberGetAiLink(req("GET"), memberCtx(M_A));
    expect(await activeStatus.json()).toEqual({ memberId: M_A, active: true });

    const second = await generateLink(M_A);
    expect(second).not.toBe(first);
    expect(state.links.get(M_A)).not.toBe(hashAiToken(firstToken));

    const res = await getManageAiLinks(req("GET", { "x-owner-key": OWNER_KEY }), roomCtx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      members: [
        { id: M_A, name: "阿義", aiLinkActive: true },
        { id: M_B, name: "小華", aiLinkActive: false },
      ],
    });
    expect(JSON.stringify(body)).not.toContain(firstToken);
    expect(JSON.stringify(body)).not.toContain(state.links.get(M_A)!);
  });

  it("本人與房主都能停用，房主停用後本人可以重新產生", async () => {
    await generateLink(M_A);
    expect((await memberRevokeAiLink(req("DELETE"), memberCtx(M_A))).status).toBe(200);
    expect(state.links.has(M_A)).toBe(false);

    await generateLink(M_B);
    expect((await getManageAiLinks(req("GET"), roomCtx)).status).toBe(403);
    expect((await ownerRevokeAiLink(req("DELETE"), memberCtx(M_B))).status).toBe(403);
    expect(
      (await ownerRevokeAiLink(req("DELETE", { "x-owner-key": "wrong" }), memberCtx(M_B))).status,
    ).toBe(403);

    const revoked = await ownerRevokeAiLink(
      req("DELETE", { "x-owner-key": OWNER_KEY }),
      memberCtx(M_B),
    );
    expect(revoked.status).toBe(200);
    expect(state.links.has(M_B)).toBe(false);

    const regenerated = await generateLink(M_B);
    expect(state.links.has(M_B)).toBe(true);
    expect((await call(regenerated, "get_trip")).isError).toBe(false);
  });

  it("別的網站代送、不是旅行房、格式錯誤與已關閉房間會擋下", async () => {
    const foreign = { "sec-fetch-site": "cross-site", "x-owner-key": OWNER_KEY };
    expect((await memberCreateAiLink(req("POST", foreign), memberCtx(M_A))).status).toBe(403);
    expect((await memberRevokeAiLink(req("DELETE", foreign), memberCtx(M_A))).status).toBe(403);
    expect((await ownerRevokeAiLink(req("DELETE", foreign), memberCtx(M_A))).status).toBe(403);

    expect((await memberGetAiLink(req("GET"), memberCtx("bad-id"))).status).toBe(404);
    expect((await memberCreateAiLink(req("POST"), memberCtx("bad-id"))).status).toBe(404);

    state.room.status = "closed";
    expect((await memberCreateAiLink(req("POST"), memberCtx(M_A))).status).toBe(409);

    state.room.type = "bill";
    state.room.status = "open";
    expect((await memberGetAiLink(req("GET"), memberCtx(M_A))).status).toBe(404);
    expect((await memberCreateAiLink(req("POST"), memberCtx(M_A))).status).toBe(404);
    expect(
      (await getManageAiLinks(req("GET", { "x-owner-key": OWNER_KEY }), roomCtx)).status,
    ).toBe(404);
    expect(
      (await ownerRevokeAiLink(req("DELETE", { "x-owner-key": OWNER_KEY }), memberCtx(M_A))).status,
    ).toBe(404);
  });
});

describe("MCP（/api/mcp?ai=...）", () => {
  it("列出全部的工具，並拒絕未定義的額外欄位", async () => {
    const aiLink = await generateLink(M_A);
    const { status, json } = await rawMcp(aiLink, "tools/list", {});
    expect(status).toBe(200);
    expect(json.result.tools.map((tool: { name: string }) => tool.name).sort()).toEqual([
      "add_expense",
      "add_member",
      "add_payment",
      "delete_expense",
      "delete_payment",
      "get_trip",
      "update_expense",
      "update_member",
      "update_payment",
    ]);
    for (const tool of json.result.tools as Array<{
      inputSchema: { additionalProperties?: boolean; properties?: object };
    }>) {
      expect(tool.inputSchema.additionalProperties).toBe(false);
    }

    const badExpense = await call(aiLink, "add_expense", {
      name: "晚餐",
      amount: 900,
      paid_by: "阿義",
      splitWith: ["小華"],
    });
    expect(badExpense.isError).toBe(true);
    const badPayment = await call(aiLink, "add_payment", {
      from: "小華",
      to: "阿義",
      amount: 500,
    });
    expect(badPayment.isError).toBe(true);
    expect((await call(aiLink, "get_trip", { extra: true })).isError).toBe(true);
    expect(saveTripItem).not.toHaveBeenCalled();
    expect(saveTripPayment).not.toHaveBeenCalled();
  });

  it("沒帶專用連結、格式不對、重複參數或房間連結，都照常連上並回一樣的工具清單，呼叫任何工具或填錯欄位都回錯誤訊息且不碰資料庫", async () => {
    const aiLink = await generateLink(M_A);
    const token = new URL(aiLink).searchParams.get("ai")!;
    const validList = await rawMcp(aiLink, "tools/list", {});
    const validTools = validList.json.result.tools;
    const expectedMessage = "這個 AI 連結無效或已停用，請本人重新產生。";
    const initParams = {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1.0.0" },
    };
    const validInit = await rawMcp(aiLink, "initialize", initParams);
    expect(validInit.json.result.instructions).toContain("新台幣");

    vi.clearAllMocks();
    for (const badUrl of [
      "https://split.cyic.top/api/mcp",
      "https://split.cyic.top/api/mcp?ai=",
      "https://split.cyic.top/api/mcp?ai=short",
      "https://split.cyic.top/api/mcp?code=TRPAAA",
      `https://split.cyic.top/api/mcp?ai=${token}&ai=${token}`,
      `https://split.cyic.top/api/mcp?k=${OWNER_KEY}`,
    ]) {
      const initRes = await rawMcp(badUrl, "initialize", initParams);
      expect(initRes.status).toBe(200);
      expect(initRes.json.result.instructions).toBe(expectedMessage);
      expect(initRes.text).not.toContain("新台幣");
      expect(initRes.text).not.toContain("花蓮");
      expect(initRes.text).not.toContain("阿義");
      expect(initRes.text).not.toContain(token);
      expect(initRes.text).not.toContain(OWNER_KEY);

      const listRes = await rawMcp(badUrl, "tools/list", {});
      expect(listRes.status).toBe(200);
      expect(listRes.json.result.tools).toEqual(validTools);
    }

    const badUrl = "https://split.cyic.top/api/mcp?ai=invalid_token_123456";
    const allCalls: Array<[string, Record<string, unknown>]> = [
      ["get_trip", {}],
      ["add_expense", { name: "晚餐", amount: 1200, paid_by: "阿義" }],
      ["update_expense", { expense_id: I_1, revision: 3, amount: 1000 }],
      ["delete_expense", { expense_id: I_1, revision: 3 }],
      ["add_payment", { to: "小華", amount: 300 }],
      ["update_payment", { payment_id: P_1, revision: 2, amount: 100 }],
      ["delete_payment", { payment_id: P_1, revision: 2 }],
      ["add_member", { name: "小新" }],
      ["update_member", { name: "阿義", new_name: "義哥" }],
      // 填錯欄位、缺欄位、多餘欄位、型別錯誤都要回同一句
      ["add_expense", { name: "晚餐", amount: "bad", splitWith: ["小華"] }],
      ["get_trip", { extra: true }],
      ["nonexistent_tool", { foo: "bar" }],
    ];
    for (const [toolName, args] of allCalls) {
      const res = await call(badUrl, toolName, args);
      expect(res.isError).toBe(true);
      expect(res.text).toBe(expectedMessage);
    }

    expect(getTripByRoom).not.toHaveBeenCalled();
    expect(saveTripItem).not.toHaveBeenCalled();
    expect(deleteTripItem).not.toHaveBeenCalled();
    expect(saveTripPayment).not.toHaveBeenCalled();
    expect(deleteTripPayment).not.toHaveBeenCalled();
    expect(createTripMember).not.toHaveBeenCalled();
    expect(updateTripMember).not.toHaveBeenCalled();
    expect(errorSpy.mock.calls.flat().join(" ")).not.toContain(token);
  });

  it("專用連結可查詢，重新產生或停用後舊連結回 200 錯誤訊息且不透露資料、不出現在紀錄", async () => {
    const oldLink = await generateLink(M_A);
    const oldToken = new URL(oldLink).searchParams.get("ai")!;
    const okRes = await call(oldLink, "get_trip");
    expect(okRes.isError).toBe(false);
    expect(JSON.parse(okRes.text)).toMatchObject({
      room: "花蓮",
      me: "阿義",
      total: 1500,
      members: [
        { name: "阿義", active: true, payment: null },
        { name: "小華", active: true, payment: { bank_code: "812", account: "1234567890" } },
      ],
      expenses: [{ expense_id: I_1, revision: 3, edited_by: "阿義" }],
      settlement: "互相抵銷",
      payments: [{ payment_id: P_1, revision: 2, from: "阿義", to: "小華", amount: 50 }],
      transfers: [{ from: "阿義", to: "小華", amount: 700 }],
    });
    expect(okRes.text).toContain("1234567890");
    expect(okRes.text).not.toContain(oldToken);
    expect(okRes.text).not.toContain(OWNER_KEY);

    state.trip.settlementMethod = "direct";
    const directRes = await call(oldLink, "get_trip");
    expect(directRes.isError).toBe(false);
    expect(JSON.parse(directRes.text)).toMatchObject({ settlement: "還給付款的人" });
    state.trip.settlementMethod = "net";

    const expectedMessage = "這個 AI 連結無效或已停用，請本人重新產生。";
    const newLink = await generateLink(M_A);
    vi.clearAllMocks();
    const revokedOld = await call(oldLink, "get_trip");
    expect(revokedOld.isError).toBe(true);
    expect(revokedOld.text).toBe(expectedMessage);
    expect(revokedOld.text).not.toContain(oldToken);
    expect(revokedOld.text).not.toContain("花蓮");
    expect(getTripByRoom).not.toHaveBeenCalled();

    expect((await call(newLink, "get_trip")).isError).toBe(false);
    await ownerRevokeAiLink(req("DELETE", { "x-owner-key": OWNER_KEY }), memberCtx(M_A));
    vi.clearAllMocks();
    const afterOwnerRevoke = await call(newLink, "add_expense", {
      name: "宵夜",
      amount: 300,
      paid_by: "阿義",
    });
    expect(afterOwnerRevoke.isError).toBe(true);
    expect(afterOwnerRevoke.text).toBe(expectedMessage);
    expect(getTripByRoom).not.toHaveBeenCalled();
    expect(saveTripItem).not.toHaveBeenCalled();
    expect(errorSpy.mock.calls.flat().join(" ")).not.toContain(oldToken);
  });

  it("新增花費會記成連結本人編輯，沒說誰分就全部平分，也能指定誰分與比例", async () => {
    const linkB = await generateLink(M_B);
    const res = await call(linkB, "add_expense", {
      name: "晚餐",
      amount: 1200,
      paid_by: "阿義",
    });
    expect(res.isError).toBe(false);
    expect(saveTripItem).toHaveBeenLastCalledWith(ROOM_ID, null, {
      name: "晚餐",
      price: 1200,
      currency: "TWD",
      originalAmount: null,
      exchangeRate: null,
      payerId: M_A,
      editorId: M_B,
      splitMode: "equal",
      weights: { [M_A]: 1, [M_B]: 1 },
    });

    await call(linkB, "add_expense", {
      name: "飲料",
      amount: 180,
      paid_by: "小華",
      shares: { 阿義: 2, 小華: 1 },
    });
    expect(saveTripItem).toHaveBeenLastCalledWith(
      ROOM_ID,
      null,
      expect.objectContaining({
        editorId: M_B,
        splitMode: "ratio",
        weights: { [M_A]: 2, [M_B]: 1 },
      }),
    );

    const dup = await call(linkB, "add_expense", {
      name: "飲料",
      amount: 180,
      paid_by: "小華",
      shares: { 阿義: 2, " 阿義 ": 1 },
    });
    expect(dup.isError).toBe(true);
    expect(dup.text).toContain("重複的名字");
  });

  it("沒說誰分時不算停用的人，點名還是能分給他", async () => {
    const linkB = await generateLink(M_B);
    state.trip.members[0].isActive = false;
    const dinner = { name: "晚餐", amount: 100, paid_by: "小華" };
    await call(linkB, "add_expense", dinner);
    expect(saveTripItem).toHaveBeenLastCalledWith(
      ROOM_ID,
      null,
      expect.objectContaining({ weights: { [M_A]: 0, [M_B]: 1 } }),
    );
    await call(linkB, "add_expense", { ...dinner, split_with: ["阿義", "小華"] });
    expect(saveTripItem).toHaveBeenLastCalledWith(
      ROOM_ID,
      null,
      expect.objectContaining({ weights: { [M_A]: 1, [M_B]: 1 } }),
    );
  });

  it("外幣要有匯率才記；查詢與修改的 amount 都是原幣，外幣改金額要填幣別", async () => {
    const linkB = await generateLink(M_B);
    const init = await rawMcp(linkB, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1.0" },
    });
    expect(init.json.result.instructions).not.toContain("金額都是新台幣整數元");

    const listed = await rawMcp(linkB, "tools/list", {});
    const tools = new Map<string, { inputSchema: { properties: Record<string, { description: string }> } }>(
      listed.json.result.tools.map((tool: { name: string; inputSchema: { properties: Record<string, { description: string }> } }) => [
        tool.name,
        tool,
      ]),
    );
    expect(tools.get("add_expense")!.inputSchema.properties.currency.description).toContain("不填就是台幣");
    const updateCurrencyDesc = tools.get("update_expense")!.inputSchema.properties.currency.description;
    expect(updateCurrencyDesc).toContain("維持原本的幣別");
    expect(updateCurrencyDesc).not.toContain("不填就是台幣");

    const ramen = { name: "拉麵", amount: 1500, currency: "JPY", paid_by: "小華" };
    const missing = await call(linkB, "add_expense", ramen);
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain("先問使用者匯率");
    await call(linkB, "add_expense", { ...ramen, exchange_rate: 0.215 });
    expect(saveTripItem).toHaveBeenLastCalledWith(
      ROOM_ID,
      null,
      expect.objectContaining({ price: 323, currency: "JPY", originalAmount: 1500 }),
    );

    Object.assign(state.trip.items[0], {
      price: 323,
      currency: "JPY",
      originalAmount: 1500,
      exchangeRate: 0.215,
    });
    const queried = JSON.parse((await call(linkB, "get_trip")).text).expenses[0];
    expect(queried).toMatchObject({
      amount: 1500,
      amount_twd: 323,
      currency: "JPY",
      exchange_rate: 0.215,
    });
    expect(queried).not.toHaveProperty("original_amount");

    const target = { expense_id: I_1, revision: 3 };
    vi.mocked(saveTripItem).mockClear();
    const missingCurrency = await call(linkB, "update_expense", { ...target, amount: 400 });
    expect(missingCurrency.isError).toBe(true);
    expect(missingCurrency.text).toContain("currency");
    expect(saveTripItem).not.toHaveBeenCalled();

    // 查到的欄位原樣送回，金額不能變
    const echoed = await call(linkB, "update_expense", {
      ...target,
      name: "拉麵大碗",
      amount: queried.amount,
      currency: queried.currency,
      exchange_rate: queried.exchange_rate,
    });
    expect(echoed.isError).toBe(false);
    expect(saveTripItem).toHaveBeenLastCalledWith(
      ROOM_ID,
      { id: I_1, revision: 3 },
      expect.objectContaining({
        name: "拉麵大碗",
        price: 323,
        currency: "JPY",
        originalAmount: 1500,
        exchangeRate: 0.215,
      }),
    );

    // 只改名稱，沒填 amount 和 currency 時維持原本的幣別和金額
    await call(linkB, "update_expense", { ...target, paid_by: "阿義" });
    expect(saveTripItem).toHaveBeenLastCalledWith(
      ROOM_ID,
      { id: I_1, revision: 3 },
      expect.objectContaining({
        price: 323,
        currency: "JPY",
        originalAmount: 1500,
        exchangeRate: 0.215,
        payerId: M_A,
      }),
    );

    await call(linkB, "update_expense", { ...target, currency: "JPY", amount: 2000 });
    expect(saveTripItem).toHaveBeenLastCalledWith(
      ROOM_ID,
      { id: I_1, revision: 3 },
      expect.objectContaining({ price: 430, currency: "JPY", exchangeRate: 0.215 }),
    );
    const noAmount = await call(linkB, "update_expense", { ...target, currency: "TWD" });
    expect(noAmount.text).toContain("amount 也要填");
    const twdWithRate = await call(linkB, "update_expense", {
      ...target,
      currency: "TWD",
      amount: 300,
      exchange_rate: 0.215,
    });
    expect(twdWithRate.isError).toBe(true);
    expect(twdWithRate.text).toContain("台幣不用填 exchange_rate");
    await call(linkB, "update_expense", { ...target, currency: "TWD", amount: 300 });
    expect(saveTripItem).toHaveBeenLastCalledWith(
      ROOM_ID,
      { id: I_1, revision: 3 },
      expect.objectContaining({ price: 300, currency: "TWD", originalAmount: null }),
    );
    Object.assign(state.trip.items[0], {
      price: 300,
      currency: "TWD",
      originalAmount: null,
      exchangeRate: null,
    });
    const addTwdRate = await call(linkB, "add_expense", {
      name: "午餐",
      amount: 120,
      exchange_rate: 0.215,
      paid_by: "小華",
    });
    expect(addTwdRate.isError).toBe(true);
    expect(addTwdRate.text).toContain("台幣不用填 exchange_rate");
    const editTwdRate = await call(linkB, "update_expense", { ...target, exchange_rate: 0.215 });
    expect(editTwdRate.isError).toBe(true);
    expect(editTwdRate.text).toContain("台幣不用填 exchange_rate");
  });

  it("付款只能記自己付的，修改和刪除照本人的權限", async () => {
    const actor = { isOwner: false, memberId: M_B };
    const linkB = await generateLink(M_B);
    expect((await call(linkB, "add_payment", { to: "阿義", amount: 300 })).isError).toBe(false);
    expect(saveTripPayment).toHaveBeenLastCalledWith(ROOM_ID, null, actor, {
      fromMemberId: M_B,
      toMemberId: M_A,
      amount: 300,
    });

    const target = { payment_id: P_1, revision: 2 };
    expect((await call(linkB, "update_payment", { ...target, amount: 80 })).isError).toBe(false);
    expect(saveTripPayment).toHaveBeenLastCalledWith(ROOM_ID, { id: P_1, revision: 2 }, actor, {
      fromMemberId: M_A,
      toMemberId: M_B,
      amount: 80,
    });
    expect((await call(linkB, "delete_payment", target)).isError).toBe(false);
    expect(deleteTripPayment).toHaveBeenLastCalledWith(ROOM_ID, { id: P_1, revision: 2 }, actor);

    vi.mocked(saveTripPayment).mockClear();
    const selfPay = await call(linkB, "add_payment", { to: "小華", amount: 100 });
    expect(selfPay.isError).toBe(true);
    expect(selfPay.text).toContain("只能記自己付給別人的");
    const badAmount = await call(linkB, "add_payment", { to: "阿義", amount: 0 });
    expect(badAmount.isError).toBe(true);
    expect(badAmount.text).toContain("不能是同一個人");
    expect(saveTripPayment).not.toHaveBeenCalled();

    state.failure = "forbidden";
    const forbidden = await call(linkB, "delete_payment", target);
    expect(forbidden.isError).toBe(true);
    expect(forbidden.text).toContain("只能改自己");
  });

  it("能加人、改名、停用，撞名會說明", async () => {
    const linkB = await generateLink(M_B);
    expect((await call(linkB, "add_member", { name: "小新" })).isError).toBe(false);
    expect(createTripMember).toHaveBeenLastCalledWith(ROOM_ID, "小新");
    const dup = await call(linkB, "add_member", { name: "阿義" });
    expect(dup.isError).toBe(true);
    expect(dup.text).toContain("已經有這個名字");

    await call(linkB, "update_member", { name: "阿義", new_name: "義哥" });
    expect(updateTripMember).toHaveBeenLastCalledWith(ROOM_ID, M_A, { name: "義哥" });
    await call(linkB, "update_member", { name: "阿義", active: false });
    expect(updateTripMember).toHaveBeenLastCalledWith(ROOM_ID, M_A, { isActive: false });
    expect((await call(linkB, "update_member", { name: "阿義" })).text).toContain("至少填一個");
  });

  it("修改和刪除帶 revision，版本不符回衝突提示", async () => {
    const linkB = await generateLink(M_B);
    const edited = await call(linkB, "update_expense", {
      expense_id: I_1,
      revision: 3,
      amount: 1600,
    });
    expect(edited.isError).toBe(false);
    expect(saveTripItem).toHaveBeenCalledWith(ROOM_ID, { id: I_1, revision: 3 }, {
      name: "火車票",
      price: 1600,
      currency: "TWD",
      originalAmount: null,
      exchangeRate: null,
      payerId: M_B,
      editorId: M_B,
      splitMode: "equal",
      weights: { [M_A]: 1, [M_B]: 1 },
    });

    const deleted = await call(linkB, "delete_expense", {
      expense_id: I_1,
      revision: 3,
    });
    expect(deleted.isError).toBe(false);
    expect(JSON.parse(deleted.text)).toMatchObject({
      deleted: true,
      expense_id: I_1,
      trip: { total: 1500 },
    });
    expect(deleteTripItem).toHaveBeenCalledWith(ROOM_ID, { id: I_1, revision: 3 });

    state.failure = "stale";
    const staleEdit = await call(linkB, "update_expense", {
      expense_id: I_1,
      revision: 2,
      amount: 1600,
    });
    expect(staleEdit.isError).toBe(true);
    expect(staleEdit.text).toContain("被其他人改過");

    const staleDelete = await call(linkB, "delete_expense", {
      expense_id: I_1,
      revision: 2,
    });
    expect(staleDelete.isError).toBe(true);
    expect(staleDelete.text).toContain("被其他人改過");
  });

  it("關閉房間仍可查詢，寫入會被拒絕且不扣額度", async () => {
    const aiLink = await generateLink(M_A);
    state.room.status = "closed";
    expect((await call(aiLink, "get_trip")).isError).toBe(false);
    const closedWrite = await call(aiLink, "add_expense", {
      name: "晚餐",
      amount: 100,
      paid_by: "阿義",
    });
    expect(closedWrite.isError).toBe(true);
    expect(closedWrite.text).toContain("已關閉");
    expect(takeRoomQuota).not.toHaveBeenCalled();
  });

  it("資料庫故障回 500 不誤報成連結失效；寫入沒收到結果請 AI 先查再重送", async () => {
    const aiLink = await generateLink(M_A);
    const token = new URL(aiLink).searchParams.get("ai")!;
    state.failure = "internal_error";
    const dbDown = await rawMcp(aiLink, "tools/call", { name: "get_trip", arguments: {} });
    expect(dbDown.status).toBe(500);
    expect(dbDown.text).toContain("暫時連不上");
    expect(dbDown.text).not.toContain(token);
    expect(resolveTripAiLink).toHaveBeenCalled();

    vi.mocked(resolveTripAiLink).mockResolvedValueOnce({
      ok: true,
      link: {
        roomId: ROOM_ID,
        roomName: "花蓮",
        roomStatus: "open",
        memberId: M_A,
      },
    });
    const addUnsure = await call(aiLink, "add_expense", {
      name: "晚餐",
      amount: 100,
      paid_by: "阿義",
    });
    expect(addUnsure.isError).toBe(true);
    expect(addUnsure.text).toContain("先用 get_trip 查");

    vi.mocked(resolveTripAiLink).mockResolvedValueOnce({
      ok: true,
      link: {
        roomId: ROOM_ID,
        roomName: "花蓮",
        roomStatus: "open",
        memberId: M_A,
      },
    });
    const delUnsure = await call(aiLink, "delete_expense", {
      expense_id: I_1,
      revision: 3,
    });
    expect(delUnsure.isError).toBe(true);
    expect(delUnsure.text).toContain("先用 get_trip 查");
    expect(errorSpy.mock.calls.flat().join(" ")).not.toContain(token);
  });

  it("數字或分法不合規定時回中文錯誤且不扣額度", async () => {
    const aiLink = await generateLink(M_A);
    for (const patch of [
      { amount: 100001 },
      { amount: 12.5 },
      { split_with: [] },
      { shares: { 阿義: 100 } },
    ]) {
      const res = await call(aiLink, "add_expense", {
        name: "晚餐",
        amount: 1,
        paid_by: "阿義",
        ...patch,
      });
      expect(res.isError).toBe(true);
      expect(res.text).toContain("至少要有一個人分");
    }
    expect(takeRoomQuota).not.toHaveBeenCalled();
    expect(saveTripItem).not.toHaveBeenCalled();
  });
});
