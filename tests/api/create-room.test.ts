import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CreateRoomInput, CreateRoomResult } from "@/lib/db/bill";
import { isValidRoomCode } from "@/lib/rooms/code";
import { hashOwnerKey } from "@/lib/vote/crypto";

const TEMPLATE_ACTIVE = "20000000-0000-0000-0000-000000000001";
const TEMPLATE_INACTIVE = "20000000-0000-0000-0000-000000000002";

const state = vi.hoisted(() => ({
  calls: [] as CreateRoomInput[],
  conflictsRemaining: 0,
  forceInvalid: false,
  quotaLeft: true,
  quotaCalls: [] as Array<{ clientHash: string; rows: number }>,
}));

vi.mock("@/lib/db/bill", () => ({
  takeRoomQuota: vi.fn(async (clientHash: string, rows: number) => {
    state.quotaCalls.push({ clientHash, rows });
    return state.quotaLeft;
  }),
  createRoom: vi.fn(async (input: CreateRoomInput): Promise<CreateRoomResult> => {
    state.calls.push(input);
    if (state.forceInvalid) {
      return { ok: false, reason: "invalid_input" };
    }
    if (
      input.questions.some((q) => q.templateId === TEMPLATE_INACTIVE)
    ) {
      return { ok: false, reason: "invalid_input" };
    }
    if (state.conflictsRemaining > 0) {
      state.conflictsRemaining -= 1;
      return { ok: false, reason: "code_conflict" };
    }
    return {
      ok: true,
      id: "00000000-0000-0000-0000-000000000123",
      code: input.code,
    };
  }),
}));

import { POST as postCreateRoom } from "@/app/api/rooms/route";

beforeEach(() => {
  state.calls.length = 0;
  state.conflictsRemaining = 0;
  state.forceInvalid = false;
  state.quotaLeft = true;
  state.quotaCalls.length = 0;
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-key");
});

function makeRequest(body: unknown, headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/rooms", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

describe("POST /api/rooms", () => {
  it("建立分帳房間成功，只存房主金鑰雜湊，並於回應回傳一次金鑰", async () => {
    const res = await postCreateRoom(
      makeRequest({
        type: "bill",
        name: "  週五聚餐  ",
        members: [{ name: "小明" }, { name: "小華" }, { name: "小美" }],
        payerIndex: 1,
        items: [
          { name: "飲料", price: 180, splitMode: "ratio", weights: [4, 1, 1] },
        ],
        serviceFeePct: 10,
        payment: { bankCode: "812", account: "1234567890" },
        questions: [{ templateId: TEMPLATE_ACTIVE, thresholdPct: 60 }],
      }),
    );

    expect(res.status).toBe(201);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const json = await res.json();
    expect(Object.keys(json).sort()).toEqual(["ownerKey", "room"]);
    expect(Object.keys(json.room).sort()).toEqual([
      "code",
      "name",
      "status",
      "type",
    ]);
    expect(isValidRoomCode(json.room.code)).toBe(true);
    expect(json.room.name).toBe("週五聚餐");
    expect(json.room.type).toBe("bill");
    expect(json.room.status).toBe("open");
    expect(typeof json.ownerKey).toBe("string");
    expect(json.ownerKey.length).toBeGreaterThanOrEqual(24);

    expect(state.calls).toHaveLength(1);
    const dbInput = state.calls[0];
    expect(dbInput.expectedTotal).toBe(3);
    expect(dbInput.payerIndex).toBe(1);
    expect(dbInput.ownerKeyHash).toBe(hashOwnerKey(json.ownerKey));
    expect(dbInput.ownerKeyHash).not.toBe(json.ownerKey);
  });

  it("建立匿名投票房間成功（含模板題與自訂題）", async () => {
    const res = await postCreateRoom(
      makeRequest({
        type: "signal",
        name: "匿名測試",
        expectedTotal: 6,
        questions: [
          { templateId: TEMPLATE_ACTIVE },
          { text: "要續攤嗎", requiredVotes: 4 },
        ],
      }),
    );

    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.room.type).toBe("signal");
    expect(state.calls[0].members).toEqual([]);
    expect(state.calls[0].items).toEqual([]);
    expect(state.calls[0].payerIndex).toBeNull();
    expect(state.calls[0].questions).toHaveLength(2);
  });

  it("建房可傳入 roundUp，付款人一律強制為 false，非布林值回 400", async () => {
    const okRes = await postCreateRoom(
      makeRequest({
        type: "bill",
        name: "無條件進位測試",
        members: [
          { name: "甲", roundUp: true },
          { name: "乙", roundUp: true },
          { name: "丙" },
        ],
        payerIndex: 0,
        items: [{ name: "火鍋", price: 100, splitMode: "equal", weights: [1, 1, 1] }],
      }),
    );
    expect(okRes.status).toBe(201);
    expect(state.calls[0].members).toEqual([
      { name: "甲", roundUp: false },
      { name: "乙", roundUp: true },
      { name: "丙", roundUp: false },
    ]);

    const badRes = await postCreateRoom(
      makeRequest({
        type: "bill",
        name: "錯誤格式",
        members: [
          { name: "甲", roundUp: "yes" },
          { name: "乙" },
        ],
        payerIndex: 0,
        items: [],
      }),
    );
    expect(badRes.status).toBe(400);
  });

  it("房間代碼衝突時自動重新產生並重試，用盡次數回 500", async () => {
    state.conflictsRemaining = 2;
    const okRes = await postCreateRoom(
      makeRequest({
        type: "signal",
        name: "撞碼重試",
        expectedTotal: 4,
        questions: [{ text: "該散了嗎", requiredVotes: 2 }],
      }),
    );
    expect(okRes.status).toBe(201);
    expect(state.calls).toHaveLength(3);

    state.calls.length = 0;
    state.conflictsRemaining = 10;
    const failRes = await postCreateRoom(
      makeRequest({
        type: "signal",
        name: "撞碼失敗",
        expectedTotal: 4,
        questions: [{ text: "該散了嗎", requiredVotes: 2 }],
      }),
    );
    expect(failRes.status).toBe(500);
    expect(await failRes.json()).toEqual({ error: "internal_error" });
    expect(state.calls).toHaveLength(5);
  });

  it("壞 JSON 與不合規則的建房請求回 400", async () => {
    const badJson = await postCreateRoom(
      new Request("http://localhost/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{bad",
      }),
    );
    expect(badJson.status).toBe(400);

    const invalidCases = [
      { type: "signal", name: "  ", expectedTotal: 5, questions: [{ text: "Q", requiredVotes: 2 }] },
      { type: "signal", name: "偷渡名單", expectedTotal: 5, members: [{ name: "A" }], questions: [{ text: "Q", requiredVotes: 2 }] },
      { type: "signal", name: "停用模板", expectedTotal: 5, questions: [{ templateId: TEMPLATE_INACTIVE }] },
      { type: "signal", name: "題目太長", expectedTotal: 5, questions: [{ text: "字".repeat(41), requiredVotes: 2 }] },
      {
        type: "bill",
        name: "人數不符",
        expectedTotal: 4,
        members: [{ name: "A" }, { name: "B" }],
        payerIndex: 0,
        items: [],
      },
      {
        type: "bill",
        name: "全零份數",
        members: [{ name: "A" }, { name: "B" }],
        payerIndex: 0,
        items: [{ name: "菜", price: 100, splitMode: "equal", weights: [0, 0] }],
      },
      {
        type: "bill",
        name: "付款只填一半",
        members: [{ name: "A" }, { name: "B" }],
        payerIndex: 0,
        items: [],
        payment: { bankCode: "812" },
      },
    ];

    for (const payload of invalidCases) {
      const res = await postCreateRoom(makeRequest(payload));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_input" });
    }
  });

  it("2 人分帳無題目成功，有題目回 400", async () => {
    const okRes = await postCreateRoom(
      makeRequest({
        type: "bill",
        name: "兩人餐",
        members: [{ name: "A" }, { name: "B" }],
        payerIndex: 0,
        items: [{ name: "麵", price: 200, splitMode: "equal", weights: [1, 1] }],
      }),
    );
    expect(okRes.status).toBe(201);

    const badRes = await postCreateRoom(
      makeRequest({
        type: "bill",
        name: "兩人有題",
        members: [{ name: "A" }, { name: "B" }],
        payerIndex: 0,
        items: [],
        questions: [{ text: "該散了嗎", requiredVotes: 1 }],
      }),
    );
    expect(badRes.status).toBe(400);
  });

  const FROM_VERCEL = { "x-vercel-forwarded-for": "203.0.113.7" };
  const SIGNAL_ROOM = {
    type: "signal",
    name: "投票",
    expectedTotal: 5,
    questions: [{ text: "要續攤嗎", requiredVotes: 3 }],
  };

  it("這個網路的額度用完時回 429，不建房間", async () => {
    state.quotaLeft = false;
    const res = await postCreateRoom(makeRequest(SIGNAL_ROOM, FROM_VERCEL));
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "too_many_rooms" });
    expect(state.calls).toHaveLength(0);
  });

  it("額度算的是寫入筆數，傳出去的是雜湊不是 IP", async () => {
    const res = await postCreateRoom(
      makeRequest(
        {
          type: "bill",
          name: "聚餐",
          members: [{ name: "甲" }, { name: "乙" }, { name: "丙" }],
          payerIndex: 0,
          items: Array.from({ length: 10 }, (_, index) => ({
            name: `品項${index}`,
            price: 100,
            splitMode: "equal",
            weights: [1, 1, 1],
          })),
          questions: [{ templateId: TEMPLATE_ACTIVE }],
        },
        FROM_VERCEL,
      ),
    );
    expect(res.status).toBe(201);
    // 房間 1、名單 3、品項 10、份數 30、題目 1
    expect(state.quotaCalls).toEqual([
      { clientHash: expect.stringMatching(/^[0-9a-f]{64}$/), rows: 45 },
    ]);
  });

  it("只有一題的投票也扣最低額度", async () => {
    await postCreateRoom(makeRequest(SIGNAL_ROOM, FROM_VERCEL));
    expect(state.quotaCalls[0].rows).toBe(30);
  });

  it("不在 Vercel 上執行時不限制", async () => {
    state.quotaLeft = false;
    const res = await postCreateRoom(
      makeRequest(SIGNAL_ROOM, { "x-forwarded-for": "203.0.113.7" }),
    );
    expect(res.status).toBe(201);
    expect(state.quotaCalls).toHaveLength(0);
  });

  it("別的網站代送回 403，不扣額度也不建房間", async () => {
    const foreignHeaders: Array<Record<string, string>> = [
      { "sec-fetch-site": "cross-site" },
      { "sec-fetch-site": "same-site" },
      { origin: "https://evil.example" },
    ];
    for (const headers of foreignHeaders) {
      const res = await postCreateRoom(makeRequest(SIGNAL_ROOM, { ...FROM_VERCEL, ...headers }));
      expect(res.status).toBe(403);
    }
    expect(state.quotaCalls).toHaveLength(0);
    expect(state.calls).toHaveLength(0);
  });

  it("從本站頁面送出照常建房間", async () => {
    const res = await postCreateRoom(
      makeRequest(SIGNAL_ROOM, { ...FROM_VERCEL, "sec-fetch-site": "same-origin" }),
    );
    expect(res.status).toBe(201);
  });
});
