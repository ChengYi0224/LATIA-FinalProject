import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  BillDataRecord,
  BillQueryResult,
  ClaimItemsResult,
  CloseRoomResult,
  MarkMemberPaidResult,
  MemberRecord,
  UpdateMemberPaidResult,
} from "@/lib/db/bill";
import type {
  DbErrorResult,
  QuestionsQueryResult,
  RoomQueryResult,
  RoomRecord,
} from "@/lib/db/types";
import { hashOwnerKey } from "@/lib/vote/crypto";

const BILL_ROOM_ID = "00000000-0000-0000-0000-000000000010";
const SIGNAL_ROOM_ID = "00000000-0000-0000-0000-000000000011";
const OTHER_ROOM_ID = "00000000-0000-0000-0000-000000000012";

const M_A = "30000000-0000-0000-0000-000000000001";
const M_B = "30000000-0000-0000-0000-000000000002";
const M_C = "30000000-0000-0000-0000-000000000003";
const M_OTHER = "30000000-0000-0000-0000-000000000099";

const I_DRINKS = "40000000-0000-0000-0000-000000000001";
const Q_BILL = "10000000-0000-0000-0000-000000000010";
const OWNER_KEY = "owner-key-bill-room-secret";

interface RoomState extends RoomRecord {
  closedAt: string | null;
}

const state = vi.hoisted(() => ({
  rooms: new Map<string, RoomState>(),
  bills: new Map<string, BillDataRecord>(),
  members: new Map<string, MemberRecord>(),
  questionStatus: "voting" as "voting" | "revealed",
  claimResult: { ok: true } as ClaimItemsResult,
  /** 讀完帳單、寫入之前發生的事，每次取一個。 */
  beforeMark: [] as Array<() => void>,
  version: 0,
}));

vi.mock("@/lib/db/vote", () => ({
  getRoomByCode: vi.fn(
    async (code: string): Promise<RoomQueryResult | DbErrorResult> => {
      const room = Array.from(state.rooms.values()).find((r) => r.code === code);
      if (!room) {
        return { ok: true, room: null };
      }
      return {
        ok: true,
        room: {
          id: room.id,
          code: room.code,
          name: room.name,
          type: room.type,
          status: room.status,
          ownerKeyHash: room.ownerKeyHash,
        },
      };
    },
  ),
  getQuestionsByRoom: vi.fn(
    async (roomId: string): Promise<QuestionsQueryResult | DbErrorResult> => {
      if (roomId === BILL_ROOM_ID) {
        const revealed = state.questionStatus === "revealed";
        return {
          ok: true,
          questions: [
            {
              id: Q_BILL,
              roomId: BILL_ROOM_ID,
              text: "該散了嗎",
              status: state.questionStatus,
              outcome: revealed ? "passed" : null,
              closingText: revealed ? "可以散了" : null,
              sortOrder: 0,
            },
          ],
        };
      }
      return { ok: true, questions: [] };
    },
  ),
  getMyVote: vi.fn(async () => ({ ok: true as const, answer: "yes" as const })),
  getQuestionTurnout: vi.fn(async () => ({ ok: true as const, turnout: 3 })),
}));

vi.mock("@/lib/db/bill", () => ({
  getBillByRoom: vi.fn(async (roomId: string): Promise<BillQueryResult> => {
    const bill = state.bills.get(roomId);
    if (!bill) {
      return { ok: false, reason: "not_found" };
    }
    return {
      ok: true,
      bill: {
        ...bill,
        members: bill.members.map((m) => state.members.get(m.id) ?? m),
      },
    };
  }),
  closeRoom: vi.fn(async (roomId: string): Promise<CloseRoomResult> => {
    const room = state.rooms.get(roomId);
    if (!room) {
      return { ok: false, reason: "not_found" };
    }
    if (room.status === "open") {
      room.status = "closed";
      room.closedAt = "2026-12-20T13:00:00.000Z";
    }
    return { ok: true, status: "closed", closedAt: room.closedAt };
  }),
  setMemberPaid: vi.fn(
    async (
      roomId: string,
      memberId: string,
      paid: boolean,
    ): Promise<UpdateMemberPaidResult> => {
      const member = state.members.get(memberId);
      if (!member || member.roomId !== roomId) {
        return { ok: false, reason: "not_found" };
      }
      member.paidAt = paid ? "2026-12-20T13:05:00.000Z" : null;
      return { ok: true, member: { ...member } };
    },
  ),
  getBillFingerprint: vi.fn(async () => ({ ok: true as const, fingerprint: `v${state.version}` })),
  markMemberPaid: vi.fn(
    async (roomId: string, memberId: string, fingerprint: string): Promise<MarkMemberPaidResult> => {
      state.beforeMark.shift()?.();
      const member = state.members.get(memberId);
      if (!member || member.roomId !== roomId) {
        return { ok: false, reason: "not_found" };
      }
      if (fingerprint !== `v${state.version}`) {
        return { ok: false, reason: "stale" };
      }
      member.paidAt ??= "2026-12-20T13:05:00.000Z";
      return { ok: true, paidAt: member.paidAt };
    },
  ),
  claimItems: vi.fn(async (): Promise<ClaimItemsResult> => state.claimResult),
}));

import { POST as postClose } from "@/app/api/rooms/[code]/manage/close/route";
import { PATCH as patchMember } from "@/app/api/rooms/[code]/manage/members/[id]/route";
import { GET as getManage } from "@/app/api/rooms/[code]/manage/route";
import { GET as getRoom } from "@/app/api/rooms/[code]/route";
import { PUT as putClaims } from "@/app/api/rooms/[code]/members/[id]/claims/route";
import { claimItems } from "@/lib/db/bill";

beforeEach(() => {
  state.rooms.clear();
  state.bills.clear();
  state.members.clear();
  state.questionStatus = "voting";
  state.claimResult = { ok: true };
  state.beforeMark = [];
  state.version = 0;
  vi.mocked(claimItems).mockClear();

  state.rooms.set(BILL_ROOM_ID, {
    id: BILL_ROOM_ID,
    code: "B2MMAA",
    name: "聚餐分帳",
    type: "bill",
    status: "open",
    ownerKeyHash: hashOwnerKey(OWNER_KEY),
    closedAt: null,
  });
  state.rooms.set(SIGNAL_ROOM_ID, {
    id: SIGNAL_ROOM_ID,
    code: "S2GNAA",
    name: "純投票房",
    type: "signal",
    status: "open",
    ownerKeyHash: hashOwnerKey(OWNER_KEY),
    closedAt: null,
  });
  state.rooms.set(OTHER_ROOM_ID, {
    id: OTHER_ROOM_ID,
    code: "R2THER",
    name: "另一間",
    type: "bill",
    status: "open",
    ownerKeyHash: hashOwnerKey("other-key"),
    closedAt: null,
  });

  const mA: MemberRecord = { id: M_A, roomId: BILL_ROOM_ID, name: "A", roundUp: false, paidAt: null };
  const mB: MemberRecord = { id: M_B, roomId: BILL_ROOM_ID, name: "B", roundUp: false, paidAt: null };
  const mC: MemberRecord = { id: M_C, roomId: BILL_ROOM_ID, name: "C", roundUp: false, paidAt: null };
  const mOther: MemberRecord = {
    id: M_OTHER,
    roomId: OTHER_ROOM_ID,
    name: "路人",
    roundUp: false,
    paidAt: null,
  };

  state.members.set(M_A, mA);
  state.members.set(M_B, mB);
  state.members.set(M_C, mC);
  state.members.set(M_OTHER, mOther);

  state.bills.set(BILL_ROOM_ID, {
    serviceFeePct: 10,
    paymentBankCode: "812",
    paymentAccount: "1234567890",
    payerMemberId: M_A,
    members: [mA, mB, mC],
    items: [
      {
        id: I_DRINKS,
        roomId: BILL_ROOM_ID,
        name: "飲料",
        price: 180,
        splitMode: "ratio",
        sortOrder: 0,
        claimable: false,
        quantity: 1,
      },
    ],
    shares: [
      { itemId: I_DRINKS, memberId: M_A, weight: 4 },
      { itemId: I_DRINKS, memberId: M_B, weight: 1 },
      { itemId: I_DRINKS, memberId: M_C, weight: 1 },
    ],
  });
});

describe("GET /api/rooms/[code] 分帳擴充", () => {
  it("分帳房間回傳帳單、品項、名單負擔、付款資訊與合計，且不破壞投票雙盲欄位", async () => {
    const res = await getRoom(
      new Request("http://localhost/room", {
        headers: { "x-vote-token": "device-token-000000000001" },
      }),
      { params: Promise.resolve({ code: " b2mmaa " }) },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");

    const json = await res.json();
    expect(Object.keys(json).sort()).toEqual(["bill", "questions", "room"]);
    expect(Object.keys(json.room).sort()).toEqual(["code", "name", "status", "type"]);
    expect(Object.keys(json.questions[0]).sort()).toEqual([
      "id",
      "myAnswer",
      "status",
      "text",
    ]);

    expect(json.bill.subtotal).toBe(180);
    expect(json.bill.serviceFee).toBe(18);
    expect(json.bill.total).toBe(198);
    expect(json.bill.serviceFeePct).toBe(10);
    expect(json.bill.payerMemberId).toBe(M_A);
    expect(json.bill.payment).toEqual({ bankCode: "812", account: "1234567890" });
    expect(json.bill.members).toEqual([
      { id: M_A, name: "A", isPayer: true, roundUp: false, canRoundUp: false, paidAt: null, amount: 132 },
      { id: M_B, name: "B", isPayer: false, roundUp: false, canRoundUp: false, paidAt: null, amount: 33 },
      { id: M_C, name: "C", isPayer: false, roundUp: false, canRoundUp: false, paidAt: null, amount: 33 },
    ]);
    expect(json.bill.items).toEqual([
      {
        id: I_DRINKS,
        name: "飲料",
        price: 180,
        splitMode: "ratio",
        shares: { [M_A]: 120, [M_B]: 30, [M_C]: 30 },
        weights: { [M_A]: 4, [M_B]: 1, [M_C]: 1 },
        claimable: false,
        quantity: 1,
      },
    ]);
  });

  it("匿名投票房間不回傳 bill 欄位", async () => {
    const res = await getRoom(new Request("http://localhost/room"), {
      params: Promise.resolve({ code: "S2GNAA" }),
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(Object.keys(json).sort()).toEqual(["questions", "room"]);
  });

  it("分帳房間除不盡且成員勾選無條件進位時，正確回傳 roundUp、canRoundUp 與付款人差額", async () => {
    const mA: MemberRecord = { id: M_A, roomId: BILL_ROOM_ID, name: "A", roundUp: false, paidAt: null };
    const mB: MemberRecord = { id: M_B, roomId: BILL_ROOM_ID, name: "B", roundUp: true, paidAt: null };
    const mC: MemberRecord = { id: M_C, roomId: BILL_ROOM_ID, name: "C", roundUp: false, paidAt: null };
    state.members.set(M_A, mA);
    state.members.set(M_B, mB);
    state.members.set(M_C, mC);
    state.bills.set(BILL_ROOM_ID, {
      serviceFeePct: 0,
      paymentBankCode: null,
      paymentAccount: null,
      payerMemberId: M_A,
      members: [mA, mB, mC],
      items: [
        { id: I_DRINKS, roomId: BILL_ROOM_ID, name: "鍋底", price: 100, splitMode: "equal", sortOrder: 0, claimable: false, quantity: 1 },
      ],
      shares: [
        { itemId: I_DRINKS, memberId: M_A, weight: 1 },
        { itemId: I_DRINKS, memberId: M_B, weight: 1 },
        { itemId: I_DRINKS, memberId: M_C, weight: 1 },
      ],
    });

    const res = await getRoom(new Request("http://localhost/room"), {
      params: Promise.resolve({ code: "B2MMAA" }),
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.bill.items[0].shares).toEqual({
      [M_A]: 33.33,
      [M_B]: 33.33,
      [M_C]: 33.33,
    });
    expect(json.bill.members).toEqual([
      { id: M_A, name: "A", isPayer: true, roundUp: false, canRoundUp: false, paidAt: null, amount: 33 },
      { id: M_B, name: "B", isPayer: false, roundUp: true, canRoundUp: true, paidAt: null, amount: 34 },
      { id: M_C, name: "C", isPayer: false, roundUp: false, canRoundUp: true, paidAt: null, amount: 33 },
    ]);
  });

  it("未填付款資訊時 payment 為 null", async () => {
    const bill = state.bills.get(BILL_ROOM_ID)!;
    state.bills.set(BILL_ROOM_ID, {
      ...bill,
      paymentBankCode: null,
      paymentAccount: null,
    });

    const res = await getRoom(new Request("http://localhost/room"), {
      params: Promise.resolve({ code: "B2MMAA" }),
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.bill.payment).toBeNull();
  });

  it("分帳房間已關閉後仍可讀帳單，揭曉後題目不含人數", async () => {
    state.rooms.get(BILL_ROOM_ID)!.status = "closed";
    state.questionStatus = "revealed";

    const res = await getRoom(new Request("http://localhost/room"), {
      params: Promise.resolve({ code: "B2MMAA" }),
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.room.status).toBe("closed");
    expect(json.bill.total).toBe(198);
    expect(Object.keys(json.questions[0]).sort()).toEqual([
      "closingText",
      "id",
      "myAnswer",
      "outcome",
      "status",
      "text",
    ]);
  });

  it("帳單資料異常導致計算拋錯時回 500", async () => {
    const bill = state.bills.get(BILL_ROOM_ID)!;
    state.bills.set(BILL_ROOM_ID, {
      ...bill,
      shares: [],
    });

    const res = await getRoom(new Request("http://localhost/room"), {
      params: Promise.resolve({ code: "B2MMAA" }),
    });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal_error" });
  });
});

describe("GET /api/rooms/[code]/manage 分帳擴充", () => {
  it("房主查詢分帳房間回傳帳單與已投人數，匿名投票房不回 bill 欄位", async () => {
    const billRes = await getManage(
      new Request("http://localhost/manage", {
        headers: {
          "x-owner-key": OWNER_KEY,
          "x-vote-token": "device-token-000000000001",
        },
      }),
      { params: Promise.resolve({ code: " b2mmaa " }) },
    );
    expect(billRes.status).toBe(200);
    const billJson = await billRes.json();
    expect(Object.keys(billJson).sort()).toEqual(["bill", "questions", "room"]);
    expect(Object.keys(billJson.bill).sort()).toEqual([
      "items",
      "members",
      "payerMemberId",
      "payment",
      "serviceFee",
      "serviceFeePct",
      "subtotal",
      "total",
    ]);
    expect(Object.keys(billJson.questions[0]).sort()).toEqual([
      "id",
      "myAnswer",
      "status",
      "text",
      "turnout",
    ]);
    expect(billJson.questions[0].turnout).toBe(3);
    expect(billJson.bill.total).toBe(198);
    expect(billJson.bill.members).toHaveLength(3);
    expect(billJson.bill.members[0]).toMatchObject({
      id: M_A,
      isPayer: true,
      amount: 132,
    });

    const signalRes = await getManage(
      new Request("http://localhost/manage", {
        headers: { "x-owner-key": OWNER_KEY },
      }),
      { params: Promise.resolve({ code: "S2GNAA" }) },
    );
    expect(signalRes.status).toBe(200);
    const signalJson = await signalRes.json();
    expect(Object.keys(signalJson).sort()).toEqual(["questions", "room"]);
  });

  it("房主查詢揭曉後的分帳房間不含 turnout 但保留 bill", async () => {
    state.questionStatus = "revealed";
    const res = await getManage(
      new Request("http://localhost/manage", {
        headers: { "x-owner-key": OWNER_KEY },
      }),
      { params: Promise.resolve({ code: "B2MMAA" }) },
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.bill.total).toBe(198);
    expect(Object.keys(json.questions[0]).sort()).toEqual([
      "closingText",
      "id",
      "myAnswer",
      "outcome",
      "status",
      "text",
    ]);
  });
});

describe("POST /api/rooms/[code]/manage/close", () => {
  it("房主可關閉房間且重複關閉具等冪性", async () => {
    const res1 = await postClose(
      new Request("http://localhost/close", {
        method: "POST",
        headers: { "x-owner-key": OWNER_KEY },
      }),
      { params: Promise.resolve({ code: " b2mmaa " }) },
    );
    expect(res1.status).toBe(200);
    expect(res1.headers.get("Cache-Control")).toBe("no-store");
    expect(await res1.json()).toEqual({
      status: "closed",
      closedAt: "2026-12-20T13:00:00.000Z",
    });

    const res2 = await postClose(
      new Request("http://localhost/close", {
        method: "POST",
        headers: { "x-owner-key": OWNER_KEY },
      }),
      { params: Promise.resolve({ code: "B2MMAA" }) },
    );
    expect(res2.status).toBe(200);
    expect(await res2.json()).toEqual({
      status: "closed",
      closedAt: "2026-12-20T13:00:00.000Z",
    });
    expect(state.rooms.get(BILL_ROOM_ID)?.status).toBe("closed");
  });

  it("沒權限回 403，房間不存在回 404", async () => {
    const noKey = await postClose(
      new Request("http://localhost/close", { method: "POST" }),
      { params: Promise.resolve({ code: "B2MMAA" }) },
    );
    expect(noKey.status).toBe(403);

    const wrongKey = await postClose(
      new Request("http://localhost/close", {
        method: "POST",
        headers: { "x-owner-key": "wrong-key" },
      }),
      { params: Promise.resolve({ code: "B2MMAA" }) },
    );
    expect(wrongKey.status).toBe(403);

    const missing = await postClose(
      new Request("http://localhost/close", {
        method: "POST",
        headers: { "x-owner-key": OWNER_KEY },
      }),
      { params: Promise.resolve({ code: "ZZZZZZ" }) },
    );
    expect(missing.status).toBe(404);
  });
});

describe("PATCH /api/rooms/[code]/manage/members/[id]", () => {
  it("房主可勾選與取消已收到款項", async () => {
    const paidRes = await patchMember(
      new Request("http://localhost/member", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-owner-key": OWNER_KEY,
        },
        body: JSON.stringify({ paid: true }),
      }),
      { params: Promise.resolve({ code: " b2mmaa ", id: M_B }) },
    );
    expect(paidRes.status).toBe(200);
    expect(paidRes.headers.get("Cache-Control")).toBe("no-store");
    expect(await paidRes.json()).toEqual({
      id: M_B,
      name: "B",
      paidAt: "2026-12-20T13:05:00.000Z",
    });

    const unpaidRes = await patchMember(
      new Request("http://localhost/member", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-owner-key": OWNER_KEY,
        },
        body: JSON.stringify({ paid: false }),
      }),
      { params: Promise.resolve({ code: "B2MMAA", id: M_B }) },
    );
    expect(unpaidRes.status).toBe(200);
    expect((await unpaidRes.json()).paidAt).toBeNull();
  });

  it("勾「已收到」時金額和房主看到的不同，就不勾並回 409", async () => {
    const mark = (amount: number) =>
      patchMember(
        new Request("http://localhost/member", {
          method: "PATCH",
          headers: { "x-owner-key": OWNER_KEY },
          body: JSON.stringify({ paid: true, amount }),
        }),
        { params: Promise.resolve({ code: "B2MMAA", id: M_B }) },
      );
    const changed = await mark(999);
    expect(changed.status).toBe(409);
    expect(await changed.json()).toEqual({ error: "amount_changed" });
    expect(state.members.get(M_B)?.paidAt).toBeNull();

    expect((await mark(33)).status).toBe(200);
    const paidAt = state.members.get(M_B)?.paidAt;
    expect(paidAt).not.toBeNull();

    // 另一個裝置還停在舊的金額，不能把已經勾好的取消
    expect((await mark(999)).status).toBe(409);
    expect(state.members.get(M_B)?.paidAt).toBe(paidAt);
    expect((await mark(33)).status).toBe(200);
  });

  it("讀完帳單才有人改認領：金額沒變就照勾，變了就不勾", async () => {
    const mark = () =>
      patchMember(
        new Request("http://localhost/member", {
          method: "PATCH",
          headers: { "x-owner-key": OWNER_KEY },
          body: JSON.stringify({ paid: true, amount: 33 }),
        }),
        { params: Promise.resolve({ code: "B2MMAA", id: M_B }) },
      );
    state.beforeMark = [
      () => {
        state.version += 1;
        state.bills.get(BILL_ROOM_ID)!.items[0].price *= 2;
      },
    ];
    const changed = await mark();
    expect(changed.status).toBe(409);
    expect(await changed.json()).toEqual({ error: "amount_changed" });
    expect(state.members.get(M_B)?.paidAt).toBeNull();

    state.bills.get(BILL_ROOM_ID)!.items[0].price /= 2;
    state.beforeMark = [() => (state.version += 1)];
    expect((await mark()).status).toBe(200);
    expect(state.members.get(M_B)?.paidAt).not.toBeNull();
  });

  it("沒權限回 403、格式錯誤回 400、不存在或跨房成員回 404", async () => {
    const noKey = await patchMember(
      new Request("http://localhost/member", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paid: true }),
      }),
      { params: Promise.resolve({ code: "B2MMAA", id: M_B }) },
    );
    expect(noKey.status).toBe(403);

    const wrongKey = await patchMember(
      new Request("http://localhost/member", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-owner-key": "wrong-key",
        },
        body: JSON.stringify({ paid: true }),
      }),
      { params: Promise.resolve({ code: "B2MMAA", id: M_B }) },
    );
    expect(wrongKey.status).toBe(403);

    const signalRoom = await patchMember(
      new Request("http://localhost/member", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-owner-key": OWNER_KEY,
        },
        body: JSON.stringify({ paid: true }),
      }),
      { params: Promise.resolve({ code: "S2GNAA", id: M_B }) },
    );
    expect(signalRoom.status).toBe(404);

    const badBody = await patchMember(
      new Request("http://localhost/member", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-owner-key": OWNER_KEY,
        },
        body: JSON.stringify({ paid: "yes" }),
      }),
      { params: Promise.resolve({ code: "B2MMAA", id: M_B }) },
    );
    expect(badBody.status).toBe(400);

    const badJson = await patchMember(
      new Request("http://localhost/member", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-owner-key": OWNER_KEY,
        },
        body: "{bad",
      }),
      { params: Promise.resolve({ code: "B2MMAA", id: M_B }) },
    );
    expect(badJson.status).toBe(400);

    const badUuid = await patchMember(
      new Request("http://localhost/member", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-owner-key": OWNER_KEY,
        },
        body: JSON.stringify({ paid: true }),
      }),
      { params: Promise.resolve({ code: "B2MMAA", id: "not-a-uuid" }) },
    );
    expect(badUuid.status).toBe(404);

    const crossRoom = await patchMember(
      new Request("http://localhost/member", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-owner-key": OWNER_KEY,
        },
        body: JSON.stringify({ paid: true }),
      }),
      { params: Promise.resolve({ code: "B2MMAA", id: M_OTHER }) },
    );
    expect(crossRoom.status).toBe(404);

    const missingRoom = await patchMember(
      new Request("http://localhost/member", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-owner-key": OWNER_KEY,
        },
        body: JSON.stringify({ paid: true }),
      }),
      { params: Promise.resolve({ code: "ZZZZZZ", id: M_B }) },
    );
    expect(missingRoom.status).toBe(404);
  });
});

describe("PUT /api/rooms/[code]/members/[id]/claims", () => {
  const put = (
    body: unknown,
    { code = "B2MMAA", id = M_B, headers = {} as Record<string, string> } = {},
  ) =>
    putClaims(
      new Request("http://localhost/claims", {
        method: "PUT",
        headers,
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
      { params: Promise.resolve({ code, id }) },
    );

  it("認領成功，只把網址上的房間和成員交給資料庫", async () => {
    const res = await put({ claims: [{ itemId: I_DRINKS, count: 2 }] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
    expect(claimItems).toHaveBeenCalledWith(BILL_ROOM_ID, M_B, [{ itemId: I_DRINKS, count: 2 }]);
  });

  it("沒有改也可以送，0 是取消那一個", async () => {
    const cancel = [{ itemId: I_DRINKS, count: 0 }];
    expect((await put({ claims: cancel })).status).toBe(200);
    expect(claimItems).toHaveBeenCalledWith(BILL_ROOM_ID, M_B, cancel);
    expect((await put({ claims: [] })).status).toBe(200);
    expect(claimItems).toHaveBeenCalledWith(BILL_ROOM_ID, M_B, []);
  });

  it("內容不對回 400，不碰資料庫", async () => {
    for (const body of [
      "{",
      {},
      { claims: "x" },
      { claims: [{ itemId: "不是編號", count: 1 }] },
      { claims: [{ itemId: I_DRINKS }] },
      ...[-1, 1.5, 100, "2"].map((count) => ({ claims: [{ itemId: I_DRINKS, count }] })),
      { claims: Array(2).fill({ itemId: I_DRINKS, count: 1 }) },
      { claims: [], memberId: M_A },
    ]) {
      expect((await put(body)).status).toBe(400);
    }
    expect(claimItems).not.toHaveBeenCalled();
  });

  it("別的網站代送回 403，不碰資料庫", async () => {
    const res = await put({ claims: [] }, { headers: { "sec-fetch-site": "cross-site" } });
    expect(res.status).toBe(403);
    expect(claimItems).not.toHaveBeenCalled();
  });

  it("房間或成員不存在回 404", async () => {
    expect((await put({ claims: [] }, { code: "ZZZZZZ" })).status).toBe(404);
    expect((await put({ claims: [] }, { id: "abc" })).status).toBe(404);
    state.claimResult = { ok: false, reason: "not_found" };
    expect((await put({ claims: [] }, { id: M_OTHER })).status).toBe(404);
  });

  it("房間已關閉或已收到款項回 409", async () => {
    for (const reason of ["room_closed", "claim_locked"] as const) {
      state.claimResult = { ok: false, reason };
      const res = await put({ claims: [] });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: reason });
    }
  });
});

describe("讓大家認領的帳單", () => {
  const load = async (weights: Record<string, number>, price = 100, quantity = 1) => {
    const bill = state.bills.get(BILL_ROOM_ID)!;
    state.bills.set(BILL_ROOM_ID, {
      ...bill,
      serviceFeePct: 0,
      items: [
        { id: I_DRINKS, roomId: BILL_ROOM_ID, name: "飲料", price, splitMode: "ratio", sortOrder: 0, claimable: true, quantity },
      ],
      shares: [M_A, M_B, M_C].map((memberId) => ({
        itemId: I_DRINKS,
        memberId,
        weight: weights[memberId] ?? 0,
      })),
    });
    const res = await getRoom(new Request("http://localhost/room"), {
      params: Promise.resolve({ code: "B2MMAA" }),
    });
    expect(res.status).toBe(200);
    const { bill: dto } = await res.json();
    return {
      item: dto.items[0],
      amounts: dto.members.map((m: { amount: number }) => m.amount),
    };
  };

  it("沒有人認領時先算付款人的", async () => {
    const { item, amounts } = await load({});
    expect(amounts).toEqual([100, 0, 0]);
    expect(item.claimable).toBe(true);
    expect(item.shares[M_A]).toBe(100);
    expect(Object.values(item.weights)).toEqual([0, 0, 0]);
  });

  it("一個人認領就全部算他的，兩個人認領就平分", async () => {
    expect((await load({ [M_B]: 1 })).amounts).toEqual([0, 100, 0]);
    expect((await load({ [M_B]: 1, [M_C]: 1 })).amounts).toEqual([0, 50, 50]);
  });

  it("各自認領幾個就付幾個，剩下的先算付款人的", async () => {
    const some = await load({ [M_B]: 2, [M_C]: 1 }, 240, 6);
    expect(some.amounts).toEqual([120, 80, 40]);
    expect(some.item.quantity).toBe(6);
    expect((await load({ [M_A]: 1, [M_B]: 2 }, 240, 6)).amounts).toEqual([160, 80, 0]);
    // 選的總數比數量多，照各自的個數分
    expect((await load({ [M_B]: 6, [M_C]: 2 }, 240, 6)).amounts).toEqual([0, 180, 60]);
  });
});
