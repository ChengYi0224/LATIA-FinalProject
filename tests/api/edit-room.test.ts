import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BillDataRecord } from "@/lib/db/bill";
import type { UpdateRoomInput, UpdateRoomResult } from "@/lib/db/edit";
import { hashOwnerKey } from "@/lib/vote/crypto";

const OWNER_KEY = "owner-key-edit-room-secret";
const ROOM_ID = "20000000-0000-4000-8000-000000000001";
const A = "30000000-0000-4000-8000-000000000001";
const B = "30000000-0000-4000-8000-000000000002";
const C = "30000000-0000-4000-8000-000000000003";
const SOUP = "40000000-0000-4000-8000-000000000001";
const Q1 = "10000000-0000-4000-8000-000000000001";
const Q2 = "10000000-0000-4000-8000-000000000002";

const mocks = vi.hoisted(() => ({
  room: null as Record<string, unknown> | null,
  bill: null as unknown,
  turnout: {} as Record<string, number>,
  deletedQuestions: [] as string[],
  getRoomEditVersion: vi.fn(),
  updateRoom: vi.fn(),
  getRoomFingerprint: vi.fn(),
  getBillByRoom: vi.fn(),
  takeRoomQuota: vi.fn(),
}));

vi.mock("@/lib/db/vote", () => ({
  getRoomByCode: vi.fn(async () => ({ ok: true, room: mocks.room })),
  getQuestionsByRoom: vi.fn(async () => ({
    ok: true,
    questions: [Q1, Q2].map((id, index) => ({
      id,
      roomId: ROOM_ID,
      text: `題目${index + 1}`,
      status: "voting",
      outcome: null,
      closingText: null,
      sortOrder: index,
    })),
  })),
  getQuestionTurnout: vi.fn(async (_roomId: string, id: string) =>
    mocks.deletedQuestions.includes(id)
      ? { ok: false, reason: "not_found" }
      : { ok: true, turnout: mocks.turnout[id] ?? 0 },
  ),
}));

vi.mock("@/lib/db/bill", () => ({
  getBillByRoom: mocks.getBillByRoom,
  takeRoomQuota: mocks.takeRoomQuota,
}));

vi.mock("@/lib/db/edit", () => ({
  getRoomThresholds: vi.fn(async () => ({
    ok: true,
    name: "剛改的名稱",
    expectedTotal: 3,
    questions: [Q1, Q2].map((id) => ({ id, requiredVotes: 2 })),
  })),
  getRoomFingerprint: mocks.getRoomFingerprint,
  getRoomEditVersion: mocks.getRoomEditVersion,
  updateRoom: mocks.updateRoom,
}));

import { GET, PUT } from "@/app/api/rooms/[code]/manage/edit/route";

const URL_BASE = "http://localhost/api/rooms/B2MMAA/manage/edit";
const context = { params: Promise.resolve({ code: "B2MMAA" }) };

function makeBill(paidIds: string[]): BillDataRecord {
  return {
    payerMemberId: A,
    serviceFeePct: 0,
    paymentBankCode: null,
    paymentAccount: null,
    members: [A, B, C].map((id, index) => ({
      id,
      roomId: ROOM_ID,
      name: ["甲", "乙", "丙"][index],
      roundUp: false,
      paidAt: paidIds.includes(id) ? "2026-12-29T10:00:00.000Z" : null,
    })),
    items: [
      { id: SOUP, roomId: ROOM_ID, name: "鍋底", price: 300, splitMode: "equal", sortOrder: 0, claimable: false, quantity: 1 },
    ],
    shares: [A, B, C].map((memberId) => ({ itemId: SOUP, memberId, weight: 1 })),
  };
}

function makeBody(price = 300, extra: Record<string, unknown> = {}) {
  return {
    type: "bill",
    version: "v1",
    name: "聚餐",
    members: [
      { id: A, name: "甲" },
      { id: B, name: "乙" },
      { id: C, name: "丙" },
    ],
    payerIndex: 0,
    items: [{ id: SOUP, name: "鍋底", price, splitMode: "equal", weights: [1, 1, 1] }],
    serviceFeePct: 0,
    ...extra,
  };
}

async function put(body: unknown, ownerKey = OWNER_KEY, extra: Record<string, string> = {}) {
  const res = await PUT(
    new Request(URL_BASE, {
      method: "PUT",
      headers: { "content-type": "application/json", "x-owner-key": ownerKey, ...extra },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    context,
  );
  return { status: res.status, json: await res.json() };
}

async function get(ownerKey?: string) {
  const res = await GET(
    new Request(URL_BASE, { headers: ownerKey ? { "x-owner-key": ownerKey } : {} }),
    context,
  );
  return { status: res.status, json: await res.json() };
}

function reply(...results: UpdateRoomResult[]) {
  for (const result of results) {
    mocks.updateRoom.mockResolvedValueOnce(result);
  }
}

beforeEach(() => {
  mocks.room = {
    id: ROOM_ID,
    code: "B2MMAA",
    name: "聚餐",
    type: "bill",
    status: "open",
    ownerKeyHash: hashOwnerKey(OWNER_KEY),
  };
  mocks.turnout = {};
  mocks.deletedQuestions = [];
  mocks.getRoomEditVersion.mockReset().mockResolvedValue({ ok: true, version: "v1" });
  mocks.updateRoom.mockReset();
  mocks.takeRoomQuota.mockReset();
  mocks.getRoomFingerprint.mockReset().mockResolvedValue({ ok: true, fingerprint: "f1" });
  mocks.getBillByRoom.mockReset().mockResolvedValue({ ok: true, bill: makeBill([]) });
});

describe("GET /api/rooms/[code]/manage/edit", () => {
  it("沒有房主金鑰看不到門檻", async () => {
    expect((await get()).status).toBe(403);
    expect((await get("wrong-key")).status).toBe(403);
  });

  it("旅行房間沒有編輯頁，讀和存都擋下", async () => {
    mocks.room = { ...mocks.room, type: "trip" };
    expect((await get(OWNER_KEY)).status).toBe(404);
    expect((await put(makeBody())).status).toBe(404);
    expect(mocks.updateRoom).not.toHaveBeenCalled();
  });

  it("回傳題目的門檻，有人投過的標成不能改，不回傳票數", async () => {
    mocks.turnout = { [Q2]: 1 };
    const { status, json } = await get(OWNER_KEY);
    expect(status).toBe(200);
    expect(json.expectedTotal).toBe(3);
    expect(json.version).toBe("v1");
    // 讀到一半改了名稱，要和版本同一份
    expect(json.room.name).toBe("剛改的名稱");
    expect(json.questions).toEqual([
      { id: Q1, text: "題目1", requiredVotes: 2, locked: false },
      { id: Q2, text: "題目2", requiredVotes: 2, locked: true },
    ]);
    expect(json.bill.items[0].name).toBe("鍋底");
  });

  it("讀到一半有題目在別台裝置刪掉，照樣打得開", async () => {
    mocks.deletedQuestions = [Q1];
    const { status, json } = await get(OWNER_KEY);
    expect(status).toBe(200);
    expect(json.questions.map((question: { id: string }) => question.id)).toEqual([Q2]);
  });
});

describe("PUT /api/rooms/[code]/manage/edit", () => {
  it("內容不對、種類不對、金鑰不對都不寫入", async () => {
    expect((await put("{")).status).toBe(400);
    expect((await put(makeBody(300, { payerIndex: 9 }))).status).toBe(400);
    expect(
      (await put({ type: "signal", version: "v1", name: "x", expectedTotal: 3, questions: [{ text: "a", requiredVotes: 1 }] })).status,
    ).toBe(400);
    expect((await put(makeBody(), "wrong-key")).status).toBe(403);
    const { members, items } = makeBody();
    const question = { id: Q1, text: "題目1", requiredVotes: 2 };
    for (const twice of [
      { members: [members[0], { ...members[0], name: "丁" }, members[2]] },
      { items: [items[0], items[0]] },
      { questions: [question, question] },
    ]) {
      expect((await put(makeBody(300, twice))).status).toBe(400);
    }
    expect(mocks.updateRoom).not.toHaveBeenCalled();
  });

  it("沒有人已收到，直接存", async () => {
    reply({ ok: true });
    expect((await put(makeBody(600))).status).toBe(200);
    const input = mocks.updateRoom.mock.calls[0][1] as UpdateRoomInput;
    expect(input).toMatchObject({ fingerprint: "f1", expectedTotal: 3, unpaidMemberIds: [] });
  });

  it("別台裝置存過就不寫入，沒帶版本也不行", async () => {
    mocks.getRoomEditVersion.mockResolvedValue({ ok: true, version: "v2" });
    expect(await put(makeBody(600))).toEqual({ status: 409, json: { error: "conflict" } });
    expect((await put(makeBody(600, { version: undefined }))).status).toBe(400);
    expect(mocks.updateRoom).not.toHaveBeenCalled();
  });

  it("比對完版本到寫入之間，別台裝置剛好存了，也不蓋掉", async () => {
    mocks.getRoomEditVersion
      .mockResolvedValueOnce({ ok: true, version: "v1" })
      .mockResolvedValueOnce({ ok: true, version: "v2" });
    reply({ ok: false, reason: "stale" });
    expect(await put(makeBody(600))).toEqual({ status: 409, json: { error: "conflict" } });
    expect(mocks.updateRoom).toHaveBeenCalledTimes(1);
  });

  it("會動到已收到的人時先回報是誰，確認後才存，並取消他們的已收到", async () => {
    mocks.getBillByRoom.mockResolvedValue({ ok: true, bill: makeBill([B]) });
    const asked = await put(makeBody(600));
    expect(asked).toEqual({ status: 409, json: { error: "paid_changed", members: [{ id: B, name: "乙" }] } });
    expect(mocks.updateRoom).not.toHaveBeenCalled();

    reply({ ok: true });
    expect((await put(makeBody(600, { unpaidMemberIds: [B] }))).status).toBe(200);
    expect(mocks.updateRoom.mock.calls[0][1].unpaidMemberIds).toEqual([B]);
  });

  it("確認之後又有別人被勾已收到，要再問一次", async () => {
    mocks.getBillByRoom.mockResolvedValue({ ok: true, bill: makeBill([B, C]) });
    const { status, json } = await put(makeBody(600, { unpaidMemberIds: [B] }));
    expect(status).toBe(409);
    expect(json.members.map((member: { name: string }) => member.name)).toEqual(["乙", "丙"]);
    expect(mocks.updateRoom).not.toHaveBeenCalled();
  });

  it("多加的資料要扣建房額度，超過就不存", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-secret");
    const headers = { "x-vercel-forwarded-for": "203.0.113.7" };
    const rice = { name: "白飯", price: 30, splitMode: "equal", weights: [1, 1, 1] };
    const bigger = makeBody(300, { items: [...makeBody().items, rice] });

    mocks.updateRoom.mockResolvedValue({ ok: true });
    expect((await put(makeBody(), OWNER_KEY, headers)).status).toBe(200);
    expect(mocks.takeRoomQuota).not.toHaveBeenCalled();

    mocks.takeRoomQuota.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect((await put(bigger, OWNER_KEY, headers)).status).toBe(200);
    expect(mocks.takeRoomQuota).toHaveBeenCalledWith(expect.any(String), 4);
    mocks.updateRoom.mockClear();
    expect(await put(bigger, OWNER_KEY, headers)).toEqual({ status: 429, json: { error: "too_many_rooms" } });
    expect(mocks.updateRoom).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it("存之前帳單剛好變了，重新讀再存一次", async () => {
    mocks.getRoomFingerprint
      .mockResolvedValueOnce({ ok: true, fingerprint: "f1" })
      .mockResolvedValueOnce({ ok: true, fingerprint: "f2" });
    reply({ ok: false, reason: "stale" }, { ok: true });
    expect((await put(makeBody())).status).toBe(200);
    expect(mocks.updateRoom.mock.calls.map((call) => call[1].fingerprint)).toEqual(["f1", "f2"]);
  });

  it("重讀時剛好有人被勾已收到，改成先問", async () => {
    mocks.getBillByRoom
      .mockResolvedValueOnce({ ok: true, bill: makeBill([]) })
      .mockResolvedValueOnce({ ok: true, bill: makeBill([C]) });
    reply({ ok: false, reason: "stale" });
    expect((await put(makeBody(600))).json).toEqual({ error: "paid_changed", members: [{ id: C, name: "丙" }] });
  });

  it("認領改回自己分，存之前又有人認領，請房主再存一次", async () => {
    const bill = makeBill([]);
    bill.items[0] = { ...bill.items[0], claimable: true, splitMode: "ratio", quantity: 6 };
    mocks.getBillByRoom.mockResolvedValue({ ok: true, bill });
    const item = { ...makeBody().items[0], seenClaims: [0, 1, 1] };
    expect(await put(makeBody(300, { items: [item] }))).toEqual({ status: 409, json: { error: "conflict" } });
    expect(mocks.updateRoom).not.toHaveBeenCalled();
  });

  it("一直在變就放棄，請房主再試", async () => {
    mocks.updateRoom.mockResolvedValue({ ok: false, reason: "stale" });
    expect(await put(makeBody())).toEqual({ status: 409, json: { error: "conflict" } });
    expect(mocks.updateRoom).toHaveBeenCalledTimes(5);
  });

  it.each(["room_closed", "too_many_votes", "question_locked", "gone"] as const)(
    "資料庫回 %s 時回 409",
    async (reason) => {
      reply({ ok: false, reason });
      expect(await put(makeBody())).toEqual({ status: 409, json: { error: reason } });
    },
  );
});
