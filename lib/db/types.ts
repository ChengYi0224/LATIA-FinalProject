import type { VoteAnswer } from "@/lib/validation/vote";
import type { Sha256Hex } from "@/lib/vote/crypto";

export type RoomType = "bill" | "signal";
export type RoomStatus = "open" | "closed";
export type QuestionStatus = "voting" | "revealed";
export type QuestionOutcome = "passed" | "failed";

export interface RoomRecord {
  id: string;
  code: string;
  name: string;
  type: RoomType;
  status: RoomStatus;
  ownerKeyHash: string;
}

export interface QuestionRecord {
  id: string;
  roomId: string;
  text: string;
  status: QuestionStatus;
  outcome: QuestionOutcome | null;
  closingText: string | null;
  sortOrder: number;
}

export type DbMutationFailure =
  | "not_found"
  | "revealed"
  | "room_closed"
  | "full"
  | "not_enough"
  | "invalid_input"
  | "forbidden"
  | "internal_error";

export type VoteMutationResult =
  | { ok: true }
  | { ok: false; reason: DbMutationFailure };

export type RevealQuestionResult =
  | { ok: true; outcome: QuestionOutcome; closingText: string | null }
  | { ok: false; reason: DbMutationFailure };

export type MyVoteResult =
  | { ok: true; answer: VoteAnswer | null }
  | { ok: false; reason: DbMutationFailure };

export type QuestionTurnoutResult =
  | { ok: true; turnout: number }
  | { ok: false; reason: DbMutationFailure };

export interface RoomQueryResult {
  ok: true;
  room: RoomRecord | null;
}

export interface QuestionsQueryResult {
  ok: true;
  questions: QuestionRecord[];
}

export interface DbErrorResult {
  ok: false;
  reason: DbMutationFailure;
}

export interface VoteDb {
  getRoomByCode(code: string): Promise<RoomQueryResult | DbErrorResult>;
  getQuestionsByRoom(roomId: string): Promise<QuestionsQueryResult | DbErrorResult>;
  getMyVote(questionId: string, tokenHash: Sha256Hex): Promise<MyVoteResult>;
  getQuestionTurnout(roomId: string, questionId: string): Promise<QuestionTurnoutResult>;
  castVote(
    roomId: string,
    questionId: string,
    tokenHash: Sha256Hex,
    answer: VoteAnswer,
  ): Promise<VoteMutationResult>;
  withdrawVote(
    roomId: string,
    questionId: string,
    tokenHash: Sha256Hex,
  ): Promise<VoteMutationResult>;
  revealQuestion(roomId: string, questionId: string): Promise<RevealQuestionResult>;
  broadcastRoomRevealed(roomCode: string): Promise<void>;
}
