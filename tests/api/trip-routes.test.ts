import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TripDataRecord } from "@/lib/db/trip";
import type { DbMutationFailure, RoomRecord } from "@/lib/db/types";
import { hashOwnerKey } from "@/lib/vote/crypto";

const ROOM_ID = "00000000-0000-0000-0000-000000000020";
const M_A = "30000000-0000-0000-0000-000000000001";
const M_B = "30000000-0000-0000-0000-000000000002";
const M_C = "30000000-0000-0000-0000-000000000003";
const I_1 = "40000000-0000-0000-0000-000000000001";
const P_1 = "50000000-0000-0000-0000-000000000001";
const PAYMENT_B = { bankCode: "812", account: "1234567890" };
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
    saveTripPayment: vi.fn(async (_room: string, payment: { id: string } | null) =>
      mutate(payment?.id ?? P_1),
    ),
    deleteTripPayment: vi.fn(async (_room: string, payment: { id: string }) => mutate(payment.id)),
    setTripMemberAccount: vi.fn(async (_room: string, memberId: string) => mutate(memberId)),
    createTripMember: vi.fn(async () => mutate(M_C)),
    updateTripMember: vi.fn(async (_room: string, id: string, patch: { name?: string; isActive?: boolean }) =>
      state.failure
        ? { ok: false, reason: state.failure }
        : {
            ok: true,
            member: {
              id,
              name: patch.name ?? "小華",
              isActive: patch.isActive ?? true,
            },
          },
    ),
    setTripSettlementMethod: vi.fn(async (_room: string, method: "net" | "direct") =>
      state.failure
        ? { ok: false, reason: state.failure }
        : { ok: true, settlementMethod: method },
    ),
  };
});

import { DELETE as deleteItem, PUT as putItem } from "@/app/api/rooms/[code]/items/[id]/route";
import { POST as postItem } from "@/app/api/rooms/[code]/items/route";
import { PATCH as patchTripMember } from "@/app/api/rooms/[code]/members/[id]/route";
import { POST as postTripMember } from "@/app/api/rooms/[code]/members/route";
import { PUT as putMemberAccount } from "@/app/api/rooms/[code]/members/[id]/account/route";
import {
  DELETE as deletePayment,
  PUT as putPayment,
} from "@/app/api/rooms/[code]/payments/[id]/route";
import { POST as postPayment } from "@/app/api/rooms/[code]/payments/route";
import { PATCH as patchMember } from "@/app/api/rooms/[code]/manage/members/[id]/route";
import { POST as postClose } from "@/app/api/rooms/[code]/manage/close/route";
import { GET as getManage } from "@/app/api/rooms/[code]/manage/route";
import { PUT as putSettlement } from "@/app/api/rooms/[code]/manage/settlement/route";
import { GET as getRoom } from "@/app/api/rooms/[code]/route";
import { POST as postRoom } from "@/app/api/rooms/route";
import { closeRoom, createRoom, setMemberPaid, takeRoomQuota } from "@/lib/db/bill";
import {
  createTripMember,
  createTripRoom,
  deleteTripItem,
  deleteTripPayment,
  getTripByRoom,
  saveTripItem,
  saveTripPayment,
  setTripMemberAccount,
  setTripSettlementMethod,
  updateTripMember,
} from "@/lib/db/trip";

const TWD = { currency: "TWD", originalAmount: null, exchangeRate: null };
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
    settlementMethod: "net",
    members: [
      { id: M_A, name: "阿義", isActive: true, payment: null },
      { id: M_B, name: "小華", isActive: true, payment: PAYMENT_B },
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
    payments: [],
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

  it("房間頁看得到金額、結算、結算方式、房主身分和最後編輯的人", async () => {
    const res = await getRoom(req("GET"), roomCtx);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.trip.isOwner).toBe(false);
    expect(body.trip.settlementMethod).toBe("net");
    expect(body.trip.payments).toEqual([]);
    expect(body.trip.total).toBe(1500);
    expect(body.trip.items[0]).toMatchObject({
      name: "火車票",
      payerMemberId: M_B,
      editorMemberId: M_A,
      revision: 3,
    });
    expect(body.trip.members).toEqual([
      { id: M_A, name: "阿義", isActive: true, paid: 0, share: 750, sent: 0, received: 0, balance: -750, payment: null },
      { id: M_B, name: "小華", isActive: true, paid: 1500, share: 750, sent: 0, received: 0, balance: 750, payment: PAYMENT_B },
    ]);
    expect(body.trip.transfers).toEqual([{ fromMemberId: M_A, toMemberId: M_B, amount: 750 }]);
    expect(JSON.stringify(body)).not.toContain("wnerKey");

    const ownerBody = await (
      await getRoom(req("GET", undefined, { "x-owner-key": OWNER_KEY }), roomCtx)
    ).json();
    expect(ownerBody.trip.isOwner).toBe(true);

    const wrongBody = await (
      await getRoom(req("GET", undefined, { "x-owner-key": "wrong" }), roomCtx)
    ).json();
    expect(wrongBody.trip.isOwner).toBe(false);
  });

  it("房間頁依結算方式與付款紀錄回傳不同轉帳結果", async () => {
    state.trip = {
      settlementMethod: "net",
      members: [
        { id: M_A, name: "甲", isActive: true, payment: null },
        { id: M_B, name: "乙", isActive: true, payment: null },
        { id: M_C, name: "丙", isActive: true, payment: null },
      ],
      items: [
        {
          id: I_1,
          name: "午餐",
          price: 300,
          currency: "TWD",
          originalAmount: null,
          exchangeRate: null,
          splitMode: "equal",
          payerMemberId: M_B,
          editorMemberId: M_B,
          revision: 1,
          weights: { [M_A]: 1, [M_B]: 0, [M_C]: 0 },
        },
        {
          id: "40000000-0000-0000-0000-000000000002",
          name: "車票",
          price: 300,
          currency: "TWD",
          originalAmount: null,
          exchangeRate: null,
          splitMode: "equal",
          payerMemberId: M_C,
          editorMemberId: M_C,
          revision: 1,
          weights: { [M_A]: 0, [M_B]: 1, [M_C]: 0 },
        },
        {
          id: "40000000-0000-0000-0000-000000000003",
          name: "門票",
          price: 150,
          currency: "TWD",
          originalAmount: null,
          exchangeRate: null,
          splitMode: "equal",
          payerMemberId: M_C,
          editorMemberId: M_C,
          revision: 1,
          weights: { [M_A]: 1, [M_B]: 0, [M_C]: 0 },
        },
      ],
      payments: [
        {
          id: "50000000-0000-0000-0000-000000000001",
          fromMemberId: M_A,
          toMemberId: M_C,
          amount: 200,
          editorMemberId: M_A,
          revision: 1,
        },
      ],
    };

    const netBody = await (await getRoom(req("GET"), roomCtx)).json();
    expect(netBody.trip.settlementMethod).toBe("net");
    expect(netBody.trip.members[0]).toMatchObject({ sent: 200, received: 0, balance: -250 });
    expect(netBody.trip.transfers).toEqual([{ fromMemberId: M_A, toMemberId: M_C, amount: 250 }]);

    state.trip.settlementMethod = "direct";
    const directBody = await (await getRoom(req("GET"), roomCtx)).json();
    expect(directBody.trip.settlementMethod).toBe("direct");
    expect(directBody.trip.transfers).toEqual([
      { fromMemberId: M_A, toMemberId: M_B, amount: 300 },
      { fromMemberId: M_B, toMemberId: M_C, amount: 300 },
      { fromMemberId: M_C, toMemberId: M_A, amount: 50 },
    ]);
  });

  it("只有帶對房主金鑰能切換旅行結算方式，已有人付款未確認回 409", async () => {
    const owner = { "x-owner-key": OWNER_KEY };
    const okRes = await putSettlement(req("PUT", { method: "direct" }, owner), roomCtx);
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({ status: "ok", settlementMethod: "direct" });
    expect(setTripSettlementMethod).toHaveBeenLastCalledWith(ROOM_ID, "direct", false);

    const seen = [{ fromMemberId: M_A, toMemberId: M_B, amount: 750 }];
    const confirmedRes = await putSettlement(
      req("PUT", { method: "net", confirmed: seen }, owner),
      roomCtx,
    );
    expect(confirmedRes.status).toBe(200);
    expect(setTripSettlementMethod).toHaveBeenLastCalledWith(ROOM_ID, "net", true);

    // 確認之後又有人記帳，和他看到的不同，不換
    vi.mocked(setTripSettlementMethod).mockClear();
    const changed = await putSettlement(
      req("PUT", { method: "net", confirmed: [{ ...seen[0], amount: 700 }] }, owner),
      roomCtx,
    );
    expect(changed.status).toBe(409);
    expect(await changed.json()).toEqual({ error: "conflict" });
    expect(setTripSettlementMethod).not.toHaveBeenCalled();

    expect((await putSettlement(req("PUT", { method: "direct" }), roomCtx)).status).toBe(403);
    expect(
      (await putSettlement(req("PUT", { method: "direct" }, { "x-owner-key": "wrong" }), roomCtx))
        .status,
    ).toBe(403);
    expect(
      (
        await putSettlement(
          req("PUT", { method: "direct" }, { ...owner, "sec-fetch-site": "cross-site" }),
          roomCtx,
        )
      ).status,
    ).toBe(403);

    for (const badBody of [
      {},
      { method: "other" },
      { method: "direct", confirmed: true },
      { method: "direct", extra: 1 },
    ]) {
      expect((await putSettlement(req("PUT", badBody, owner), roomCtx)).status).toBe(400);
    }

    state.failure = "payments_exist";
    const payRes = await putSettlement(req("PUT", { method: "direct" }, owner), roomCtx);
    expect(payRes.status).toBe(409);
    expect(await payRes.json()).toEqual({ error: "payments_exist" });

    state.failure = "room_closed";
    const closedRes = await putSettlement(req("PUT", { method: "net" }, owner), roomCtx);
    expect(closedRes.status).toBe(409);
    expect(await closedRes.json()).toEqual({ error: "room_closed" });

    state.failure = null;
    state.room.type = "bill";
    expect((await putSettlement(req("PUT", { method: "direct" }, owner), roomCtx)).status).toBe(404);
  });

  it("外幣換算成台幣存，不合規定的不存也不扣額度", async () => {
    const { price, ...rest } = BODY;
    const jpy = { ...rest, currency: "JPY", originalAmount: 1500, exchangeRate: 0.215 };
    expect((await postItem(req("POST", jpy), roomCtx)).status).toBe(201);
    expect(saveTripItem).toHaveBeenLastCalledWith(ROOM_ID, null, { ...jpy, price: 323 });

    vi.mocked(saveTripItem).mockClear();
    vi.mocked(takeRoomQuota).mockClear();
    for (const bad of [
      { ...jpy, exchangeRate: undefined },
      { ...jpy, originalAmount: undefined },
      { ...jpy, price },
      { ...BODY, exchangeRate: 1 },
      { ...BODY, currency: null },
      { ...jpy, currency: "GBP" },
      { ...jpy, exchangeRate: 0 },
      { ...jpy, exchangeRate: 1001 },
      { ...jpy, exchangeRate: 0.1234567 },
      { ...jpy, originalAmount: -1 },
      { ...jpy, originalAmount: 12.345 },
      // 換算後超過台幣上限
      { ...jpy, originalAmount: 1_000_000 },
    ]) {
      expect((await postItem(req("POST", bad), roomCtx)).status).toBe(400);
    }
    expect(saveTripItem).not.toHaveBeenCalled();
    expect(takeRoomQuota).not.toHaveBeenCalled();
  });

  it("不用房主金鑰就能新增、修改、刪除花費", async () => {
    const added = await postItem(req("POST", BODY), roomCtx);
    expect(added.status).toBe(201);
    expect(saveTripItem).toHaveBeenLastCalledWith(ROOM_ID, null, { ...BODY, ...TWD });
    expect(takeRoomQuota).toHaveBeenCalledWith(expect.any(String), 3);

    expect((await putItem(put(), ctx(I_1))).status).toBe(200);
    expect(saveTripItem).toHaveBeenLastCalledWith(ROOM_ID, { id: I_1, revision: 3 }, {
      ...BODY,
      ...TWD,
    });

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

  it("筆數滿了，或付款人、編輯的人、份數成員不在房間，都不扣額度", async () => {
    const stranger = "50000000-0000-0000-0000-000000000001";
    for (const patch of [
      { payerId: stranger },
      { editorId: stranger },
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

  it("房間頁保留停用成員的歷史花費、負擔與結算", async () => {
    state.trip.members[1].isActive = false;
    const res = await getRoom(req("GET"), roomCtx);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.trip.members).toEqual([
      { id: M_A, name: "阿義", isActive: true, paid: 0, share: 750, sent: 0, received: 0, balance: -750, payment: null },
      { id: M_B, name: "小華", isActive: false, paid: 1500, share: 750, sent: 0, received: 0, balance: 750, payment: PAYMENT_B },
    ]);
    expect(body.trip.transfers).toEqual([{ fromMemberId: M_A, toMemberId: M_B, amount: 750 }]);
  });

  it("停用成員仍可當作新花費的付款人、編輯人與分攤對象", async () => {
    state.trip.members[0].isActive = false;
    state.trip.members[1].isActive = false;
    const res = await postItem(req("POST", BODY), roomCtx);
    expect(res.status).toBe(201);
    expect(saveTripItem).toHaveBeenCalledWith(ROOM_ID, null, { ...BODY, ...TWD });
  });

  it("新增花費時少了剛加進名單的成員，一樣能存進去", async () => {
    state.trip.members.push({ id: M_C, name: "小美", isActive: true, payment: null });
    const res = await postItem(req("POST", BODY), roomCtx);
    expect(res.status).toBe(201);
    expect(saveTripItem).toHaveBeenCalledWith(ROOM_ID, null, { ...BODY, ...TWD });
    expect(takeRoomQuota).toHaveBeenCalledWith(expect.any(String), 4);
  });

  it("不用房主金鑰就能加人、改名、停用和重新啟用", async () => {
    const added = await postTripMember(req("POST", { name: " 小美 " }), roomCtx);
    expect(added.status).toBe(201);
    expect(await added.json()).toEqual({ id: M_C });
    expect(createTripMember).toHaveBeenCalledWith(ROOM_ID, "小美");
    // 1 筆成員 + 1 筆既有花費份數
    expect(takeRoomQuota).toHaveBeenCalledWith(expect.any(String), 2);

    const renamed = await patchTripMember(req("PATCH", { name: " 阿華 " }), ctx(M_B));
    expect(renamed.status).toBe(200);
    expect(await renamed.json()).toEqual({ id: M_B, name: "阿華", isActive: true });
    expect(updateTripMember).toHaveBeenCalledWith(ROOM_ID, M_B, { name: "阿華" });

    const disabled = await patchTripMember(req("PATCH", { isActive: false }), ctx(M_B));
    expect(disabled.status).toBe(200);
    expect(await disabled.json()).toEqual({ id: M_B, name: "小華", isActive: false });
    expect(updateTripMember).toHaveBeenLastCalledWith(ROOM_ID, M_B, { isActive: false });

    const both = await patchTripMember(req("PATCH", { name: " 阿回 ", isActive: true }), ctx(M_B));
    expect(both.status).toBe(200);
    expect(await both.json()).toEqual({ id: M_B, name: "阿回", isActive: true });
    expect(updateTripMember).toHaveBeenLastCalledWith(ROOM_ID, M_B, {
      name: "阿回",
      isActive: true,
    });
  });

  it("改名單會擋下外站請求、格式錯誤、非旅行房間與無效成員 id", async () => {
    const foreign = { "sec-fetch-site": "cross-site" };
    expect((await postTripMember(req("POST", { name: "小美" }, foreign), roomCtx)).status).toBe(403);
    expect((await patchTripMember(req("PATCH", { isActive: false }, foreign), ctx(M_B))).status).toBe(403);

    for (const bad of [{ name: " " }, { name: "一二三四五六七八九十一二三" }, { name: "甲", extra: 1 }, null]) {
      expect((await postTripMember(req("POST", bad), roomCtx)).status).toBe(400);
    }
    for (const bad of [{}, { name: "" }, { isActive: "no" }, { isActive: false, extra: 1 }, null]) {
      expect((await patchTripMember(req("PATCH", bad), ctx(M_B))).status).toBe(400);
    }
    expect((await patchTripMember(req("PATCH", { isActive: false }), ctx("not-a-uuid"))).status).toBe(404);

    state.room.type = "bill";
    expect((await postTripMember(req("POST", { name: "小美" }), roomCtx)).status).toBe(404);
    expect((await patchTripMember(req("PATCH", { isActive: false }), ctx(M_B))).status).toBe(404);
    expect(createTripMember).not.toHaveBeenCalled();
    expect(updateTripMember).not.toHaveBeenCalled();
    expect(takeRoomQuota).not.toHaveBeenCalled();
  });

  it("加人重複名字、房間關閉或超過上限都不扣額度，0 筆花費時扣 1 筆且剛好 1000 可存", async () => {
    const dup = await postTripMember(req("POST", { name: " 阿義 " }), roomCtx);
    expect(dup.status).toBe(409);
    expect(await dup.json()).toEqual({ error: "duplicate_name" });

    state.room.status = "closed";
    const closed = await postTripMember(req("POST", { name: "阿義" }), roomCtx);
    expect(closed.status).toBe(409);
    expect(await closed.json()).toEqual({ error: "room_closed" });
    state.room.status = "open";

    state.trip.members = Array.from({ length: 200 }, (_, i) => ({
      id: `50000000-0000-0000-0000-${String(i).padStart(12, "0")}`,
      name: `人${i}`,
      isActive: true,
      payment: null,
    }));
    const full = await postTripMember(req("POST", { name: "第201人" }), roomCtx);
    expect(full.status).toBe(409);
    expect(await full.json()).toEqual({ error: "too_many_members" });
    expect(takeRoomQuota).not.toHaveBeenCalled();

    // 20 人 × 50 筆 = 1000；加第 21 人超過上限
    state.trip.members = state.trip.members.slice(0, 20);
    state.trip.items = Array.from({ length: 50 }, () => state.trip.items[0]);
    const fullShares = await postTripMember(req("POST", { name: "第21人" }), roomCtx);
    expect(fullShares.status).toBe(409);
    expect(await fullShares.json()).toEqual({ error: "too_many_members" });
    expect(takeRoomQuota).not.toHaveBeenCalled();

    // 19 人 × 50 筆 = 950；加第 20 人剛好 1000 應成功並扣 51 筆
    state.trip.members = state.trip.members.slice(0, 19);
    expect((await postTripMember(req("POST", { name: "第20人" }), roomCtx)).status).toBe(201);
    expect(takeRoomQuota).toHaveBeenLastCalledWith(expect.any(String), 51);

    // 0 筆花費時扣 1 筆
    state.trip.items = [];
    expect((await postTripMember(req("POST", { name: "新成員" }), roomCtx)).status).toBe(201);
    expect(takeRoomQuota).toHaveBeenLastCalledWith(expect.any(String), 1);
  });

  it("加人額度用完回 429，改名撞名、房間關閉或找不到人照原因回傳", async () => {
    state.quota = false;
    expect((await postTripMember(req("POST", { name: "小美" }), roomCtx)).status).toBe(429);
    expect(createTripMember).not.toHaveBeenCalled();

    state.failure = "duplicate_name";
    const dup = await patchTripMember(req("PATCH", { name: "阿義" }), ctx(M_B));
    expect(dup.status).toBe(409);
    expect(await dup.json()).toEqual({ error: "duplicate_name" });

    state.failure = "room_closed";
    const closed = await patchTripMember(req("PATCH", { isActive: false }), ctx(M_B));
    expect(closed.status).toBe(409);
    expect(await closed.json()).toEqual({ error: "room_closed" });

    state.failure = "member_not_found";
    const miss = await patchTripMember(req("PATCH", { isActive: false }), ctx(M_B));
    expect(miss.status).toBe(404);
    expect(await miss.json()).toEqual({ error: "member_not_found" });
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

  it("房間頁依 x-owner-key 回報 isOwner，錯誤金鑰仍可瀏覽", async () => {
    const asGuest = await (await getRoom(req("GET"), roomCtx)).json();
    expect(asGuest.trip.isOwner).toBe(false);

    const asWrong = await getRoom(req("GET", undefined, { "x-owner-key": "wrong" }), roomCtx);
    expect(asWrong.status).toBe(200);
    expect((await asWrong.json()).trip.isOwner).toBe(false);

    const asOwner = await (
      await getRoom(req("GET", undefined, { "x-owner-key": OWNER_KEY }), roomCtx)
    ).json();
    expect(asOwner.trip.isOwner).toBe(true);
  });

  it("房間頁結算會扣掉付款紀錄，多付時方向反過來", async () => {
    state.trip.payments = [
      {
        id: P_1,
        fromMemberId: M_A,
        toMemberId: M_B,
        amount: 1000,
        editorMemberId: M_A,
        revision: 2,
      },
    ];
    const body = await (await getRoom(req("GET"), roomCtx)).json();
    expect(body.trip.total).toBe(1500);
    expect(body.trip.members).toEqual([
      { id: M_A, name: "阿義", isActive: true, paid: 0, share: 750, sent: 1000, received: 0, balance: 250, payment: null },
      {
        id: M_B,
        name: "小華",
        isActive: true,
        paid: 1500,
        share: 750,
        sent: 0,
        received: 1000,
        balance: -250,
        payment: PAYMENT_B,
      },
    ]);
    expect(body.trip.payments).toEqual(state.trip.payments);
    expect(body.trip.transfers).toEqual([{ fromMemberId: M_B, toMemberId: M_A, amount: 250 }]);
  });

  it("新增付款紀錄：付款人自記與房主代記", async () => {
    const payBody = { fromMemberId: M_A, toMemberId: M_B, amount: 300, editorId: M_A };
    const created = await postPayment(req("POST", payBody), roomCtx);
    expect(created.status).toBe(201);
    expect(created.headers.get("cache-control")).toBe("no-store");
    expect(await created.json()).toEqual({ id: P_1 });
    expect(saveTripPayment).toHaveBeenLastCalledWith(
      ROOM_ID,
      null,
      { isOwner: false, memberId: M_A },
      { fromMemberId: M_A, toMemberId: M_B, amount: 300 },
    );
    expect(takeRoomQuota).toHaveBeenCalledWith(expect.any(String), 1);

    // 金額邊界與大寫 UUID
    expect((await postPayment(req("POST", { ...payBody, amount: 1 }), roomCtx)).status).toBe(201);
    expect((await postPayment(req("POST", { ...payBody, amount: 10000000 }), roomCtx)).status).toBe(
      201,
    );
    const upper = await postPayment(
      req("POST", {
        fromMemberId: M_A.toUpperCase(),
        toMemberId: M_B.toUpperCase(),
        amount: 100,
        editorId: M_A.toUpperCase(),
      }),
      roomCtx,
    );
    expect(upper.status).toBe(201);

    const byOwner = await postPayment(
      req(
        "POST",
        { fromMemberId: M_A, toMemberId: M_B, amount: 400 },
        { "x-owner-key": OWNER_KEY },
      ),
      roomCtx,
    );
    expect(byOwner.status).toBe(201);
    expect(saveTripPayment).toHaveBeenLastCalledWith(
      ROOM_ID,
      null,
      { isOwner: true, memberId: null },
      { fromMemberId: M_A, toMemberId: M_B, amount: 400 },
    );
  });

  it("新增付款紀錄：擋無權限、錯誤金鑰、跨站、不合法資料、上限與超額", async () => {
    const stranger = "60000000-0000-0000-0000-000000000001";
    const payBody = { fromMemberId: M_A, toMemberId: M_B, amount: 300, editorId: M_A };

    expect(
      (await postPayment(req("POST", payBody, { "sec-fetch-site": "cross-site" }), roomCtx))
        .status,
    ).toBe(403);
    expect(
      (await postPayment(req("POST", payBody, { "x-owner-key": "wrong" }), roomCtx)).status,
    ).toBe(403);
    expect(
      (await postPayment(req("POST", { ...payBody, editorId: M_B }), roomCtx)).status,
    ).toBe(403);
    // 非房主缺少 editorId 時直接擋下，不查房間資料
    vi.mocked(getTripByRoom).mockClear();
    expect((await postPayment(req("POST", { ...payBody, editorId: null }), roomCtx)).status).toBe(
      400,
    );
    expect(getTripByRoom).not.toHaveBeenCalled();

    for (const patch of [
      { amount: 0 },
      { amount: -10 },
      { amount: 12.5 },
      { amount: 10000001 },
      { toMemberId: M_A },
      { toMemberId: M_A.toUpperCase() },
      { fromMemberId: stranger },
      { editorId: stranger },
    ]) {
      expect((await postPayment(req("POST", { ...payBody, ...patch }), roomCtx)).status).toBe(
        400,
      );
    }

    state.trip.payments = Array.from({ length: 200 }, (_, i) => ({
      id: `50000000-0000-0000-0000-${String(i).padStart(12, "0")}`,
      fromMemberId: M_A,
      toMemberId: M_B,
      amount: 10,
      editorMemberId: M_A,
      revision: 1,
    }));
    const fullRes = await postPayment(req("POST", payBody), roomCtx);
    expect(fullRes.status).toBe(409);
    expect(await fullRes.json()).toEqual({ error: "too_many_payments" });

    state.room.status = "closed";
    expect((await postPayment(req("POST", payBody), roomCtx)).status).toBe(409);
    expect(takeRoomQuota).not.toHaveBeenCalled();

    state.room.status = "open";
    state.trip.payments = [];
    state.quota = false;
    expect((await postPayment(req("POST", payBody), roomCtx)).status).toBe(429);
    expect(saveTripPayment).not.toHaveBeenCalled();
  });

  it("修改與刪除付款紀錄：檢查版本、權限與錯誤對照", async () => {
    const payBody = { fromMemberId: M_A, toMemberId: M_B, amount: 500, editorId: M_A };
    const putReq = (headers = {}, query = "?revision=2", body: unknown = payBody) =>
      req("PUT", body, headers, query);
    const delReq = (headers = {}, query = "?revision=2&actorId=" + M_B) =>
      req("DELETE", undefined, headers, query);

    expect((await putPayment(putReq(), ctx(P_1))).status).toBe(200);
    expect(saveTripPayment).toHaveBeenLastCalledWith(
      ROOM_ID,
      { id: P_1, revision: 2 },
      { isOwner: false, memberId: M_A },
      { fromMemberId: M_A, toMemberId: M_B, amount: 500 },
    );

    expect((await deletePayment(delReq(), ctx(P_1))).status).toBe(200);
    expect(deleteTripPayment).toHaveBeenLastCalledWith(
      ROOM_ID,
      { id: P_1, revision: 2 },
      { isOwner: false, memberId: M_B },
    );
    expect(
      (await deletePayment(delReq({ "x-owner-key": OWNER_KEY }, "?revision=2"), ctx(P_1))).status,
    ).toBe(200);
    expect(deleteTripPayment).toHaveBeenLastCalledWith(
      ROOM_ID,
      { id: P_1, revision: 2 },
      { isOwner: true, memberId: null },
    );

    expect((await putPayment(putReq({}, ""), ctx(P_1))).status).toBe(400);
    for (const query of ["?revision=0", "?revision=-1", "?revision=1000000000"]) {
      expect((await putPayment(putReq({}, query), ctx(P_1))).status).toBe(400);
      expect((await deletePayment(delReq({}, query + "&actorId=" + M_B), ctx(P_1))).status).toBe(
        400,
      );
    }
    expect((await putPayment(putReq({}, "?revision=2", { ...payBody, editorId: null }), ctx(P_1))).status).toBe(400);
    expect((await putPayment(putReq({ "x-owner-key": "wrong" }), ctx(P_1))).status).toBe(403);
    expect((await putPayment(putReq({ "sec-fetch-site": "cross-site" }), ctx(P_1))).status).toBe(403);
    expect((await putPayment(putReq(), ctx("not-a-uuid"))).status).toBe(404);
    expect((await deletePayment(delReq({}, "?revision=2"), ctx(P_1))).status).toBe(400);
    expect((await deletePayment(delReq({}, "?revision=2&actorId=bad"), ctx(P_1))).status).toBe(400);

    const putOk = await putPayment(putReq(), ctx(P_1));
    expect(putOk.headers.get("cache-control")).toBe("no-store");
    const delOk = await deletePayment(delReq(), ctx(P_1));
    expect(delOk.headers.get("cache-control")).toBe("no-store");

    state.failure = "stale";
    const conflictRes = await putPayment(putReq(), ctx(P_1));
    expect(conflictRes.status).toBe(409);
    expect(await conflictRes.json()).toEqual({ error: "conflict" });

    state.failure = "payment_not_found";
    expect((await deletePayment(delReq(), ctx(P_1))).status).toBe(404);

    state.failure = "forbidden";
    expect((await deletePayment(delReq(), ctx(P_1))).status).toBe(403);
  });

  it("成員收款帳號：本人設定與清除、房主代填、錯誤擋下", async () => {
    const opened = { bankCode: "013", account: "87654321" };
    const valid = {
      payment: PAYMENT_B,
      previous: opened,
      actorId: M_A,
    };
    const setRes = await putMemberAccount(req("PUT", valid), ctx(M_A));
    expect(setRes.status).toBe(200);
    expect(setRes.headers.get("cache-control")).toBe("no-store");
    expect(setTripMemberAccount).toHaveBeenLastCalledWith(
      ROOM_ID,
      M_A,
      { isOwner: false, memberId: M_A },
      { bankCode: "812", account: "1234567890" },
      opened,
    );

    expect(
      (await putMemberAccount(req("PUT", { payment: null, previous: opened, actorId: M_A }), ctx(M_A))).status,
    ).toBe(200);
    expect(
      (
        await putMemberAccount(
          req("PUT", { payment: valid.payment, previous: null }, { "x-owner-key": OWNER_KEY }),
          ctx(M_B),
        )
      ).status,
    ).toBe(200);
    expect(setTripMemberAccount).toHaveBeenLastCalledWith(
      ROOM_ID,
      M_B,
      { isOwner: true, memberId: null },
      { bankCode: "812", account: "1234567890" },
      null,
    );

    // 沒說是誰，或沒帶打開當下的帳號
    for (const missing of ["actorId", "previous"] as const) {
      const body = { ...valid, [missing]: undefined };
      expect((await putMemberAccount(req("PUT", body), ctx(M_A))).status).toBe(400);
    }
    expect(
      (await putMemberAccount(req("PUT", valid, { "x-owner-key": "wrong" }), ctx(M_A))).status,
    ).toBe(403);
    expect(
      (await putMemberAccount(req("PUT", valid, { "sec-fetch-site": "cross-site" }), ctx(M_A)))
        .status,
    ).toBe(403);
    expect(
      (
        await putMemberAccount(
          req("PUT", { ...valid, payment: { bankCode: "81", account: "1234" } }),
          ctx(M_A),
        )
      ).status,
    ).toBe(400);
    expect((await putMemberAccount(req("PUT", valid), ctx("not-a-uuid"))).status).toBe(404);

    state.failure = "forbidden";
    expect((await putMemberAccount(req("PUT", valid), ctx(M_B))).status).toBe(403);
    state.failure = "room_closed";
    expect((await putMemberAccount(req("PUT", valid), ctx(M_A))).status).toBe(409);
    state.failure = "stale";
    const conflict = await putMemberAccount(req("PUT", valid), ctx(M_A));
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual({ error: "conflict" });
  });
});
