import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TripDataRecord } from "@/lib/db/trip";
import type { DbMutationFailure, RoomRecord } from "@/lib/db/types";
import { hashOwnerKey } from "@/lib/vote/crypto";

const ROOM_ID = "00000000-0000-0000-0000-000000000020";
const M_A = "30000000-0000-0000-0000-000000000001";
const M_B = "30000000-0000-0000-0000-000000000002";
const I_1 = "40000000-0000-0000-0000-000000000001";
const OWNER_KEY = "owner-key-trip-room-secret";

const state = vi.hoisted(() => ({
  room: null as unknown as RoomRecord,
  trip: null as unknown as TripDataRecord,
  failure: null as DbMutationFailure | null,
  quota: true,
}));

vi.mock("@/lib/db/vote", () => ({
  getRoomByCode: vi.fn(async (code: string) => ({
    ok: true,
    room: code === state.room.code ? state.room : null,
  })),
  getQuestionsByRoom: vi.fn(async () => ({ ok: true, questions: [] })),
}));
vi.mock("@/lib/db/bill", () => ({
  createRoom: vi.fn(),
  getBillByRoom: vi.fn(),
  setMemberPaid: vi.fn(),
  closeRoom: vi.fn(),
  takeRoomQuota: vi.fn(async () => state.quota),
}));
vi.mock("@/lib/db/trip", () => {
  const mutate = (id: string) =>
    state.failure ? { ok: false, reason: state.failure } : { ok: true, id };
  return {
    createTripRoom: vi.fn(async (input: { code: string }) => ({
      ok: true,
      id: ROOM_ID,
      code: input.code,
    })),
    getTripByRoom: vi.fn(async () => ({ ok: true, trip: state.trip })),
    saveTripItem: vi.fn(async (_room: string, item: { id: string } | null) => mutate(item?.id ?? I_1)),
    deleteTripItem: vi.fn(async (_room: string, item: { id: string }) => mutate(item.id)),
  };
});

import { DELETE as deleteItem, PUT as putItem } from "@/app/api/rooms/[code]/items/[id]/route";
import { POST as postItem } from "@/app/api/rooms/[code]/items/route";
import { PATCH as patchMember } from "@/app/api/rooms/[code]/manage/members/[id]/route";
import { POST as postClose } from "@/app/api/rooms/[code]/manage/close/route";
import { GET as getManage } from "@/app/api/rooms/[code]/manage/route";
import { GET as getRoom } from "@/app/api/rooms/[code]/route";
import { POST as postRoom } from "@/app/api/rooms/route";
import { closeRoom, createRoom, setMemberPaid, takeRoomQuota } from "@/lib/db/bill";
import { createTripRoom, deleteTripItem, saveTripItem } from "@/lib/db/trip";

const BODY = {
  name: "晚餐",
  price: 1200,
  payerId: M_A,
  editorId: M_B,
  splitMode: "equal",
  weights: { [M_A]: 1, [M_B]: 1 },
};

function req(
  method: string,
  body?: unknown,
  headers: Record<string, string> = {},
  query = "",
): Request {
  return new Request(`http://localhost/api${query}`, {
    method,
    headers: { "x-vercel-forwarded-for": "203.0.113.7", ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
const REV = "?revision=3";
const put = (headers = {}, query = REV) => req("PUT", BODY, headers, query);
const del = (headers = {}, query = REV) => req("DELETE", undefined, headers, query);
const roomCtx = { params: Promise.resolve({ code: "TRPAAA" }) };
const ctx = (id: string) => ({ params: Promise.resolve({ code: "TRPAAA", id }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-key");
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
    members: [
      { id: M_A, name: "阿義" },
      { id: M_B, name: "小華" },
    ],
    items: [
      {
        id: I_1,
        name: "火車票",
        price: 1500,
        splitMode: "equal",
        payerMemberId: M_B,
        editorMemberId: M_A,
        revision: 3,
        weights: { [M_A]: 1, [M_B]: 1 },
      },
    ],
  };
});

describe("旅行房間 API", () => {
  it("建房只收名稱和名單", async () => {
    const res = await postRoom(
      req("POST", { type: "trip", name: "花蓮", members: [{ name: "阿義" }, { name: "小華" }] }),
    );
    expect(res.status).toBe(201);
    expect((await res.json()).room).toMatchObject({ name: "花蓮", type: "trip", status: "open" });
    expect(createTripRoom).toHaveBeenCalledWith(
      expect.objectContaining({ name: "花蓮", memberNames: ["阿義", "小華"] }),
    );
    expect(createRoom).not.toHaveBeenCalled();
  });

  it.each([
    { members: [{ name: "一人" }] },
    { members: [{ name: "同名" }, { name: " 同名" }] },
    { members: [{ name: "a" }, { name: "b" }], items: [] },
  ])("建房資料不對回 400：%j", async (extra) => {
    const res = await postRoom(req("POST", { type: "trip", name: "花蓮", ...extra }));
    expect(res.status).toBe(400);
  });

  it("房間頁看得到金額、結算和最後編輯的人", async () => {
    const res = await getRoom(req("GET"), roomCtx);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.trip.total).toBe(1500);
    expect(body.trip.items[0]).toMatchObject({
      name: "火車票",
      payerMemberId: M_B,
      editorMemberId: M_A,
      revision: 3,
    });
    expect(body.trip.transfers).toEqual([{ fromMemberId: M_A, toMemberId: M_B, amount: 750 }]);
    expect(JSON.stringify(body)).not.toContain("wnerKey");
  });

  it("不用房主金鑰就能新增、修改、刪除花費", async () => {
    const added = await postItem(req("POST", BODY), roomCtx);
    expect(added.status).toBe(201);
    expect(saveTripItem).toHaveBeenLastCalledWith(ROOM_ID, null, BODY);
    expect(takeRoomQuota).toHaveBeenCalledWith(expect.any(String), 3);

    expect((await putItem(put(), ctx(I_1))).status).toBe(200);
    expect(saveTripItem).toHaveBeenLastCalledWith(ROOM_ID, { id: I_1, revision: 3 }, BODY);

    expect((await deleteItem(del(), ctx(I_1))).status).toBe(200);
    expect(deleteTripItem).toHaveBeenCalledWith(ROOM_ID, { id: I_1, revision: 3 });
  });

  it("別的網站代送的不收", async () => {
    const foreign = { "sec-fetch-site": "cross-site" };
    expect((await postItem(req("POST", BODY, foreign), roomCtx)).status).toBe(403);
    expect((await putItem(put(foreign), ctx(I_1))).status).toBe(403);
    expect((await deleteItem(del(foreign), ctx(I_1))).status).toBe(403);
    expect(saveTripItem).not.toHaveBeenCalled();
    expect(deleteTripItem).not.toHaveBeenCalled();
  });

  it("修改和刪除沒帶版本回 400，別人先改過回 409", async () => {
    for (const query of ["", "?revision=", "?revision=0", "?revision=1.5", "?revision=x"]) {
      expect((await putItem(put({}, query), ctx(I_1))).status).toBe(400);
      expect((await deleteItem(del({}, query), ctx(I_1))).status).toBe(400);
    }
    expect(saveTripItem).not.toHaveBeenCalled();
    expect(deleteTripItem).not.toHaveBeenCalled();

    state.failure = "stale";
    for (const res of [
      await putItem(put(), ctx(I_1)),
      await deleteItem(del(), ctx(I_1)),
    ]) {
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "conflict" });
    }
  });

  it.each([
    { price: -1 },
    { price: 12.5 },
    { price: 100001 },
    { name: " " },
    { payerId: "阿義" },
    { editorId: undefined },
    { weights: {} },
    { weights: { [M_A]: 0 } },
    { weights: { [M_A]: 2 } },
    { revision: 3 },
  ])("花費不合規定回 400：%j", async (patch) => {
    expect((await postItem(req("POST", { ...BODY, ...patch }), roomCtx)).status).toBe(400);
    expect(saveTripItem).not.toHaveBeenCalled();
  });

  it.each([
    ["room_closed", 409],
    ["too_many_items", 409],
    ["item_not_found", 404],
  ] as const)("資料庫回 %s 時狀態碼是 %i", async (reason, status) => {
    state.failure = reason;
    const res = await putItem(put(), ctx(I_1));
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error: reason });
  });

  it("一定存不進去的不扣額度", async () => {
    const crowd = Object.fromEntries(
      Array.from({ length: 201 }, (_, i) => [
        `50000000-0000-0000-0000-${String(i).padStart(12, "0")}`,
        1,
      ]),
    );
    expect((await postItem(req("POST", { ...BODY, weights: crowd }), roomCtx)).status).toBe(400);
    state.room.status = "closed";
    expect((await postItem(req("POST", BODY), roomCtx)).status).toBe(409);
    state.room.type = "bill";
    expect((await postItem(req("POST", BODY), roomCtx)).status).toBe(404);
    expect(takeRoomQuota).not.toHaveBeenCalled();
  });

  it("筆數滿了，或名單、付款人、編輯的人不對，都不扣額度", async () => {
    const stranger = "50000000-0000-0000-0000-000000000001";
    for (const patch of [
      { payerId: stranger },
      { editorId: stranger },
      { weights: { [M_A]: 1 } },
      { weights: { [M_A]: 1, [stranger]: 1 } },
      { weights: { [M_A]: 1, [M_B]: 1, [stranger]: 1 } },
    ]) {
      expect((await postItem(req("POST", { ...BODY, ...patch }), roomCtx)).status).toBe(400);
    }
    state.trip.items = Array.from({ length: 100 }, () => state.trip.items[0]);
    const res = await postItem(req("POST", BODY), roomCtx);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "too_many_items" });
    expect(takeRoomQuota).not.toHaveBeenCalled();
  });

  it("新增太多筆回 429", async () => {
    state.quota = false;
    expect((await postItem(req("POST", BODY), roomCtx)).status).toBe(429);
    expect(saveTripItem).not.toHaveBeenCalled();
  });

  it("沒有房主頁和「已收到」，也不用關閉", async () => {
    const owner = { "x-owner-key": OWNER_KEY };
    expect((await patchMember(req("PATCH", { paid: true }, owner), ctx(M_A))).status).toBe(404);
    expect((await postClose(req("POST", {}, owner), roomCtx)).status).toBe(404);
    expect((await getManage(req("GET", undefined, owner), roomCtx)).status).toBe(404);
    expect(setMemberPaid).not.toHaveBeenCalled();
    expect(closeRoom).not.toHaveBeenCalled();
  });
});
