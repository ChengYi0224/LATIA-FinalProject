import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  DbErrorResult,
  MyVoteResult,
  QuestionOutcome,
  QuestionRecord,
  QuestionsQueryResult,
  QuestionTurnoutResult,
  RevealQuestionResult,
  RoomQueryResult,
  RoomRecord,
  VoteMutationResult,
} from "@/lib/db/types";
import type { VoteAnswer } from "@/lib/validation/vote";
import { hashOwnerKey, type Sha256Hex } from "@/lib/vote/crypto";

interface FakeQuestionState extends QuestionRecord {
  expectedTotal: number;
  requiredVotes: number;
  votes: Map<string, VoteAnswer>;
}

const ROOM_OPEN_ID = "00000000-0000-0000-0000-000000000001";
const ROOM_CLOSED_ID = "00000000-0000-0000-0000-000000000002";
const ROOM_OTHER_ID = "00000000-0000-0000-0000-000000000003";

const Q_OPEN_ID = "10000000-0000-0000-0000-000000000001";
const Q_FULL_ID = "10000000-0000-0000-0000-000000000002";
const Q_CLOSED_ID = "10000000-0000-0000-0000-000000000003";
const Q_OTHER_ROOM_ID = "10000000-0000-0000-0000-000000000004";
const Q_MISSING_ID = "10000000-0000-0000-0000-000000009999";

const OWNER_KEY = "owner-secret-key-for-open-room";
const OTHER_OWNER_KEY = "owner-secret-key-for-other-room";

const TOKEN_1 = "device-token-000000000001";
const TOKEN_2 = "device-token-000000000002";
const TOKEN_3 = "device-token-000000000003";
const TOKEN_4 = "device-token-000000000004";

const sha256 = (value: string) =>
  createHash("sha256").update(value, "utf8").digest("hex");

const state = vi.hoisted(() => ({
  rooms: new Map<string, RoomRecord>(),
  questions: new Map<string, FakeQuestionState>(),
  receivedTokenHashes: [] as string[],
  broadcastedRoomCodes: [] as string[],
}));

vi.mock("@/lib/db/vote", () => ({
  getRoomByCode: vi.fn(
    async (code: string): Promise<RoomQueryResult | DbErrorResult> => {
      const room = Array.from(state.rooms.values()).find((r) => r.code === code);
      return { ok: true, room: room ?? null };
    },
  ),
  getQuestionsByRoom: vi.fn(
    async (roomId: string): Promise<QuestionsQueryResult | DbErrorResult> => {
      const questions = Array.from(state.questions.values())
        .filter((q) => q.roomId === roomId)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map(
          ({
            id,
            roomId: qRoomId,
            text,
            status,
            outcome,
            closingText,
            sortOrder,
          }) => ({
            id,
            roomId: qRoomId,
            text,
            status,
            outcome,
            closingText,
            sortOrder,
          }),
        );
      return { ok: true, questions };
    },
  ),
  getMyVote: vi.fn(
    async (questionId: string, tokenHash: Sha256Hex): Promise<MyVoteResult> => {
      state.receivedTokenHashes.push(tokenHash);
      const q = state.questions.get(questionId);
      return { ok: true, answer: q?.votes.get(tokenHash) ?? null };
    },
  ),
  getQuestionTurnout: vi.fn(
    async (roomId: string, questionId: string): Promise<QuestionTurnoutResult> => {
      const q = state.questions.get(questionId);
      if (!q || q.roomId !== roomId) {
        return { ok: false, reason: "not_found" };
      }
      return { ok: true, turnout: q.votes.size };
    },
  ),
  castVote: vi.fn(
    async (
      roomId: string,
      questionId: string,
      tokenHash: Sha256Hex,
      answer: VoteAnswer,
    ): Promise<VoteMutationResult> => {
      state.receivedTokenHashes.push(tokenHash);
      if (!/^[0-9a-f]{64}$/.test(tokenHash)) {
        return { ok: false, reason: "invalid_input" };
      }
      const q = state.questions.get(questionId);
      if (!q || q.roomId !== roomId) {
        return { ok: false, reason: "not_found" };
      }
      const room = Array.from(state.rooms.values()).find((r) => r.id === roomId);
      if (room?.status === "closed") {
        return { ok: false, reason: "room_closed" };
      }
      if (q.status === "revealed") {
        return { ok: false, reason: "revealed" };
      }
      if (!q.votes.has(tokenHash) && q.votes.size >= q.expectedTotal) {
        return { ok: false, reason: "full" };
      }
      q.votes.set(tokenHash, answer);
      return { ok: true };
    },
  ),
  withdrawVote: vi.fn(
    async (
      roomId: string,
      questionId: string,
      tokenHash: Sha256Hex,
    ): Promise<VoteMutationResult> => {
      state.receivedTokenHashes.push(tokenHash);
      if (!/^[0-9a-f]{64}$/.test(tokenHash)) {
        return { ok: false, reason: "invalid_input" };
      }
      const q = state.questions.get(questionId);
      if (!q || q.roomId !== roomId) {
        return { ok: false, reason: "not_found" };
      }
      const room = Array.from(state.rooms.values()).find((r) => r.id === roomId);
      if (room?.status === "closed") {
        return { ok: false, reason: "room_closed" };
      }
      if (q.status === "revealed") {
        return { ok: false, reason: "revealed" };
      }
      q.votes.delete(tokenHash);
      return { ok: true };
    },
  ),
  revealQuestion: vi.fn(
    async (roomId: string, questionId: string): Promise<RevealQuestionResult> => {
      const q = state.questions.get(questionId);
      if (!q || q.roomId !== roomId) {
        return { ok: false, reason: "not_found" };
      }
      if (q.status === "revealed") {
        return {
          ok: true,
          outcome: q.outcome as QuestionOutcome,
          closingText: q.closingText,
        };
      }
      const room = Array.from(state.rooms.values()).find((r) => r.id === roomId);
      if (room?.status === "closed") {
        return { ok: false, reason: "room_closed" };
      }
      if (q.votes.size < 3) {
        return { ok: false, reason: "not_enough" };
      }
      const yesCount = Array.from(q.votes.values()).filter((v) => v === "yes").length;
      const outcome: QuestionOutcome =
        yesCount >= q.requiredVotes ? "passed" : "failed";
      const closingText =
        outcome === "passed" ? "可以散了" : "再坐一下";
      q.status = "revealed";
      q.outcome = outcome;
      q.closingText = closingText;
      return { ok: true, outcome, closingText };
    },
  ),
  broadcastRoomRevealed: vi.fn(async (roomCode: string): Promise<void> => {
    state.broadcastedRoomCodes.push(roomCode);
  }),
}));

import { GET as getManage } from "@/app/api/rooms/[code]/manage/route";
import { POST as postReveal } from "@/app/api/rooms/[code]/manage/questions/[id]/reveal/route";
import { DELETE as deleteVote, PUT as putVote } from "@/app/api/rooms/[code]/questions/[id]/vote/route";
import { GET as getRoom } from "@/app/api/rooms/[code]/route";

beforeEach(() => {
  state.rooms.clear();
  state.questions.clear();
  state.receivedTokenHashes.length = 0;
  state.broadcastedRoomCodes.length = 0;

  state.rooms.set(ROOM_OPEN_ID, {
    id: ROOM_OPEN_ID,
    code: "K7M2QX",
    name: "匿名投票房",
    type: "signal",
    status: "open",
    ownerKeyHash: hashOwnerKey(OWNER_KEY),
  });
  state.rooms.set(ROOM_CLOSED_ID, {
    id: ROOM_CLOSED_ID,
    code: "WXYZBB",
    name: "已關閉房",
    type: "signal",
    status: "closed",
    ownerKeyHash: hashOwnerKey(OWNER_KEY),
  });
  state.rooms.set(ROOM_OTHER_ID, {
    id: ROOM_OTHER_ID,
    code: "ABCDEF",
    name: "別人的房間",
    type: "signal",
    status: "open",
    ownerKeyHash: hashOwnerKey(OTHER_OWNER_KEY),
  });

  state.questions.set(Q_OPEN_ID, {
    id: Q_OPEN_ID,
    roomId: ROOM_OPEN_ID,
    text: "該散了嗎",
    status: "voting",
    outcome: null,
    closingText: null,
    sortOrder: 0,
    expectedTotal: 5,
    requiredVotes: 2,
    votes: new Map(),
  });
  state.questions.set(Q_FULL_ID, {
    id: Q_FULL_ID,
    roomId: ROOM_OPEN_ID,
    text: "要續攤嗎",
    status: "voting",
    outcome: null,
    closingText: null,
    sortOrder: 1,
    expectedTotal: 3,
    requiredVotes: 2,
    votes: new Map([
      [sha256(TOKEN_1), "yes"],
      [sha256(TOKEN_2), "no"],
      [sha256(TOKEN_3), "no"],
    ]),
  });
  state.questions.set(Q_CLOSED_ID, {
    id: Q_CLOSED_ID,
    roomId: ROOM_CLOSED_ID,
    text: "關閉房題目",
    status: "voting",
    outcome: null,
    closingText: null,
    sortOrder: 0,
    expectedTotal: 5,
    requiredVotes: 2,
    votes: new Map([
      [sha256(TOKEN_1), "yes"],
      [sha256(TOKEN_2), "yes"],
      [sha256(TOKEN_3), "yes"],
    ]),
  });
  state.questions.set(Q_OTHER_ROOM_ID, {
    id: Q_OTHER_ROOM_ID,
    roomId: ROOM_OTHER_ID,
    text: "別房題目",
    status: "voting",
    outcome: null,
    closingText: null,
    sortOrder: 0,
    expectedTotal: 5,
    requiredVotes: 2,
    votes: new Map(),
  });
});

function makeVoteRequest(
  method: "PUT" | "DELETE",
  headers: Record<string, string>,
  body?: unknown,
) {
  return new Request("http://localhost/api/rooms/K7M2QX/questions/id/vote", {
    method,
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("PUT /api/rooms/[code]/questions/[id]/vote", () => {
  it("成功投票、房間代碼轉大寫去空白、傳入資料庫前做 SHA-256", async () => {
    const res = await putVote(
      makeVoteRequest("PUT", { "x-vote-token": TOKEN_1 }, { answer: "yes" }),
      { params: Promise.resolve({ code: " k7m 2qx ", id: Q_OPEN_ID }) },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ status: "ok", myAnswer: "yes" });
    expect(state.receivedTokenHashes).toEqual([sha256(TOKEN_1)]);
    expect(state.receivedTokenHashes).not.toContain(TOKEN_1);
  });

  it("重複投票與改答案具備等冪性，只算一票", async () => {
    for (let i = 0; i < 5; i += 1) {
      const res = await putVote(
        makeVoteRequest("PUT", { "x-vote-token": TOKEN_1 }, { answer: "yes" }),
        { params: Promise.resolve({ code: "K7M2QX", id: Q_OPEN_ID }) },
      );
      expect(res.status).toBe(200);
    }
    expect(state.questions.get(Q_OPEN_ID)!.votes.size).toBe(1);

    const changeRes = await putVote(
      makeVoteRequest("PUT", { "x-vote-token": TOKEN_1 }, { answer: "no" }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_OPEN_ID }) },
    );
    expect(changeRes.status).toBe(200);
    expect(state.questions.get(Q_OPEN_ID)!.votes.get(sha256(TOKEN_1))).toBe("no");
    expect(state.questions.get(Q_OPEN_ID)!.votes.size).toBe(1);
  });

  it("題目不存在或屬於其他房間回 404", async () => {
    const missingRes = await putVote(
      makeVoteRequest("PUT", { "x-vote-token": TOKEN_1 }, { answer: "yes" }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_MISSING_ID }) },
    );
    expect(missingRes.status).toBe(404);

    const wrongRoomRes = await putVote(
      makeVoteRequest("PUT", { "x-vote-token": TOKEN_1 }, { answer: "yes" }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_OTHER_ROOM_ID }) },
    );
    expect(wrongRoomRes.status).toBe(404);

    const badUuidRes = await putVote(
      makeVoteRequest("PUT", { "x-vote-token": TOKEN_1 }, { answer: "yes" }),
      { params: Promise.resolve({ code: "K7M2QX", id: "not-a-uuid" }) },
    );
    expect(badUuidRes.status).toBe(404);
  });

  it("人數已滿、已關閉、已揭曉回 409", async () => {
    const fullRes = await putVote(
      makeVoteRequest("PUT", { "x-vote-token": TOKEN_4 }, { answer: "yes" }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_FULL_ID }) },
    );
    expect(fullRes.status).toBe(409);
    expect(await fullRes.json()).toEqual({ error: "full" });

    const closedRes = await putVote(
      makeVoteRequest("PUT", { "x-vote-token": TOKEN_1 }, { answer: "yes" }),
      { params: Promise.resolve({ code: "WXYZBB", id: Q_CLOSED_ID }) },
    );
    expect(closedRes.status).toBe(409);
    expect(await closedRes.json()).toEqual({ error: "room_closed" });

    await postReveal(
      new Request("http://localhost/reveal", {
        method: "POST",
        headers: { "x-owner-key": OWNER_KEY },
      }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_FULL_ID }) },
    );
    const revealedRes = await putVote(
      makeVoteRequest("PUT", { "x-vote-token": TOKEN_1 }, { answer: "no" }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_FULL_ID }) },
    );
    expect(revealedRes.status).toBe(409);
    expect(await revealedRes.json()).toEqual({ error: "revealed" });
  });

  it("格式錯誤（空代號、壞代號、錯誤答案、壞 JSON）回 400", async () => {
    const noTokenRes = await putVote(
      makeVoteRequest("PUT", {}, { answer: "yes" }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_OPEN_ID }) },
    );
    expect(noTokenRes.status).toBe(400);

    const badTokenRes = await putVote(
      makeVoteRequest("PUT", { "x-vote-token": "short" }, { answer: "yes" }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_OPEN_ID }) },
    );
    expect(badTokenRes.status).toBe(400);

    const badAnswerRes = await putVote(
      makeVoteRequest("PUT", { "x-vote-token": TOKEN_1 }, { answer: "maybe" }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_OPEN_ID }) },
    );
    expect(badAnswerRes.status).toBe(400);

    const badJsonRes = await putVote(
      new Request("http://localhost/vote", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "x-vote-token": TOKEN_1,
        },
        body: "{bad-json",
      }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_OPEN_ID }) },
    );
    expect(badJsonRes.status).toBe(400);
  });
});

describe("DELETE /api/rooms/[code]/questions/[id]/vote", () => {
  it("取消投票成功，重複取消一樣成功", async () => {
    await putVote(
      makeVoteRequest("PUT", { "x-vote-token": TOKEN_1 }, { answer: "yes" }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_OPEN_ID }) },
    );
    const res1 = await deleteVote(
      makeVoteRequest("DELETE", { "x-vote-token": TOKEN_1 }),
      { params: Promise.resolve({ code: "k7m2qx", id: Q_OPEN_ID }) },
    );
    expect(res1.status).toBe(200);
    expect(await res1.json()).toEqual({ status: "ok", myAnswer: null });
    expect(state.questions.get(Q_OPEN_ID)!.votes.size).toBe(0);

    const res2 = await deleteVote(
      makeVoteRequest("DELETE", { "x-vote-token": TOKEN_1 }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_OPEN_ID }) },
    );
    expect(res2.status).toBe(200);
  });

  it("題目不存在、別房題目、格式錯誤、已揭曉、房間關閉皆正確擋下", async () => {
    const missing = await deleteVote(
      makeVoteRequest("DELETE", { "x-vote-token": TOKEN_1 }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_MISSING_ID }) },
    );
    expect(missing.status).toBe(404);

    const wrongRoom = await deleteVote(
      makeVoteRequest("DELETE", { "x-vote-token": TOKEN_1 }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_OTHER_ROOM_ID }) },
    );
    expect(wrongRoom.status).toBe(404);

    const badToken = await deleteVote(
      makeVoteRequest("DELETE", { "x-vote-token": "   " }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_OPEN_ID }) },
    );
    expect(badToken.status).toBe(400);

    const closed = await deleteVote(
      makeVoteRequest("DELETE", { "x-vote-token": TOKEN_1 }),
      { params: Promise.resolve({ code: "WXYZBB", id: Q_CLOSED_ID }) },
    );
    expect(closed.status).toBe(409);

    await postReveal(
      new Request("http://localhost/reveal", {
        method: "POST",
        headers: { "x-owner-key": OWNER_KEY },
      }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_FULL_ID }) },
    );
    const revealed = await deleteVote(
      makeVoteRequest("DELETE", { "x-vote-token": TOKEN_1 }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_FULL_ID }) },
    );
    expect(revealed.status).toBe(409);
  });
});

describe("GET /api/rooms/[code]", () => {
  it("揭曉前只回自己的答案與狀態，欄位符合雙盲白名單", async () => {
    const res = await getRoom(
      new Request("http://localhost/room", {
        headers: { "x-vote-token": TOKEN_1 },
      }),
      { params: Promise.resolve({ code: " k7m2qx " }) },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");

    const json = await res.json();
    expect(Object.keys(json).sort()).toEqual(["questions", "room"]);
    expect(Object.keys(json.room).sort()).toEqual([
      "code",
      "name",
      "status",
      "type",
    ]);
    for (const q of json.questions) {
      expect(Object.keys(q).sort()).toEqual([
        "id",
        "myAnswer",
        "status",
        "text",
      ]);
    }
    expect(json.questions[1].myAnswer).toBe("yes");
    expect(json.questions[0].myAnswer).toBeNull();
  });

  it("揭曉後只含結果、台詞與自己的答案，沒有任何人數", async () => {
    await postReveal(
      new Request("http://localhost/reveal", {
        method: "POST",
        headers: { "x-owner-key": OWNER_KEY },
      }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_FULL_ID }) },
    );
    const res = await getRoom(
      new Request("http://localhost/room", {
        headers: { "x-vote-token": TOKEN_1 },
      }),
      { params: Promise.resolve({ code: "K7M2QX" }) },
    );
    const json = await res.json();
    const revealedQ = json.questions.find(
      (q: { id: string }) => q.id === Q_FULL_ID,
    );
    expect(Object.keys(revealedQ).sort()).toEqual([
      "closingText",
      "id",
      "myAnswer",
      "outcome",
      "status",
      "text",
    ]);
    expect(revealedQ.outcome).toBe("failed");
    expect(revealedQ.closingText).toBe("再坐一下");
    expect(revealedQ.myAnswer).toBe("yes");
  });

  it("無投票代號仍可查詢，代號格式錯誤回 400，房間不存在回 404，已關閉房間仍可讀", async () => {
    const noTokenRes = await getRoom(new Request("http://localhost/room"), {
      params: Promise.resolve({ code: "K7M2QX" }),
    });
    expect(noTokenRes.status).toBe(200);
    const noTokenJson = await noTokenRes.json();
    expect(noTokenJson.questions[1].myAnswer).toBeNull();

    const badTokenRes = await getRoom(
      new Request("http://localhost/room", {
        headers: { "x-vote-token": "bad!" },
      }),
      { params: Promise.resolve({ code: "K7M2QX" }) },
    );
    expect(badTokenRes.status).toBe(400);

    const notFoundRes = await getRoom(new Request("http://localhost/room"), {
      params: Promise.resolve({ code: "ZZZZZZ" }),
    });
    expect(notFoundRes.status).toBe(404);

    const invalidCodeRes = await getRoom(new Request("http://localhost/room"), {
      params: Promise.resolve({ code: "IO01!!" }),
    });
    expect(invalidCodeRes.status).toBe(404);

    const closedRes = await getRoom(new Request("http://localhost/room"), {
      params: Promise.resolve({ code: "WXYZBB" }),
    });
    expect(closedRes.status).toBe(200);
    expect((await closedRes.json()).room.status).toBe("closed");
  });
});

describe("GET /api/rooms/[code]/manage", () => {
  it("沒帶房主金鑰或金鑰錯誤回 403，房間不存在回 404", async () => {
    const noKey = await getManage(
      new Request("http://localhost/manage", {
        headers: { "x-vote-token": "bad!" },
      }),
      { params: Promise.resolve({ code: "K7M2QX" }) },
    );
    expect(noKey.status).toBe(403);

    const wrongKey = await getManage(
      new Request("http://localhost/manage", {
        headers: { "x-owner-key": "wrong-key" },
      }),
      { params: Promise.resolve({ code: "K7M2QX" }) },
    );
    expect(wrongKey.status).toBe(403);

    const notFound = await getManage(
      new Request("http://localhost/manage", {
        headers: { "x-owner-key": OWNER_KEY },
      }),
      { params: Promise.resolve({ code: "ZZZZZZ" }) },
    );
    expect(notFound.status).toBe(404);
  });

  it("投票代號格式錯誤回 400", async () => {
    const badToken = await getManage(
      new Request("http://localhost/manage", {
        headers: { "x-owner-key": OWNER_KEY, "x-vote-token": "bad!" },
      }),
      { params: Promise.resolve({ code: "K7M2QX" }) },
    );
    expect(badToken.status).toBe(400);
  });

  it("揭曉前只含已投人數與自己的答案，不含預計人數與要/不要；揭曉後不含人數", async () => {
    const beforeRes = await getManage(
      new Request("http://localhost/manage", {
        headers: { "x-owner-key": OWNER_KEY, "x-vote-token": TOKEN_1 },
      }),
      { params: Promise.resolve({ code: " k7m2qx " }) },
    );
    expect(beforeRes.status).toBe(200);
    expect(beforeRes.headers.get("Cache-Control")).toBe("no-store");

    const beforeJson = await beforeRes.json();
    expect(Object.keys(beforeJson.room).sort()).toEqual([
      "code",
      "name",
      "status",
      "type",
    ]);
    for (const q of beforeJson.questions) {
      expect(Object.keys(q).sort()).toEqual([
        "id",
        "myAnswer",
        "status",
        "text",
        "turnout",
      ]);
    }
    expect(beforeJson.questions[1].turnout).toBe(3);
    expect(beforeJson.questions[1].myAnswer).toBe("yes");
    expect(beforeJson.questions[0].myAnswer).toBeNull();

    await postReveal(
      new Request("http://localhost/reveal", {
        method: "POST",
        headers: { "x-owner-key": OWNER_KEY },
      }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_FULL_ID }) },
    );

    const afterRes = await getManage(
      new Request("http://localhost/manage", {
        headers: { "x-owner-key": OWNER_KEY },
      }),
      { params: Promise.resolve({ code: "K7M2QX" }) },
    );
    const afterJson = await afterRes.json();
    const revealedQ = afterJson.questions.find(
      (q: { id: string }) => q.id === Q_FULL_ID,
    );
    expect(Object.keys(revealedQ).sort()).toEqual([
      "closingText",
      "id",
      "myAnswer",
      "outcome",
      "status",
      "text",
    ]);
    expect(revealedQ.myAnswer).toBeNull();
  });
});

describe("POST /api/rooms/[code]/manage/questions/[id]/reveal", () => {
  it("沒帶房主金鑰或金鑰錯誤回 403，且不發送廣播", async () => {
    const noKey = await postReveal(
      new Request("http://localhost/reveal", { method: "POST" }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_FULL_ID }) },
    );
    expect(noKey.status).toBe(403);

    const wrongKey = await postReveal(
      new Request("http://localhost/reveal", {
        method: "POST",
        headers: { "x-owner-key": "wrong-key" },
      }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_FULL_ID }) },
    );
    expect(wrongKey.status).toBe(403);
    expect(state.broadcastedRoomCodes).toHaveLength(0);
  });

  it("少於 3 票回 409，房間已關閉回 409，題目不存在、別房或壞 UUID 回 404，皆不發送廣播", async () => {
    const notEnough = await postReveal(
      new Request("http://localhost/reveal", {
        method: "POST",
        headers: { "x-owner-key": OWNER_KEY },
      }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_OPEN_ID }) },
    );
    expect(notEnough.status).toBe(409);
    expect(await notEnough.json()).toEqual({ error: "not_enough" });

    const closed = await postReveal(
      new Request("http://localhost/reveal", {
        method: "POST",
        headers: { "x-owner-key": OWNER_KEY },
      }),
      { params: Promise.resolve({ code: "WXYZBB", id: Q_CLOSED_ID }) },
    );
    expect(closed.status).toBe(409);
    expect(await closed.json()).toEqual({ error: "room_closed" });

    const missing = await postReveal(
      new Request("http://localhost/reveal", {
        method: "POST",
        headers: { "x-owner-key": OWNER_KEY },
      }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_MISSING_ID }) },
    );
    expect(missing.status).toBe(404);

    const wrongRoom = await postReveal(
      new Request("http://localhost/reveal", {
        method: "POST",
        headers: { "x-owner-key": OWNER_KEY },
      }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_OTHER_ROOM_ID }) },
    );
    expect(wrongRoom.status).toBe(404);

    const badUuid = await postReveal(
      new Request("http://localhost/reveal", {
        method: "POST",
        headers: { "x-owner-key": OWNER_KEY },
      }),
      { params: Promise.resolve({ code: "K7M2QX", id: "not-a-uuid" }) },
    );
    expect(badUuid.status).toBe(404);
    expect(state.broadcastedRoomCodes).toHaveLength(0);
  });

  it("剛好達到門檻算成立，回應只有結果與台詞，成功後廣播揭曉事件，重複揭曉結果不變", async () => {
    await putVote(
      makeVoteRequest("PUT", { "x-vote-token": TOKEN_1 }, { answer: "yes" }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_OPEN_ID }) },
    );
    await putVote(
      makeVoteRequest("PUT", { "x-vote-token": TOKEN_2 }, { answer: "yes" }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_OPEN_ID }) },
    );
    await putVote(
      makeVoteRequest("PUT", { "x-vote-token": TOKEN_3 }, { answer: "no" }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_OPEN_ID }) },
    );

    const res1 = await postReveal(
      new Request("http://localhost/reveal", {
        method: "POST",
        headers: { "x-owner-key": OWNER_KEY },
      }),
      { params: Promise.resolve({ code: " k7m2qx ", id: Q_OPEN_ID }) },
    );
    expect(res1.status).toBe(200);
    expect(res1.headers.get("Cache-Control")).toBe("no-store");
    const json1 = await res1.json();
    expect(Object.keys(json1).sort()).toEqual(["closingText", "outcome"]);
    expect(json1).toEqual({ outcome: "passed", closingText: "可以散了" });
    expect(state.broadcastedRoomCodes).toEqual(["K7M2QX"]);

    const res2 = await postReveal(
      new Request("http://localhost/reveal", {
        method: "POST",
        headers: { "x-owner-key": OWNER_KEY },
      }),
      { params: Promise.resolve({ code: "K7M2QX", id: Q_OPEN_ID }) },
    );
    expect(res2.status).toBe(200);
    expect(await res2.json()).toEqual(json1);
  });
});
