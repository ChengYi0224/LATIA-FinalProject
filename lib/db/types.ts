import type { VoteAnswer } from "@/lib/validation/vote";
import type { Sha256Hex } from "@/lib/vote/crypto";

export type RoomType = "bill" | "signal" | "trip";
export type RoomStatus = "open" | "closed";
export type QuestionStatus = "voting" | "revealed";
export type QuestionOutcome = "passed" | "failed";
export type SplitMode = "equal" | "ratio";
export type TripSettlementMethod = "net" | "direct";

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
  | "already_voted"
  | "revealed"
  | "room_closed"
  | "full"
  | "not_enough"
  | "claim_locked"
  | "amount_changed"
  | "too_many_votes"
  | "question_locked"
  | "gone"
  | "stale"
  | "item_not_found"
  | "too_many_items"
  | "payment_not_found"
  | "too_many_payments"
  | "member_not_found"
  | "duplicate_name"
  | "too_many_members"
  | "payments_exist"
  | "conflict"
  | "invalid_input"
  | "unauthorized"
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
  revealQuestion(roomId: string, questionId: string): Promise<RevealQuestionResult>;
  broadcastRoomRevealed(roomCode: string): Promise<void>;
}

export interface QuestionTemplateRecord {
  id: string;
  key: string;
  text: string;
  defaultThresholdPct: number;
  isActive: boolean;
  sortOrder: number;
}

export interface PublicQuestionTemplateRecord {
  id: string;
  text: string;
  defaultThresholdPct: number;
}

export type PublicTemplatesQueryResult =
  | { ok: true; templates: PublicQuestionTemplateRecord[] }
  | DbErrorResult;

export interface TemplatesDb {
  listActiveTemplates(): Promise<PublicTemplatesQueryResult>;
}

export interface ClosingPhraseRecord {
  id: string;
  templateId: string | null;
  outcome: QuestionOutcome;
  text: string;
  isActive: boolean;
}

export interface AdminRoomRecord {
  id: string;
  code: string;
  name: string;
  type: RoomType;
  status: RoomStatus;
  expectedTotal: number;
  memberCount: number;
  questionCount: number;
  revealedCount: number;
  createdAt: string;
  closedAt: string | null;
}

export interface AdminQuestionStatRecord {
  templateId: string | null;
  text: string;
  uses: number;
  revealed: number;
  passRate: number | null;
  avgSecondsToReveal: number | null;
}

export interface AdminStatsRecord {
  billRooms: number;
  signalRooms: number;
  tripRooms: number;
  questions: AdminQuestionStatRecord[];
}

export interface CreateQuestionTemplateInput {
  key: string;
  text: string;
  defaultThresholdPct: number;
  isActive: boolean;
  sortOrder: number;
}

export interface UpdateQuestionTemplateInput {
  key?: string;
  text?: string;
  defaultThresholdPct?: number;
  isActive?: boolean;
  sortOrder?: number;
}

export interface ListClosingPhrasesFilter {
  templateId?: string | null;
  outcome?: QuestionOutcome;
}

export interface CreateClosingPhraseInput {
  templateId: string | null;
  outcome: QuestionOutcome;
  text: string;
  isActive: boolean;
}

export interface UpdateClosingPhraseInput {
  templateId?: string | null;
  outcome?: QuestionOutcome;
  text?: string;
  isActive?: boolean;
}

export type AdminResult<T> = { ok: true; data: T } | DbErrorResult;

export interface AdminDb {
  listTemplates(): Promise<AdminResult<QuestionTemplateRecord[]>>;
  createTemplate(
    input: CreateQuestionTemplateInput,
  ): Promise<AdminResult<QuestionTemplateRecord>>;
  updateTemplate(
    id: string,
    input: UpdateQuestionTemplateInput,
  ): Promise<AdminResult<QuestionTemplateRecord>>;
  listPhrases(
    filter?: ListClosingPhrasesFilter,
  ): Promise<AdminResult<ClosingPhraseRecord[]>>;
  createPhrase(
    input: CreateClosingPhraseInput,
  ): Promise<AdminResult<ClosingPhraseRecord>>;
  updatePhrase(
    id: string,
    input: UpdateClosingPhraseInput,
  ): Promise<AdminResult<ClosingPhraseRecord>>;
  deletePhrase(id: string): Promise<AdminResult<{ id: string }>>;
  listRooms(): Promise<AdminResult<AdminRoomRecord[]>>;
  closeRoom(id: string): Promise<AdminResult<{ id: string; roomStatus: "closed" }>>;
  deleteRoom(id: string): Promise<AdminResult<{ id: string }>>;
  getStats(): Promise<AdminResult<AdminStatsRecord>>;
}

export type AdminSessionResult =
  | {
      ok: true;
      db: AdminDb;
      applyCookies: (response: Response) => Response;
    }
  | {
      ok: false;
      reason: DbMutationFailure;
      applyCookies: (response: Response) => Response;
    };
