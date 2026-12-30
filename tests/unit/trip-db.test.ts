import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTripDb } from "@/lib/db/trip";
import type { Sha256Hex } from "@/lib/vote/crypto";

const ITEM = {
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

  it("一次讀出名單、先付的人和份數", async () => {
    const { rpc, db } = rpcClient({
      data: {
        members: [{ id: "m-a", name: "A" }],
        items: [
          {
            id: "i-1",
            name: "票",
            price: 10,
            split_mode: "equal",
            payer_member_id: "m-a",
            editor_member_id: "m-a",
            revision: 2,
            weights: { "m-a": 1 },
          },
        ],
      },
    });
    expect(await db.getTripByRoom("r")).toEqual({
      ok: true,
      trip: {
        members: [{ id: "m-a", name: "A" }],
        items: [
          {
            id: "i-1",
            name: "票",
            price: 10,
            splitMode: "equal",
            payerMemberId: "m-a",
            editorMemberId: "m-a",
            revision: 2,
            weights: { "m-a": 1 },
          },
        ],
      },
    });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("get_trip", { p_room_id: "r" });
  });

  it("不是旅行房間時回 not_found", async () => {
    const { db } = rpcClient({ data: null });
    expect(await db.getTripByRoom("r")).toEqual({ ok: false, reason: "not_found" });
  });
});
