import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { mapDbFailureToHttp, mapDbResultString, mapPgErrorCode } from "@/lib/db/errors";
import { createVoteDb } from "@/lib/db/vote";
import { hashVoteToken, type Sha256Hex } from "@/lib/vote/crypto";

interface QueryOutcome {
  data: unknown;
  error: { code: string; message?: string } | null;
}

type BroadcastResult =
  | { success: true }
  | { success: false; status: number; error: string };

function createFakeClient(handlers: {
  from?: (table: string, selectCols: string) => {
    maybeSingle?: QueryOutcome;
    returns?: QueryOutcome;
  };
  rpc?: (fn: string, params: Record<string, unknown>) => QueryOutcome;
  httpSend?: (event: string, payload: unknown) => Promise<BroadcastResult>;
}) {
  const fromCalls: Array<{ table: string; selectCols: string }> = [];
  const rpcCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];
  const broadcastCalls: Array<{
    channel: string;
    event: string;
    payload: unknown;
  }> = [];
  const removeChannel = vi.fn(async () => "ok");

  const client = {
    from: vi.fn((table: string) => ({
      select: vi.fn((selectCols: string) => {
        fromCalls.push({ table, selectCols });
        const result = handlers.from?.(table, selectCols) ?? {};
        const chain = {
          eq: vi.fn(() => chain),
          order: vi.fn(() => chain),
          maybeSingle: vi.fn(async () => result.maybeSingle ?? { data: null, error: null }),
          returns: vi.fn(async () => result.returns ?? { data: [], error: null }),
        };
        return chain;
      }),
    })),
    rpc: vi.fn(async (fn: string, params: Record<string, unknown> = {}) => {
      rpcCalls.push({ fn, params });
      return handlers.rpc?.(fn, params) ?? { data: null, error: null };
    }),
    channel: vi.fn((name: string) => ({
      httpSend: vi.fn(async (event: string, payload: unknown) => {
        broadcastCalls.push({ channel: name, event, payload });
        return handlers.httpSend
          ? handlers.httpSend(event, payload)
          : { success: true as const };
      }),
    })),
    removeChannel,
  };

  return {
    client: client as unknown as SupabaseClient,
    fromCalls,
    rpcCalls,
    broadcastCalls,
    removeChannel,
  };
}

const ROOM_ID = "00000000-0000-0000-0000-000000000001";
const OTHER_ROOM_ID = "00000000-0000-0000-0000-000000000002";
const QUESTION_ID = "10000000-0000-0000-0000-000000000001";
const TOKEN_HASH = hashVoteToken("device-token-000000000001");
const OTHER_TOKEN_HASH = "b".repeat(64) as Sha256Hex;

describe("資料庫錯誤與回傳對照", () => {
  it("PostgreSQL 錯誤代碼轉為對應失敗原因與 HTTP 狀態", () => {
    expect(mapPgErrorCode("23514")).toBe("invalid_input");
    expect(mapPgErrorCode("42501")).toBe("forbidden");
    expect(mapPgErrorCode("99999")).toBe("internal_error");

    expect(mapDbFailureToHttp("not_found").status).toBe(404);
    expect(mapDbFailureToHttp("already_voted")).toEqual({
      status: 409,
      error: "already_voted",
    });
    expect(mapDbFailureToHttp("revealed").status).toBe(409);
    expect(mapDbFailureToHttp("room_closed").status).toBe(409);
    expect(mapDbFailureToHttp("full").status).toBe(409);
    expect(mapDbFailureToHttp("not_enough").status).toBe(409);
    expect(mapDbFailureToHttp("invalid_input").status).toBe(400);
    expect(mapDbFailureToHttp("forbidden").status).toBe(403);
    expect(mapDbFailureToHttp("internal_error").status).toBe(500);
  });

  it("資料庫回傳字串只接受規格定義的狀態", () => {
    expect(mapDbResultString("ok")).toBe("ok");
    expect(mapDbResultString("not_found")).toBe("not_found");
    expect(mapDbResultString("already_voted")).toBe("already_voted");
    expect(mapDbResultString("revealed")).toBe("revealed");
    expect(mapDbResultString("room_closed")).toBe("room_closed");
    expect(mapDbResultString("full")).toBe("full");
    expect(mapDbResultString("not_enough")).toBe("not_enough");
    expect(mapDbResultString("unexpected")).toBe("internal_error");
  });
});

describe("投票資料層", () => {
  it("查房間與題目時不讀取 expected_total 或 required_votes", async () => {
    const fake = createFakeClient({
      from: (table) => {
        if (table === "rooms") {
          return {
            maybeSingle: {
              data: {
                id: ROOM_ID,
                code: "K7M2QX",
                name: "聚餐",
                type: "signal",
                status: "open",
                owner_key_hash: "b".repeat(64),
              },
              error: null,
            },
          };
        }
        return {
          returns: {
            data: [
              {
                id: QUESTION_ID,
                room_id: ROOM_ID,
                text: "該散了嗎",
                status: "voting",
                outcome: null,
                closing_text: null,
                sort_order: 0,
              },
            ],
            error: null,
          },
        };
      },
    });

    const db = createVoteDb(fake.client);
    const roomRes = await db.getRoomByCode("K7M2QX");
    const qRes = await db.getQuestionsByRoom(ROOM_ID);

    expect(roomRes.ok).toBe(true);
    expect(qRes.ok).toBe(true);
    expect(fake.fromCalls[0].selectCols).not.toContain("expected_total");
    expect(fake.fromCalls[1].selectCols).not.toContain("required_votes");
    expect(fake.fromCalls.some((c) => c.table === "votes")).toBe(false);
  });

  it("題目不存在或不屬於該房間時，不呼叫 question_turnout 直接回 not_found", async () => {
    const fake = createFakeClient({
      from: () => ({
        maybeSingle: {
          data: { id: QUESTION_ID, room_id: OTHER_ROOM_ID },
          error: null,
        },
      }),
      rpc: () => ({ data: 0, error: null }),
    });

    const db = createVoteDb(fake.client);
    const res = await db.getQuestionTurnout(ROOM_ID, QUESTION_ID);

    expect(res).toEqual({ ok: false, reason: "not_found" });
    expect(fake.rpcCalls).toHaveLength(0);
  });

  it("檢查題目歸屬時遇到資料庫錯誤，回傳 internal_error 而非 not_found", async () => {
    const fake = createFakeClient({
      from: () => ({
        maybeSingle: {
          data: null,
          error: { code: "08006", message: "connection failure" },
        },
      }),
    });

    const db = createVoteDb(fake.client);
    const res = await db.castVote(ROOM_ID, QUESTION_ID, TOKEN_HASH, "yes");
    expect(res).toEqual({ ok: false, reason: "internal_error" });
  });

  it("題目屬於該房間且未投過時才呼叫 cast_vote，並可呼叫 reveal_question", async () => {
    const fake = createFakeClient({
      from: () => ({
        maybeSingle: {
          data: { id: QUESTION_ID, room_id: ROOM_ID },
          error: null,
        },
      }),
      rpc: (fn) => {
        if (fn === "my_vote") {
          return { data: null, error: null };
        }
        if (fn === "reveal_question") {
          return {
            data: { result: "ok", outcome: "passed", closing_text: "可以散了" },
            error: null,
          };
        }
        return { data: "ok", error: null };
      },
    });

    const db = createVoteDb(fake.client);
    expect(await db.castVote(ROOM_ID, QUESTION_ID, TOKEN_HASH, "yes")).toEqual({
      ok: true,
    });
    expect(await db.revealQuestion(ROOM_ID, QUESTION_ID)).toEqual({
      ok: true,
      outcome: "passed",
      closingText: "可以散了",
    });

    expect(fake.rpcCalls[0]).toEqual({
      fn: "my_vote",
      params: { p_question_id: QUESTION_ID, p_token_hash: TOKEN_HASH },
    });
    expect(fake.rpcCalls[1]).toEqual({
      fn: "cast_vote",
      params: {
        p_question_id: QUESTION_ID,
        p_token_hash: TOKEN_HASH,
        p_answer: "yes",
      },
    });
    expect(fake.rpcCalls[2]).toEqual({
      fn: "reveal_question",
      params: { p_question_id: QUESTION_ID },
    });
  });

  it("同一題已投過時，castVote 直接回 already_voted 且不呼叫 cast_vote", async () => {
    const fake = createFakeClient({
      from: () => ({
        maybeSingle: {
          data: { id: QUESTION_ID, room_id: ROOM_ID },
          error: null,
        },
      }),
      rpc: (fn) => {
        if (fn === "my_vote") {
          return { data: "yes", error: null };
        }
        return { data: "ok", error: null };
      },
    });

    const db = createVoteDb(fake.client);
    const res = await db.castVote(ROOM_ID, QUESTION_ID, TOKEN_HASH, "no");

    expect(res).toEqual({ ok: false, reason: "already_voted" });
    expect(fake.rpcCalls).toEqual([
      {
        fn: "my_vote",
        params: { p_question_id: QUESTION_ID, p_token_hash: TOKEN_HASH },
      },
    ]);
  });

  it("同時送出好幾票，資料庫回 already_voted 時照樣回 already_voted", async () => {
    const fake = createFakeClient({
      from: () => ({
        maybeSingle: {
          data: { id: QUESTION_ID, room_id: ROOM_ID },
          error: null,
        },
      }),
      rpc: (fn) => ({ data: fn === "my_vote" ? null : "already_voted", error: null }),
    });

    const res = await createVoteDb(fake.client).castVote(
      ROOM_ID,
      QUESTION_ID,
      TOKEN_HASH,
      "no",
    );

    expect(res).toEqual({ ok: false, reason: "already_voted" });
  });

  it("castVote 查 my_vote 失敗時回傳錯誤且不呼叫 cast_vote", async () => {
    const fake = createFakeClient({
      from: () => ({
        maybeSingle: {
          data: { id: QUESTION_ID, room_id: ROOM_ID },
          error: null,
        },
      }),
      rpc: (fn) => {
        if (fn === "my_vote") {
          return { data: null, error: { code: "08006", message: "db error" } };
        }
        return { data: "ok", error: null };
      },
    });

    const db = createVoteDb(fake.client);
    const res = await db.castVote(ROOM_ID, QUESTION_ID, TOKEN_HASH, "yes");

    expect(res).toEqual({ ok: false, reason: "internal_error" });
    expect(fake.rpcCalls).toHaveLength(1);
    expect(fake.rpcCalls[0].fn).toBe("my_vote");
  });

  it("cast_vote 遇到資料庫 23514 錯誤轉為 invalid_input", async () => {
    const fake = createFakeClient({
      from: () => ({
        maybeSingle: {
          data: { id: QUESTION_ID, room_id: ROOM_ID },
          error: null,
        },
      }),
      rpc: (fn) => {
        if (fn === "my_vote") {
          return { data: null, error: null };
        }
        return { data: null, error: { code: "23514", message: "bad input" } };
      },
    });

    const db = createVoteDb(fake.client);
    const res = await db.castVote(ROOM_ID, QUESTION_ID, TOKEN_HASH, "yes");
    expect(res).toEqual({ ok: false, reason: "invalid_input" });
  });

  it("my_vote 正確回傳 yes、no、null", async () => {
    const fake = createFakeClient({
      rpc: (_fn, params) => ({
        data: params.p_token_hash === TOKEN_HASH ? "no" : null,
        error: null,
      }),
    });

    const db = createVoteDb(fake.client);
    expect(await db.getMyVote(QUESTION_ID, TOKEN_HASH)).toEqual({
      ok: true,
      answer: "no",
    });
    expect(await db.getMyVote(QUESTION_ID, OTHER_TOKEN_HASH)).toEqual({
      ok: true,
      answer: null,
    });
  });

  it("揭曉回傳 not_enough 或 room_closed 時保留原因", async () => {
    const fake = createFakeClient({
      from: () => ({
        maybeSingle: {
          data: { id: QUESTION_ID, room_id: ROOM_ID },
          error: null,
        },
      }),
      rpc: () => ({ data: { result: "not_enough" }, error: null }),
    });

    const db = createVoteDb(fake.client);
    expect(await db.revealQuestion(ROOM_ID, QUESTION_ID)).toEqual({
      ok: false,
      reason: "not_enough",
    });
  });

  it("揭曉廣播只送事件名稱與空 payload，結束後移除 channel，失敗不拋錯", async () => {
    const fake = createFakeClient({});
    const db = createVoteDb(fake.client);
    await db.broadcastRoomRevealed("K7M2QX");

    expect(fake.broadcastCalls).toEqual([
      { channel: "room:K7M2QX", event: "revealed", payload: {} },
    ]);
    expect(fake.removeChannel).toHaveBeenCalledTimes(1);

    const failingFake = createFakeClient({
      httpSend: async () => ({
        success: false,
        status: 503,
        error: "unavailable",
      }),
    });
    const failingDb = createVoteDb(failingFake.client);
    await expect(failingDb.broadcastRoomRevealed("K7M2QX")).resolves.toBeUndefined();
    expect(failingFake.removeChannel).toHaveBeenCalledTimes(1);
  });
});
