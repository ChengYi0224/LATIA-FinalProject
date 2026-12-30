import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTripDb } from "@/lib/db/trip";
import type { Sha256Hex } from "@/lib/vote/crypto";

const ITEM = {
  currency: "TWD" as const,
  originalAmount: null,
  exchangeRate: null,
  name: "火車票",
  price: 1500,
  payerId: "m-b",
  editorId: "m-a",
  splitMode: "equal" as const,
  weights: { "m-a": 1, "m-b": 0 },
};

function rpcClient(result: { data?: unknown; error?: { code: string } }) {
  const rpc = vi.fn(async () => ({ data: result.data ?? null, error: result.error ?? null }));
  return { rpc, db: createTripDb({ rpc } as unknown as SupabaseClient) };
}

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => void vi.restoreAllMocks());

describe("旅行房間資料層", () => {
  it("建房只送名稱、名單和金鑰雜湊", async () => {
    const { rpc, db } = rpcClient({ data: { id: "r", code: "K7M2QX" } });
    const res = await db.createTripRoom({
      code: "K7M2QX",
      name: "花蓮",
      ownerKeyHash: "h" as Sha256Hex,
      memberNames: ["A", "B"],
    });
    expect(res).toEqual({ ok: true, id: "r", code: "K7M2QX" });
    expect(rpc).toHaveBeenCalledWith("create_trip_room", {
      p_code: "K7M2QX",
      p_name: "花蓮",
      p_owner_key_hash: "h",
      p_member_names: ["A", "B"],
    });
  });

  it("代碼撞到時回 code_conflict", async () => {
    const { db } = rpcClient({ error: { code: "23505" } });
    const input = { code: "X", name: "x", ownerKeyHash: "h" as Sha256Hex, memberNames: [] };
    expect(await db.createTripRoom(input)).toEqual({ ok: false, reason: "code_conflict" });
  });

  it("新增、修改、刪除花費", async () => {
    const { rpc, db } = rpcClient({ data: { status: "ok", id: "i-1" } });
    expect(await db.saveTripItem("r", null, ITEM)).toEqual({ ok: true, id: "i-1" });
    expect(rpc).toHaveBeenLastCalledWith("save_trip_item", {
      p_room_id: "r",
      p_item_id: null,
      p_revision: null,
      p_editor_member_id: "m-a",
      p_name: "火車票",
      p_price: 1500,
      p_payer_member_id: "m-b",
      p_split_mode: "equal",
      p_weights: { "m-a": 1, "m-b": 0 },
    });
    await db.saveTripItem("r", { id: "i-1", revision: 2 }, ITEM);
    expect(rpc).toHaveBeenLastCalledWith(
      "save_trip_item",
      expect.objectContaining({ p_item_id: "i-1", p_revision: 2 }),
    );
    const jpy = { ...ITEM, currency: "JPY" as const, originalAmount: 1500, exchangeRate: 0.215 };
    await db.saveTripItem("r", null, jpy);
    expect(rpc).toHaveBeenLastCalledWith(
      "save_trip_item",
      expect.objectContaining({
        p_currency: "JPY",
        p_original_amount: 1500,
        p_exchange_rate: 0.215,
      }),
    );
    await db.deleteTripItem("r", { id: "i-1", revision: 2 });
    expect(rpc).toHaveBeenLastCalledWith("delete_trip_item", {
      p_room_id: "r",
      p_item_id: "i-1",
      p_revision: 2,
    });
  });

  it.each(["not_found", "room_closed", "item_not_found", "too_many_items", "stale"])(
    "資料庫回 %s 時照原因回傳",
    async (status) => {
      const { db } = rpcClient({ data: { status } });
      expect(await db.saveTripItem("r", null, ITEM)).toEqual({ ok: false, reason: status });
    },
  );

  it("看不懂的回傳當成失敗", async () => {
    for (const data of [null, {}, { status: "ok" }, { status: "huh" }]) {
      const { db } = rpcClient({ data });
      expect(await db.saveTripItem("r", null, ITEM)).toEqual({
        ok: false,
        reason: "internal_error",
      });
    }
  });

  it("一次讀出名單（含收款帳號和停用）、先付的人、份數、付款紀錄和結算方式", async () => {
    const { rpc, db } = rpcClient({
      data: {
        settlement_method: "direct",
        members: [
          {
            id: "m-a",
            name: "A",
            payment_bank_code: "812",
            payment_account: "1234567890",
          },
          {
            id: "m-b",
            name: "B",
            is_active: false,
            payment_bank_code: null,
            payment_account: null,
          },
          // 資料庫還是舊的函式時，沒有收款帳號和停用這三欄
          { id: "m-c", name: "C" },
        ],
        items: [
          {
            id: "i-1",
            name: "票",
            price: 10,
            currency: "JPY",
            original_amount: 46.5,
            exchange_rate: 0.215,
            split_mode: "equal",
            payer_member_id: "m-a",
            editor_member_id: "m-a",
            revision: 2,
            weights: { "m-a": 1, "m-b": 1 },
          },
        ],
        payments: [
          {
            id: "p-1",
            from_member_id: "m-b",
            to_member_id: "m-a",
            amount: 5,
            editor_member_id: "m-b",
            revision: 1,
          },
        ],
      },
    });
    expect(await db.getTripByRoom("r")).toEqual({
      ok: true,
      trip: {
        settlementMethod: "direct",
        members: [
          { id: "m-a", name: "A", isActive: true, payment: { bankCode: "812", account: "1234567890" } },
          { id: "m-b", name: "B", isActive: false, payment: null },
          { id: "m-c", name: "C", isActive: true, payment: null },
        ],
        items: [
          {
            id: "i-1",
            name: "票",
            price: 10,
            currency: "JPY",
            originalAmount: 46.5,
            exchangeRate: 0.215,
            splitMode: "equal",
            payerMemberId: "m-a",
            editorMemberId: "m-a",
            revision: 2,
            weights: { "m-a": 1, "m-b": 1 },
          },
        ],
        payments: [
          {
            id: "p-1",
            fromMemberId: "m-b",
            toMemberId: "m-a",
            amount: 5,
            editorMemberId: "m-b",
            revision: 1,
          },
        ],
      },
    });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("get_trip", { p_room_id: "r" });
  });

  it("新增、修改、刪除付款紀錄與設定收款帳號", async () => {
    const { rpc, db } = rpcClient({ data: { status: "ok", id: "p-1" } });
    expect(
      await db.saveTripPayment(
        "r",
        null,
        { isOwner: false, memberId: "m-b" },
        { fromMemberId: "m-b", toMemberId: "m-a", amount: 500 },
      ),
    ).toEqual({ ok: true, id: "p-1" });
    expect(rpc).toHaveBeenLastCalledWith("save_trip_payment", {
      p_room_id: "r",
      p_payment_id: null,
      p_revision: null,
      p_is_owner: false,
      p_actor_member_id: "m-b",
      p_from_member_id: "m-b",
      p_to_member_id: "m-a",
      p_amount: 500,
    });

    await db.saveTripPayment(
      "r",
      { id: "p-1", revision: 2 },
      { isOwner: true, memberId: null },
      { fromMemberId: "m-b", toMemberId: "m-a", amount: 600 },
    );
    expect(rpc).toHaveBeenLastCalledWith("save_trip_payment", {
      p_room_id: "r",
      p_payment_id: "p-1",
      p_revision: 2,
      p_is_owner: true,
      p_actor_member_id: null,
      p_from_member_id: "m-b",
      p_to_member_id: "m-a",
      p_amount: 600,
    });

    await db.deleteTripPayment(
      "r",
      { id: "p-1", revision: 3 },
      { isOwner: false, memberId: "m-a" },
    );
    expect(rpc).toHaveBeenLastCalledWith("delete_trip_payment", {
      p_room_id: "r",
      p_payment_id: "p-1",
      p_revision: 3,
      p_is_owner: false,
      p_actor_member_id: "m-a",
    });

    await db.setTripMemberAccount(
      "r",
      "m-a",
      { isOwner: true, memberId: null },
      { bankCode: "812", account: "1234567890" },
      null,
    );
    expect(rpc).toHaveBeenLastCalledWith("set_trip_member_account", {
      p_room_id: "r",
      p_member_id: "m-a",
      p_is_owner: true,
      p_actor_member_id: null,
      p_bank_code: "812",
      p_account: "1234567890",
      p_previous_bank_code: null,
      p_previous_account: null,
    });

    await db.setTripMemberAccount(
      "r",
      "m-a",
      { isOwner: false, memberId: "m-a" },
      null,
      { bankCode: "812", account: "1234567890" },
    );
    expect(rpc).toHaveBeenLastCalledWith("set_trip_member_account", {
      p_room_id: "r",
      p_member_id: "m-a",
      p_is_owner: false,
      p_actor_member_id: "m-a",
      p_bank_code: null,
      p_account: null,
      p_previous_bank_code: "812",
      p_previous_account: "1234567890",
    });
  });

  it.each(["forbidden", "payment_not_found", "too_many_payments"])(
    "付款函式回 %s 時照原因回傳",
    async (status) => {
      const { db } = rpcClient({ data: { status } });
      expect(
        await db.saveTripPayment(
          "r",
          null,
          { isOwner: false, memberId: "m-b" },
          { fromMemberId: "m-b", toMemberId: "m-a", amount: 500 },
        ),
      ).toEqual({ ok: false, reason: status });
    },
  );

  it("新增與修改旅行成員", async () => {
    const added = rpcClient({ data: { status: "ok", id: "m-c" } });
    expect(await added.db.createTripMember("r", "丙")).toEqual({ ok: true, id: "m-c" });
    expect(added.rpc).toHaveBeenCalledWith("add_trip_member", {
      p_room_id: "r",
      p_name: "丙",
    });

    const renamed = rpcClient({
      data: { status: "ok", id: "m-c", name: "丙改", is_active: true },
    });
    expect(await renamed.db.updateTripMember("r", "m-c", { name: "丙改" })).toEqual({
      ok: true,
      member: { id: "m-c", name: "丙改", isActive: true },
    });
    expect(renamed.rpc).toHaveBeenCalledWith("update_trip_member", {
      p_room_id: "r",
      p_member_id: "m-c",
      p_name: "丙改",
      p_is_active: null,
    });

    const disabled = rpcClient({
      data: { status: "ok", id: "m-c", name: "丙改", is_active: false },
    });
    expect(await disabled.db.updateTripMember("r", "m-c", { isActive: false })).toEqual({
      ok: true,
      member: { id: "m-c", name: "丙改", isActive: false },
    });
    expect(disabled.rpc).toHaveBeenCalledWith("update_trip_member", {
      p_room_id: "r",
      p_member_id: "m-c",
      p_name: null,
      p_is_active: false,
    });
  });

  it.each(["room_closed", "duplicate_name", "too_many_members", "member_not_found"])(
    "改名單資料庫回 %s 時照原因回傳",
    async (status) => {
      const { db } = rpcClient({ data: { status } });
      expect(await db.createTripMember("r", "甲")).toEqual({ ok: false, reason: status });
      expect(await db.updateTripMember("r", "m-a", { isActive: false })).toEqual({
        ok: false,
        reason: status,
      });
    },
  );

  it("改名單遇到資料庫錯誤或看不懂的回傳", async () => {
    const check = rpcClient({ error: { code: "23514" } });
    expect(await check.db.createTripMember("r", " ")).toEqual({
      ok: false,
      reason: "invalid_input",
    });
    const denied = rpcClient({ error: { code: "42501" } });
    expect(await denied.db.updateTripMember("r", "m-a", { isActive: true })).toEqual({
      ok: false,
      reason: "forbidden",
    });
    for (const data of [null, {}, { status: "ok" }, { status: "ok", id: "m-a", name: "甲" }]) {
      const bad = rpcClient({ data });
      expect(await bad.db.updateTripMember("r", "m-a", { name: "甲", isActive: true })).toEqual({
        ok: false,
        reason: "internal_error",
      });
    }
    for (const data of [null, {}, { status: "ok" }, { status: "huh" }]) {
      const bad = rpcClient({ data });
      expect(await bad.db.createTripMember("r", "甲")).toEqual({
        ok: false,
        reason: "internal_error",
      });
    }
  });

  it("資料庫還是舊的函式時，沒有結算方式，當成互相抵銷", async () => {
    const { db } = rpcClient({ data: { members: [], items: [] } });
    expect(await db.getTripByRoom("r")).toMatchObject({ trip: { settlementMethod: "net" } });
  });

  it("切換結算方式並處理錯誤狀態", async () => {
    const { rpc, db } = rpcClient({
      data: { status: "ok", settlement_method: "direct" },
    });
    expect(await db.setTripSettlementMethod("r", "direct", true)).toEqual({
      ok: true,
      settlementMethod: "direct",
    });
    expect(rpc).toHaveBeenCalledWith("set_trip_settlement_method", {
      p_room_id: "r",
      p_method: "direct",
      p_confirmed: true,
    });

    for (const status of ["not_found", "room_closed", "payments_exist"] as const) {
      const { db: errDb } = rpcClient({ data: { status } });
      expect(await errDb.setTripSettlementMethod("r", "net", false)).toEqual({
        ok: false,
        reason: status,
      });
    }
    for (const data of [null, {}, { status: "ok" }, { status: "ok", settlement_method: "bad" }]) {
      const { db: badDb } = rpcClient({ data });
      expect(await badDb.setTripSettlementMethod("r", "net", false)).toEqual({
        ok: false,
        reason: "internal_error",
      });
    }
  });

  it("不是旅行房間時回 not_found", async () => {
    const { db } = rpcClient({ data: null });
    expect(await db.getTripByRoom("r")).toEqual({ ok: false, reason: "not_found" });
  });

  it("產生、停用、查詢與解析 AI 專用連結", async () => {
    const hash = "a".repeat(64) as Sha256Hex;
    const setClient = rpcClient({ data: "ok" });
    expect(await setClient.db.setTripAiLink("r", "m-a", hash)).toEqual({ ok: true });
    expect(setClient.rpc).toHaveBeenCalledWith("set_trip_ai_link", {
      p_room_id: "r",
      p_member_id: "m-a",
      p_token_hash: hash,
    });

    const closedClient = rpcClient({ data: "room_closed" });
    expect(await closedClient.db.setTripAiLink("r", "m-a", hash)).toEqual({
      ok: false,
      reason: "room_closed",
    });

    const revokeClient = rpcClient({ data: "ok" });
    expect(await revokeClient.db.revokeTripAiLink("r", "m-a")).toEqual({ ok: true });
    expect(revokeClient.rpc).toHaveBeenCalledWith("revoke_trip_ai_link", {
      p_room_id: "r",
      p_member_id: "m-a",
    });

    const resolved = rpcClient({
      data: {
        room_id: "r",
        room_name: "花蓮",
        room_status: "open",
        member_id: "m-a",
      },
    });
    expect(await resolved.db.resolveTripAiLink(hash)).toEqual({
      ok: true,
      link: {
        roomId: "r",
        roomName: "花蓮",
        roomStatus: "open",
        memberId: "m-a",
      },
    });
    expect(resolved.rpc).toHaveBeenCalledWith("resolve_trip_ai_link", {
      p_token_hash: hash,
    });

    const missing = rpcClient({ data: null });
    expect(await missing.db.resolveTripAiLink(hash)).toEqual({ ok: true, link: null });

    const broken = rpcClient({ data: { member_id: 123 } });
    expect(await broken.db.resolveTripAiLink(hash)).toEqual({
      ok: false,
      reason: "internal_error",
    });

    const status = rpcClient({ data: true });
    expect(await status.db.getTripAiLinkStatus("r", "m-a")).toEqual({ ok: true, active: true });
    expect(status.rpc).toHaveBeenCalledWith("get_trip_ai_link_status", {
      p_room_id: "r",
      p_member_id: "m-a",
    });

    const list = rpcClient({ data: [{ id: "m-a", name: "阿義", ai_link_active: true }] });
    expect(await list.db.listTripAiLinks("r")).toEqual({
      ok: true,
      members: [{ id: "m-a", name: "阿義", aiLinkActive: true }],
    });
    expect(list.rpc).toHaveBeenCalledWith("list_trip_ai_links", { p_room_id: "r" });
  });
});
