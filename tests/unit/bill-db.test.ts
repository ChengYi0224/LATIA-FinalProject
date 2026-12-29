import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { createBillDb } from "@/lib/db/bill";
import type { Sha256Hex } from "@/lib/vote/crypto";

interface QueryOutcome {
  data: unknown;
  error: { code: string; message?: string } | null;
}

function createFakeBillClient(handlers: {
  select?: (table: string, cols: string) => {
    maybeSingle?: QueryOutcome;
    returns?: QueryOutcome;
  };
  update?: (
    table: string,
    values: Record<string, unknown>,
  ) => {
    maybeSingle?: QueryOutcome;
  };
  rpc?: (fn: string, params: Record<string, unknown>) => QueryOutcome;
}) {
  const selectCalls: Array<{ table: string; cols: string }> = [];
  const updateCalls: Array<{ table: string; values: Record<string, unknown> }> = [];
  const eqCalls: Array<{ table: string; op: "select" | "update"; col: string; val: unknown }> = [];
  const rpcCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];

  const client = {
    rpc: vi.fn(async (fn: string, params: Record<string, unknown> = {}) => {
      rpcCalls.push({ fn, params });
      return handlers.rpc?.(fn, params) ?? { data: null, error: null };
    }),
    from: vi.fn((table: string) => ({
      select: vi.fn((cols: string) => {
        selectCalls.push({ table, cols });
        const result = handlers.select?.(table, cols) ?? {};
        const chain = {
          eq: vi.fn((col: string, val: unknown) => {
            eqCalls.push({ table, op: "select", col, val });
            return chain;
          }),
          in: vi.fn(() => chain),
          order: vi.fn(() => chain),
          maybeSingle: vi.fn(
            async () => result.maybeSingle ?? { data: null, error: null },
          ),
          returns: vi.fn(async () => result.returns ?? { data: [], error: null }),
        };
        return chain;
      }),
      update: vi.fn((values: Record<string, unknown>) => {
        updateCalls.push({ table, values });
        const result = handlers.update?.(table, values) ?? {};
        const chain = {
          eq: vi.fn((col: string, val: unknown) => {
            eqCalls.push({ table, op: "update", col, val });
            return chain;
          }),
          select: vi.fn(() => chain),
          maybeSingle: vi.fn(
            async () => result.maybeSingle ?? { data: null, error: null },
          ),
        };
        return chain;
      }),
    })),
  };

  return {
    client: client as unknown as SupabaseClient,
    selectCalls,
    updateCalls,
    eqCalls,
    rpcCalls,
  };
}

const ROOM_ID = "00000000-0000-0000-0000-000000000001";
const MEMBER_ID = "30000000-0000-0000-0000-000000000001";
const ITEM_ID = "40000000-0000-0000-0000-000000000001";

describe("分帳資料層", () => {
  it("讀取帳單資料時不碰 votes、owner_key_hash、expected_total", async () => {
    const fake = createFakeBillClient({
      select: (table) => {
        if (table === "rooms") {
          return {
            maybeSingle: {
              data: {
                service_fee_pct: "10.00",
                payment_bank_code: "812",
                payment_account: "1234567890",
                payer_member_id: MEMBER_ID,
              },
              error: null,
            },
          };
        }
        if (table === "members") {
          return {
            returns: {
              data: [
                { id: MEMBER_ID, room_id: ROOM_ID, name: "小明", paid_at: null },
              ],
              error: null,
            },
          };
        }
        if (table === "items") {
          return {
            returns: {
              data: [
                {
                  id: ITEM_ID,
                  room_id: ROOM_ID,
                  name: "飲料",
                  price: 180,
                  split_mode: "ratio",
                  sort_order: 0,
                },
              ],
              error: null,
            },
          };
        }
        return {
          returns: {
            data: [{ item_id: ITEM_ID, member_id: MEMBER_ID, weight: 4 }],
            error: null,
          },
        };
      },
    });

    const db = createBillDb(fake.client);
    const res = await db.getBillByRoom(ROOM_ID);

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.bill.serviceFeePct).toBe(10);
      expect(res.bill.paymentBankCode).toBe("812");
      expect(res.bill.items).toHaveLength(1);
      expect(res.bill.shares).toHaveLength(1);
    }

    const roomSelect = fake.selectCalls.find((c) => c.table === "rooms");
    expect(roomSelect?.cols).not.toContain("owner_key_hash");
    expect(roomSelect?.cols).not.toContain("expected_total");
    expect(fake.selectCalls.some((c) => c.table === "votes")).toBe(false);
  });

  it("份數沒讀完整時回 internal_error，不拿來算錢", async () => {
    const fake = createFakeBillClient({
      select: (table) => {
        if (table === "rooms") {
          return {
            maybeSingle: {
              data: {
                service_fee_pct: 0,
                payment_bank_code: null,
                payment_account: null,
                payer_member_id: MEMBER_ID,
              },
              error: null,
            },
          };
        }
        if (table === "members") {
          return {
            returns: {
              data: ["小明", "小華"].map((name, i) => ({
                id: i === 0 ? MEMBER_ID : ITEM_ID,
                room_id: ROOM_ID,
                name,
                paid_at: null,
              })),
              error: null,
            },
          };
        }
        if (table === "items") {
          return {
            returns: {
              data: [
                { id: ITEM_ID, room_id: ROOM_ID, name: "飲料", price: 180, split_mode: "equal", sort_order: 0 },
              ],
              error: null,
            },
          };
        }
        return {
          returns: {
            data: [{ item_id: ITEM_ID, member_id: MEMBER_ID, weight: 1 }],
            error: null,
          },
        };
      },
    });

    const res = await createBillDb(fake.client).getBillByRoom(ROOM_ID);

    expect(res).toEqual({ ok: false, reason: "internal_error" });
  });

  it("沒有品項時不查詢 item_shares，0 成員視為 not_found 防刪房競態", async () => {
    const fake = createFakeBillClient({
      select: (table) => {
        if (table === "rooms") {
          return {
            maybeSingle: {
              data: {
                service_fee_pct: 0,
                payment_bank_code: null,
                payment_account: null,
                payer_member_id: null,
              },
              error: null,
            },
          };
        }
        if (table === "members") {
          return {
            returns: {
              data: [{ id: MEMBER_ID, room_id: ROOM_ID, name: "小明", paid_at: null }],
              error: null,
            },
          };
        }
        return { returns: { data: [], error: null } };
      },
    });

    const db = createBillDb(fake.client);
    const res = await db.getBillByRoom(ROOM_ID);

    expect(res.ok).toBe(true);
    expect(fake.selectCalls.some((c) => c.table === "item_shares")).toBe(false);

    const raceFake = createFakeBillClient({
      select: (table) => {
        if (table === "rooms") {
          return {
            maybeSingle: {
              data: {
                service_fee_pct: 0,
                payment_bank_code: null,
                payment_account: null,
                payer_member_id: null,
              },
              error: null,
            },
          };
        }
        return { returns: { data: [], error: null } };
      },
    });
    expect(await createBillDb(raceFake.client).getBillByRoom(ROOM_ID)).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  it("closeRoom 只更新 open 房間，已關閉時等冪回傳既有 closed_at", async () => {
    const openFake = createFakeBillClient({
      update: () => ({
        maybeSingle: {
          data: { status: "closed", closed_at: "2026-12-20T12:00:00.000Z" },
          error: null,
        },
      }),
    });
    const openDb = createBillDb(openFake.client);
    expect(await openDb.closeRoom(ROOM_ID)).toEqual({
      ok: true,
      status: "closed",
      closedAt: "2026-12-20T12:00:00.000Z",
    });
    expect(openFake.eqCalls).toContainEqual({
      table: "rooms",
      op: "update",
      col: "status",
      val: "open",
    });

    const alreadyClosedFake = createFakeBillClient({
      update: () => ({ maybeSingle: { data: null, error: null } }),
      select: () => ({
        maybeSingle: {
          data: { status: "closed", closed_at: "2026-12-20T10:00:00.000Z" },
          error: null,
        },
      }),
    });
    const alreadyClosedDb = createBillDb(alreadyClosedFake.client);
    expect(await alreadyClosedDb.closeRoom(ROOM_ID)).toEqual({
      ok: true,
      status: "closed",
      closedAt: "2026-12-20T10:00:00.000Z",
    });

    const missingFake = createFakeBillClient({
      update: () => ({ maybeSingle: { data: null, error: null } }),
      select: () => ({ maybeSingle: { data: null, error: null } }),
    });
    const missingDb = createBillDb(missingFake.client);
    expect(await missingDb.closeRoom(ROOM_ID)).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  it("setMemberPaid 限制在同房間內更新，找不到回 not_found，DB 23514 轉 invalid_input", async () => {
    const fake = createFakeBillClient({
      update: (_table, values) => ({
        maybeSingle: {
          data: {
            id: MEMBER_ID,
            room_id: ROOM_ID,
            name: "小明",
            paid_at: values.paid_at,
          },
          error: null,
        },
      }),
    });
    const db = createBillDb(fake.client);
    const paidRes = await db.setMemberPaid(ROOM_ID, MEMBER_ID, true);
    expect(paidRes.ok).toBe(true);
    if (paidRes.ok) {
      expect(typeof paidRes.member.paidAt).toBe("string");
    }
    expect(fake.eqCalls).toContainEqual({
      table: "members",
      op: "update",
      col: "room_id",
      val: ROOM_ID,
    });

    const unpaidRes = await db.setMemberPaid(ROOM_ID, MEMBER_ID, false);
    expect(unpaidRes.ok).toBe(true);
    if (unpaidRes.ok) {
      expect(unpaidRes.member.paidAt).toBeNull();
    }

    const missingFake = createFakeBillClient({
      update: () => ({ maybeSingle: { data: null, error: null } }),
    });
    expect(await createBillDb(missingFake.client).setMemberPaid(ROOM_ID, MEMBER_ID, true)).toEqual({
      ok: false,
      reason: "not_found",
    });

    const errFake = createFakeBillClient({
      update: () => ({
        maybeSingle: { data: null, error: { code: "23514", message: "bad" } },
      }),
    });
    expect(await createBillDb(errFake.client).setMemberPaid(ROOM_ID, MEMBER_ID, true)).toEqual({
      ok: false,
      reason: "invalid_input",
    });
  });

  it("markMemberPaid 帶著指紋，帳單變了回 stale，付款人被擋", async () => {
    const mark = (outcome: QueryOutcome) => {
      const fake = createFakeBillClient({ rpc: () => outcome });
      return { fake, result: createBillDb(fake.client).markMemberPaid(ROOM_ID, MEMBER_ID, "fp") };
    };
    const paid = mark({ data: { status: "ok", paid_at: "2026-12-30T00:00:00Z" }, error: null });
    expect(await paid.result).toEqual({ ok: true, paidAt: "2026-12-30T00:00:00Z" });
    expect(paid.fake.rpcCalls).toEqual([
      {
        fn: "mark_member_paid",
        params: { p_room_id: ROOM_ID, p_member_id: MEMBER_ID, p_fingerprint: "fp" },
      },
    ]);
    expect(await mark({ data: { status: "stale" }, error: null }).result).toEqual({ ok: false, reason: "stale" });
    expect(await mark({ data: null, error: { code: "23514" } }).result).toEqual({ ok: false, reason: "invalid_input" });
  });

  it("createRoom 呼叫 RPC 並正確映射 23505 與 23514 錯誤", async () => {
    const hash = "a".repeat(64) as Sha256Hex;
    const baseInput = {
      code: "K7M2QX",
      name: "聚餐",
      type: "bill" as const,
      expectedTotal: 2,
      ownerKeyHash: hash,
      serviceFeePct: 10,
      paymentBankCode: "812",
      paymentAccount: "1234567890",
      members: [{ name: "A" }, { name: "B" }],
      payerIndex: 0,
      items: [{ name: "火鍋", price: 600, splitMode: "equal" as const, weights: [1, 1] }],
      questions: [],
    };

    const okFake = createFakeBillClient({
      rpc: () => ({ data: { id: ROOM_ID, code: "K7M2QX" }, error: null }),
    });
    const okRes = await createBillDb(okFake.client).createRoom(baseInput);
    expect(okRes).toEqual({ ok: true, id: ROOM_ID, code: "K7M2QX" });
    expect(okFake.rpcCalls[0]).toEqual({
      fn: "create_room",
      params: {
        p_code: "K7M2QX",
        p_name: "聚餐",
        p_type: "bill",
        p_expected_total: 2,
        p_owner_key_hash: hash,
        p_service_fee_pct: 10,
        p_payment_bank_code: "812",
        p_payment_account: "1234567890",
        p_members: [
          { name: "A", round_up: false },
          { name: "B", round_up: false },
        ],
        p_payer_index: 0,
        p_items: [{ name: "火鍋", price: 600, split_mode: "equal", weights: [1, 1], claimable: false, quantity: 1 }],
        p_questions: [],
      },
    });

    const conflictFake = createFakeBillClient({
      rpc: () => ({ data: null, error: { code: "23505", message: "duplicate key" } }),
    });
    expect(await createBillDb(conflictFake.client).createRoom(baseInput)).toEqual({
      ok: false,
      reason: "code_conflict",
    });

    const invalidFake = createFakeBillClient({
      rpc: () => ({ data: null, error: { code: "23514", message: "inactive template" } }),
    });
    expect(await createBillDb(invalidFake.client).createRoom(baseInput)).toEqual({
      ok: false,
      reason: "invalid_input",
    });

    const serverErrFake = createFakeBillClient({
      rpc: () => ({ data: null, error: { code: "08006", message: "connection" } }),
    });
    expect(await createBillDb(serverErrFake.client).createRoom(baseInput)).toEqual({
      ok: false,
      reason: "internal_error",
    });
  });

  it("claimItems 交給資料庫函式，並把結果轉成錯誤原因", async () => {
    const run = async (outcome: QueryOutcome) => {
      const fake = createFakeBillClient({ rpc: () => outcome });
      const res = await createBillDb(fake.client).claimItems(ROOM_ID, MEMBER_ID, [
        { itemId: ITEM_ID, count: 3 },
      ]);
      return { res, calls: fake.rpcCalls };
    };
    const ok = await run({ data: "ok", error: null });
    expect(ok.res).toEqual({ ok: true });
    expect(ok.calls).toEqual([
      {
        fn: "claim_items",
        params: { p_room_id: ROOM_ID, p_member_id: MEMBER_ID, p_item_ids: [ITEM_ID], p_counts: [3] },
      },
    ]);
    for (const reason of ["not_found", "room_closed", "claim_locked"]) {
      expect((await run({ data: reason, error: null })).res).toEqual({ ok: false, reason });
    }
    expect((await run({ data: null, error: { code: "23514" } })).res).toEqual({
      ok: false,
      reason: "invalid_input",
    });
  });

  it("takeRoomQuota 超過額度回 false，資料庫出錯時照常放行", async () => {
    const run = (outcome: QueryOutcome) => {
      const fake = createFakeBillClient({ rpc: () => outcome });
      return createBillDb(fake.client).takeRoomQuota("a".repeat(64), 30);
    };
    expect(await run({ data: true, error: null })).toBe(true);
    expect(await run({ data: false, error: null })).toBe(false);
    expect(await run({ data: null, error: { code: "PGRST202" } })).toBe(true);
  });
});
