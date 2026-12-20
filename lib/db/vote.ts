import type { SupabaseClient } from "@supabase/supabase-js";
import { mapDbResultString, mapPgErrorCode } from "@/lib/db/errors";
import { getServiceRoleClient } from "@/lib/db/supabase";
import type {
  DbErrorResult,
  MyVoteResult,
  QuestionOutcome,
  QuestionRecord,
  QuestionsQueryResult,
  QuestionStatus,
  QuestionTurnoutResult,
  RevealQuestionResult,
  RoomQueryResult,
  RoomRecord,
  RoomStatus,
  RoomType,
  VoteDb,
  VoteMutationResult,
} from "@/lib/db/types";
import type { VoteAnswer } from "@/lib/validation/vote";
import type { Sha256Hex } from "@/lib/vote/crypto";

interface RoomRow {
  id: string;
  code: string;
  name: string;
  type: RoomType;
  status: RoomStatus;
  owner_key_hash: string;
}

interface QuestionRow {
  id: string;
  room_id: string;
  text: string;
  status: QuestionStatus;
  outcome: QuestionOutcome | null;
  closing_text: string | null;
  sort_order: number;
}

interface QuestionOwnerRow {
  id: string;
  room_id: string;
}

interface RevealRpcPayload {
  result: string;
  outcome?: QuestionOutcome;
  closing_text?: string | null;
}

function logDbError(operation: string, code: string | undefined): void {
  console.error(`[db:${operation}] error code=${code ?? "unknown"}`);
}

function toRoomRecord(row: RoomRow): RoomRecord {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    type: row.type,
    status: row.status,
    ownerKeyHash: row.owner_key_hash,
  };
}

function toQuestionRecord(row: QuestionRow): QuestionRecord {
  return {
    id: row.id,
    roomId: row.room_id,
    text: row.text,
    status: row.status,
    outcome: row.outcome,
    closingText: row.closing_text,
    sortOrder: row.sort_order,
  };
}

/** 建立投票資料層實例。未傳入 client 時使用伺服器 service role 連線。 */
export function createVoteDb(client?: SupabaseClient): VoteDb {
  const resolveClient = () => client ?? getServiceRoleClient();

  async function ensureQuestionInRoom(
    roomId: string,
    questionId: string,
  ): Promise<DbErrorResult | null> {
    const { data, error } = await resolveClient()
      .from("questions")
      .select("id, room_id")
      .eq("id", questionId)
      .maybeSingle<QuestionOwnerRow>();

    if (error) {
      logDbError("ensureQuestionInRoom", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }

    if (data?.room_id !== roomId) {
      return { ok: false, reason: "not_found" };
    }

    return null;
  }

  async function runVoteRpc(
    roomId: string,
    questionId: string,
    fn: "cast_vote" | "withdraw_vote",
    params: Record<string, unknown>,
  ): Promise<VoteMutationResult> {
    const guardError = await ensureQuestionInRoom(roomId, questionId);
    if (guardError) {
      return guardError;
    }

    const { data, error } = await resolveClient().rpc(fn, params);
    if (error) {
      logDbError(fn, error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }

    const mapped = mapDbResultString(String(data));
    if (mapped === "ok") {
      return { ok: true };
    }

    return { ok: false, reason: mapped };
  }

  async function getRoomByCode(
    code: string,
  ): Promise<RoomQueryResult | DbErrorResult> {
    const { data, error } = await resolveClient()
      .from("rooms")
      .select("id, code, name, type, status, owner_key_hash")
      .eq("code", code)
      .maybeSingle<RoomRow>();

    if (error) {
      logDbError("getRoomByCode", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }

    return { ok: true, room: data ? toRoomRecord(data) : null };
  }

  async function getQuestionsByRoom(
    roomId: string,
  ): Promise<QuestionsQueryResult | DbErrorResult> {
    const { data, error } = await resolveClient()
      .from("questions")
      .select("id, room_id, text, status, outcome, closing_text, sort_order")
      .eq("room_id", roomId)
      .order("sort_order", { ascending: true })
      .returns<QuestionRow[]>();

    if (error) {
      logDbError("getQuestionsByRoom", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }

    return { ok: true, questions: (data ?? []).map(toQuestionRecord) };
  }

  async function getMyVote(
    questionId: string,
    tokenHash: Sha256Hex,
  ): Promise<MyVoteResult> {
    const { data, error } = await resolveClient().rpc("my_vote", {
      p_question_id: questionId,
      p_token_hash: tokenHash,
    });

    if (error) {
      logDbError("my_vote", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }

    if (data === null || data === undefined) {
      return { ok: true, answer: null };
    }

    if (data === "yes" || data === "no") {
      return { ok: true, answer: data };
    }

    return { ok: false, reason: "internal_error" };
  }

  async function getQuestionTurnout(
    roomId: string,
    questionId: string,
  ): Promise<QuestionTurnoutResult> {
    const guardError = await ensureQuestionInRoom(roomId, questionId);
    if (guardError) {
      return guardError;
    }

    const { data, error } = await resolveClient().rpc("question_turnout", {
      p_question_id: questionId,
    });

    if (error) {
      logDbError("question_turnout", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }

    if (typeof data !== "number" || !Number.isInteger(data) || data < 0) {
      return { ok: false, reason: "internal_error" };
    }

    return { ok: true, turnout: data };
  }

  async function castVote(
    roomId: string,
    questionId: string,
    tokenHash: Sha256Hex,
    answer: VoteAnswer,
  ): Promise<VoteMutationResult> {
    return runVoteRpc(roomId, questionId, "cast_vote", {
      p_question_id: questionId,
      p_token_hash: tokenHash,
      p_answer: answer,
    });
  }

  async function withdrawVote(
    roomId: string,
    questionId: string,
    tokenHash: Sha256Hex,
  ): Promise<VoteMutationResult> {
    return runVoteRpc(roomId, questionId, "withdraw_vote", {
      p_question_id: questionId,
      p_token_hash: tokenHash,
    });
  }

  async function revealQuestion(
    roomId: string,
    questionId: string,
  ): Promise<RevealQuestionResult> {
    const guardError = await ensureQuestionInRoom(roomId, questionId);
    if (guardError) {
      return guardError;
    }

    const { data, error } = await resolveClient().rpc("reveal_question", {
      p_question_id: questionId,
    });

    if (error) {
      logDbError("reveal_question", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }

    if (!data || typeof data !== "object") {
      return { ok: false, reason: "internal_error" };
    }

    const payload = data as RevealRpcPayload;
    const mapped = mapDbResultString(String(payload.result));
    if (mapped === "ok") {
      if (payload.outcome !== "passed" && payload.outcome !== "failed") {
        return { ok: false, reason: "internal_error" };
      }
      return {
        ok: true,
        outcome: payload.outcome,
        closingText:
          typeof payload.closing_text === "string" ? payload.closing_text : null,
      };
    }

    return { ok: false, reason: mapped };
  }

  /** 透過 Realtime 廣播頻道送出揭曉事件名稱，不附帶任何票數、結果或台詞。 */
  async function broadcastRoomRevealed(roomCode: string): Promise<void> {
    const supabase = resolveClient();
    const channel = supabase.channel(`room:${roomCode}`);
    try {
      const res = await channel.httpSend("revealed", {});
      if (!res.success) {
        console.error(
          `[realtime:broadcastRoomRevealed] error status=${res.status}`,
        );
      }
    } catch {
      console.error("[realtime:broadcastRoomRevealed] unexpected error");
    } finally {
      await supabase.removeChannel(channel);
    }
  }

  return {
    getRoomByCode,
    getQuestionsByRoom,
    getMyVote,
    getQuestionTurnout,
    castVote,
    withdrawVote,
    revealQuestion,
    broadcastRoomRevealed,
  };
}

const defaultDb = createVoteDb();

export const getRoomByCode = defaultDb.getRoomByCode;
export const getQuestionsByRoom = defaultDb.getQuestionsByRoom;
export const getMyVote = defaultDb.getMyVote;
export const getQuestionTurnout = defaultDb.getQuestionTurnout;
export const castVote = defaultDb.castVote;
export const withdrawVote = defaultDb.withdrawVote;
export const revealQuestion = defaultDb.revealQuestion;
export const broadcastRoomRevealed = defaultDb.broadcastRoomRevealed;
