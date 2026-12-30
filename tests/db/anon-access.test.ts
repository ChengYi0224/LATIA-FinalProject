import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

// 用手機會拿到的公開金鑰，從外面打 Supabase。沒有設定環境變數就略過。
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

const anon = url && key ? createClient(url, key) : null;

const PROTECTED_TABLES = [
  "rooms",
  "members",
  "items",
  "item_shares",
  "trip_payments",
  "questions",
  "votes",
  "closing_phrases",
  "admin_users",
  "room_quotas",
  "trip_ai_links",
];

const FAKE_ID = "00000000-0000-0000-0000-000000000000";
const FAKE_HASH = "a".repeat(64);

describe.skipIf(!anon)("手機（公開金鑰）碰不到資料", () => {
  it.each(PROTECTED_TABLES)("不能讀 %s", async (table) => {
    const { data, error } = await anon!.from(table).select("*").limit(1);
    expect(error?.code).toBe("42501");
    expect(data).toBeNull();
  });

  it.each(PROTECTED_TABLES)("不能寫 %s", async (table) => {
    const { error } = await anon!.from(table).insert({});
    expect(error?.code).toBe("42501");
  });

  it("不能呼叫投票、揭曉與建房額度函式", async () => {
    const calls = [
      anon!.rpc("cast_vote", {
        p_question_id: FAKE_ID,
        p_token_hash: FAKE_HASH,
        p_answer: "yes",
      }),
      anon!.rpc("withdraw_vote", {
        p_question_id: FAKE_ID,
        p_token_hash: FAKE_HASH,
      }),
      anon!.rpc("my_vote", { p_question_id: FAKE_ID, p_token_hash: FAKE_HASH }),
      anon!.rpc("question_turnout", { p_question_id: FAKE_ID }),
      anon!.rpc("reveal_question", { p_question_id: FAKE_ID }),
      anon!.rpc("take_room_quota", { p_client_hash: FAKE_HASH, p_rows: 1 }),
      anon!.rpc("set_trip_ai_link", {
        p_room_id: FAKE_ID,
        p_member_id: FAKE_ID,
        p_token_hash: FAKE_HASH,
      }),
      anon!.rpc("revoke_trip_ai_link", {
        p_room_id: FAKE_ID,
        p_member_id: FAKE_ID,
      }),
      anon!.rpc("resolve_trip_ai_link", {
        p_token_hash: FAKE_HASH,
      }),
      anon!.rpc("get_trip_ai_link_status", {
        p_room_id: FAKE_ID,
        p_member_id: FAKE_ID,
      }),
      anon!.rpc("list_trip_ai_links", {
        p_room_id: FAKE_ID,
      }),
      anon!.rpc("claim_items", {
        p_room_id: FAKE_ID,
        p_member_id: FAKE_ID,
        p_item_ids: [],
        p_counts: [],
      }),
      anon!.rpc("room_fingerprint", { p_room_id: FAKE_ID }),
      anon!.rpc("room_edit_version", { p_room_id: FAKE_ID }),
      anon!.rpc("save_trip_payment", {
        p_room_id: FAKE_ID,
        p_payment_id: null,
        p_revision: null,
        p_is_owner: false,
        p_actor_member_id: FAKE_ID,
        p_from_member_id: FAKE_ID,
        p_to_member_id: FAKE_ID,
        p_amount: 1,
      }),
      anon!.rpc("delete_trip_payment", {
        p_room_id: FAKE_ID,
        p_payment_id: FAKE_ID,
        p_revision: 1,
        p_is_owner: false,
        p_actor_member_id: FAKE_ID,
      }),
      anon!.rpc("set_trip_member_account", {
        p_room_id: FAKE_ID,
        p_member_id: FAKE_ID,
        p_is_owner: false,
        p_actor_member_id: FAKE_ID,
        p_bank_code: null,
        p_account: null,
        p_previous_bank_code: null,
        p_previous_account: null,
      }),
      anon!.rpc("update_room", {
        p_room_id: FAKE_ID,
        p_fingerprint: "",
        p_name: "x",
        p_expected_total: 2,
        p_service_fee_pct: 0,
        p_payment_bank_code: null,
        p_payment_account: null,
        p_members: [],
        p_payer_index: 0,
        p_items: [],
        p_questions: [],
        p_unpaid_ids: [],
      }),
    ];
    for (const { error } of await Promise.all(calls)) {
      expect(error?.code).toBe("42501");
    }
  });

  it("不能呼叫後台函式", async () => {
    const calls = [
      anon!.rpc("admin_list_rooms"),
      anon!.rpc("admin_stats"),
      anon!.rpc("admin_close_room", { p_room_id: FAKE_ID }),
      anon!.rpc("admin_delete_room", { p_room_id: FAKE_ID }),
    ];
    for (const { error } of await Promise.all(calls)) {
      expect(error?.code).toBe("42501");
    }
  });

  it("題目模板只讀得到啟用中的", async () => {
    const { data, error } = await anon!
      .from("question_templates")
      .select("key, text, is_active");
    expect(error).toBeNull();
    expect(data!.length).toBeGreaterThan(0);
    expect(data!.every((row) => row.is_active)).toBe(true);
  });

  // 新增故意少一個必填欄位、修改故意指向不存在的資料。
  // 權限正常時會回 42501。就算權限壞了，也寫不進任何正式資料。
  it("題目模板不能新增或修改", async () => {
    const insert = await anon!
      .from("question_templates")
      .insert({ key: "hack" });
    expect(insert.error?.code).toBe("42501");
    const update = await anon!
      .from("question_templates")
      .update({ text: "偷改" })
      .eq("key", "__no_such_key__");
    expect(update.error?.code).toBe("42501");
  });
});
