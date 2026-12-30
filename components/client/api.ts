import type { ForeignCurrency, TripCurrency } from "@/lib/trip/currency";
import type { VoteAnswer } from "@/lib/validation/vote";
import { normalizeRoomCode } from "@/lib/rooms/code";
import type { PaymentInfo } from "@/lib/validation/room";

export type RoomType = "bill" | "signal" | "trip";
export type RoomStatus = "open" | "closed";
export type QuestionOutcome = "passed" | "failed";

export interface PublicRoomDto {
  code: string;
  name: string;
  type: RoomType;
  status: RoomStatus;
}

export interface VotingQuestionDto {
  id: string;
  text: string;
  status: "voting";
  myAnswer: VoteAnswer | null;
}

export interface RevealedQuestionDto {
  id: string;
  text: string;
  status: "revealed";
  outcome: QuestionOutcome;
  closingText: string | null;
  myAnswer: VoteAnswer | null;
}

export type PublicQuestionDto = VotingQuestionDto | RevealedQuestionDto;

export interface ManageVotingQuestionDto extends VotingQuestionDto {
  turnout: number;
}

export type ManageQuestionDto = ManageVotingQuestionDto | RevealedQuestionDto;

export interface PublicBillMemberDto {
  id: string;
  name: string;
  isPayer: boolean;
  roundUp: boolean;
  canRoundUp: boolean;
  paidAt: string | null;
  amount: number;
}

export interface PublicBillItemDto {
  id: string;
  name: string;
  price: number;
  splitMode: "equal" | "ratio";
  shares: Record<string, number>;
  weights: Record<string, number>;
  /** 讓大家認領的品項，weights 是每個人認領幾個。 */
  claimable: boolean;
  /** 讓大家認領的品項數量。 */
  quantity: number;
}

export interface PublicBillDto {
  members: PublicBillMemberDto[];
  items: PublicBillItemDto[];
  payerMemberId: string | null;
  serviceFeePct: number;
  payment: { bankCode: string; account: string } | null;
  subtotal: number;
  serviceFee: number;
  total: number;
}

export type TripSettlementMethod = "net" | "direct";

export interface PublicTripMemberDto {
  id: string;
  name: string;
  isActive: boolean;
  /** 先幫大家付了多少。 */
  paid: number;
  share: number;
  /** 已經付給別人的付款紀錄總額。 */
  sent: number;
  /** 已經收到別人付的付款紀錄總額。 */
  received: number;
  /** 正的是別人要給他，負的是他要給別人。 */
  balance: number;
  /** 收款帳號，未填為 null。 */
  payment: PaymentInfo | null;
}

export interface UpdateTripMemberPayload {
  name?: string;
  isActive?: boolean;
}

export interface UpdateTripMemberResponseDto {
  id: string;
  name: string;
  isActive: boolean;
}

export interface PublicTripItemDto {
  id: string;
  name: string;
  price: number;
  currency: TripCurrency;
  /** 外幣的金額和匯率，台幣是 null。price 是換算後的台幣。 */
  originalAmount: number | null;
  exchangeRate: number | null;
  payerMemberId: string;
  /** 最後編輯的人。 */
  editorMemberId: string | null;
  /** 每改一次加 1，儲存和刪除時帶回去。 */
  revision: number;
  splitMode: "equal" | "ratio";
  shares: Record<string, number>;
  weights: Record<string, number>;
}

export interface PublicTripPaymentDto {
  id: string;
  fromMemberId: string;
  toMemberId: string;
  amount: number;
  editorMemberId: string | null;
  /** 每改一次加 1，儲存和刪除時帶回去。 */
  revision: number;
}

export interface PublicTripDto {
  /** 這次請求帶的 x-owner-key 是否正確。 */
  isOwner: boolean;
  /** 結算方式：互相抵銷（net）或還給付款的人（direct）。 */
  settlementMethod: TripSettlementMethod;
  members: PublicTripMemberDto[];
  items: PublicTripItemDto[];
  payments: PublicTripPaymentDto[];
  total: number;
  transfers: Array<{ fromMemberId: string; toMemberId: string; amount: number }>;
}

export interface TripPaymentPayload {
  fromMemberId: string;
  toMemberId: string;
  amount: number;
}

/** 正在操作的人。開房的人多帶房主金鑰。 */
export interface TripActor {
  memberId: string;
  ownerKey: string | null;
}

export type TripItemPayload = {
  name: string;
  payerId: string;
  editorId: string;
  splitMode: "equal" | "ratio";
  /** 要列出全部的人，不用分的填 0。 */
  weights: Record<string, number>;
} & (
  | { price: number }
  | { currency: ForeignCurrency; originalAmount: number; exchangeRate: number }
);

export interface CreateTripRoomPayload {
  type: "trip";
  name: string;
  members: Array<{ name: string }>;
}

export interface RoomResponseDto {
  room: PublicRoomDto;
  questions: PublicQuestionDto[];
  bill?: PublicBillDto;
  trip?: PublicTripDto;
}

export interface ManageResponseDto {
  room: PublicRoomDto;
  questions: ManageQuestionDto[];
  bill?: PublicBillDto;
}

/** 房主編輯用的題目。locked 是有人投過或已揭曉，不能再改。 */
export interface EditableQuestionDto {
  id: string;
  text: string;
  requiredVotes: number;
  locked: boolean;
}

export interface EditRoomDto {
  /** 儲存時要帶回去，用來判斷別台裝置有沒有存過。 */
  version: string;
  room: PublicRoomDto;
  expectedTotal: number;
  questions: EditableQuestionDto[];
  bill?: PublicBillDto;
}

export interface UpdateMemberPaidResponseDto {
  id: string;
  name: string;
  paidAt: string | null;
}

export interface CreateRoomResponseDto {
  room: PublicRoomDto;
  ownerKey: string;
}

export interface VoteMutationResponseDto {
  status: "ok";
  myAnswer: VoteAnswer | null;
}

/** 認領某個品項幾個。 */
export interface ItemClaim {
  itemId: string;
  count: number;
}

export interface ClaimItemsResponseDto {
  status: "ok";
}

export interface RevealResponseDto {
  outcome: QuestionOutcome;
  closingText: string | null;
}

export interface CloseRoomResponseDto {
  status: "closed";
  closedAt: string;
}

export interface QuestionTemplateDto {
  id: string;
  text: string;
  defaultThresholdPct: number;
}

export interface TemplatesResponseDto {
  templates: QuestionTemplateDto[];
}

export type CreateSignalRoomQuestionPayload =
  | {
      templateId: string;
      requiredVotes?: number;
      thresholdPct?: number;
    }
  | {
      text: string;
      requiredVotes?: number;
      thresholdPct?: number;
    };

export interface CreateSignalRoomPayload {
  type: "signal";
  name: string;
  expectedTotal: number;
  questions: CreateSignalRoomQuestionPayload[];
}

export interface CreateBillRoomItemPayload {
  name: string;
  price: number;
  splitMode: "equal" | "ratio";
  weights: number[];
  claimable?: boolean;
  quantity?: number;
}

export interface CreateBillRoomPayload {
  type: "bill";
  name: string;
  members: Array<{ name: string; roundUp?: boolean }>;
  payerIndex: number;
  items: CreateBillRoomItemPayload[];
  serviceFeePct?: number;
  payment?: { bankCode: string; account: string } | null;
  questions?: CreateSignalRoomQuestionPayload[];
}

type WithSavedId<T> = T & { id?: string };

/** 編輯房間的內容，和建房一樣，原本就有的多帶 id。 */
export type EditRoomPayload = {
  version: string;
  /** 房主確認過要取消「已收到」的人。 */
  unpaidMemberIds: string[];
} & (
  | (Omit<CreateSignalRoomPayload, "questions"> & {
      questions: WithSavedId<CreateSignalRoomQuestionPayload>[];
    })
  | (Omit<CreateBillRoomPayload, "members" | "items" | "questions"> & {
      members: WithSavedId<CreateBillRoomPayload["members"][number]>[];
      items: WithSavedId<CreateBillRoomItemPayload & { keepClaims?: number[]; seenClaims?: number[] }>[];
      questions: WithSavedId<CreateSignalRoomQuestionPayload>[];
    })
);

export type ApiResult<T> =
  | { ok: true; status: number; data: T }
  | {
      ok: false;
      status: number;
      error: string;
      message: string;
      /** 只有 paid_changed 會帶，要重新收款的人。 */
      members?: Array<{ id: string; name: string }>;
    };

export const ROOM_REPLACED_MESSAGE = "房間已在其他裝置變更，已載入最新內容，請重新編輯";

const ERROR_MESSAGES: Record<string, string> = {
  invalid_vote_token: "請重新整理",
  invalid_input: "內容有誤",
  forbidden: "沒有權限",
  not_found: "找不到這個房間",
  already_voted: "這題已投票",
  revealed: "這題已揭曉",
  room_closed: "房間已關閉",
  full: "投票人數已滿",
  not_enough: "至少 3 人投票才能揭曉",
  claim_locked: "已收到款項，無法編輯",
  amount_changed: "金額已變更，請再確認",
  too_many_votes: "人數少於已投票數",
  question_locked: "已有投票，無法編輯",
  gone: "房間已在其他裝置變更，請重新整理",
  conflict: "內容已變更，請再儲存一次",
  item_not_found: "花費已刪除",
  too_many_items: "花費筆數已滿",
  payment_not_found: "付款紀錄已刪除",
  too_many_payments: "付款紀錄筆數已滿",
  member_not_found: "找不到這個人",
  duplicate_name: "換一個名字",
  too_many_members: "人數或花費筆數已滿",
  payments_exist: "已有人付款，請先確認",
  too_many_changes: "這個網路的新增次數已滿，下個整點再試",
  too_many_rooms: "這個網路的建房次數已滿，下個整點再試",
  internal_error: "暫時連不上，晚點再試",
  network_error: "連不上網路",
};

/** 將 API 錯誤代碼轉為使用者看得懂的中文訊息。 */
export function getApiErrorMessage(code?: string): string {
  if (!code) {
    return ERROR_MESSAGES.internal_error;
  }
  return ERROR_MESSAGES[code] ?? ERROR_MESSAGES.internal_error;
}

async function apiFetch<T>(
  url: string,
  init?: RequestInit,
): Promise<ApiResult<T>> {
  try {
    const response = await fetch(url, {
      ...init,
      cache: "no-store",
    });

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const errorCode =
        payload &&
        typeof payload === "object" &&
        "error" in payload &&
        typeof payload.error === "string"
          ? payload.error
          : response.status === 404
            ? "not_found"
            : response.status === 403
              ? "forbidden"
              : "internal_error";

      return {
        ok: false,
        status: response.status,
        error: errorCode,
        message: getApiErrorMessage(errorCode),
        ...(payload && typeof payload === "object" && "members" in payload
          ? { members: payload.members as Array<{ id: string; name: string }> }
          : {}),
      };
    }

    return {
      ok: true,
      status: response.status,
      data: payload as T,
    };
  } catch {
    return {
      ok: false,
      status: 0,
      error: "network_error",
      message: getApiErrorMessage("network_error"),
    };
  }
}

export function fetchTemplates(): Promise<ApiResult<TemplatesResponseDto>> {
  return apiFetch<TemplatesResponseDto>("/api/templates");
}

export function createSignalRoom(
  body: CreateSignalRoomPayload,
): Promise<ApiResult<CreateRoomResponseDto>> {
  return apiFetch<CreateRoomResponseDto>("/api/rooms", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function createBillRoom(
  body: CreateBillRoomPayload,
): Promise<ApiResult<CreateRoomResponseDto>> {
  return apiFetch<CreateRoomResponseDto>("/api/rooms", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function createTripRoom(
  body: CreateTripRoomPayload,
): Promise<ApiResult<CreateRoomResponseDto>> {
  return apiFetch<CreateRoomResponseDto>("/api/rooms", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** 修改和刪除要帶打開時的版本，別人先改過就會被擋。 */
function tripItemUrl(code: string, current: { id: string; revision: number } | null): string {
  const base = `/api/rooms/${encodeURIComponent(code)}/items`;
  return current
    ? `${base}/${encodeURIComponent(current.id)}?revision=${current.revision}`
    : base;
}

/** current 為 null 時新增一筆花費，否則整筆換成新的內容。 */
export function saveTripItem(
  code: string,
  current: { id: string; revision: number } | null,
  item: TripItemPayload,
): Promise<ApiResult<{ id: string }>> {
  return apiFetch(tripItemUrl(code, current), {
    method: current ? "PUT" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(item),
  });
}

export function deleteTripItem(
  code: string,
  current: { id: string; revision: number },
): Promise<ApiResult<{ id: string }>> {
  return apiFetch(tripItemUrl(code, current), { method: "DELETE" });
}

function tripAiLinkUrl(code: string, memberId: string, manage = false): string {
  const room = `/api/rooms/${encodeURIComponent(code)}${manage ? "/manage" : ""}`;
  return `${room}/members/${encodeURIComponent(memberId)}/ai-link`;
}

/** 自己有沒有啟用中的 AI 連結。 */
export function fetchTripAiLinkStatus(
  code: string,
  memberId: string,
): Promise<ApiResult<{ active: boolean }>> {
  return apiFetch(tripAiLinkUrl(code, memberId));
}

/** 產生或重新產生自己的 AI 連結。完整連結只有這一次拿得到。 */
export function generateTripAiLink(
  code: string,
  memberId: string,
): Promise<ApiResult<{ aiLink: string }>> {
  return apiFetch(tripAiLinkUrl(code, memberId), { method: "POST" });
}

/** 停用 AI 連結。停用別人的要帶房主金鑰。 */
export function revokeTripAiLink(
  code: string,
  memberId: string,
  ownerKey: string | null = null,
): Promise<ApiResult<{ status: "ok" }>> {
  return apiFetch(tripAiLinkUrl(code, memberId, ownerKey !== null), {
    method: "DELETE",
    headers: ownerHeaders(ownerKey),
  });
}

/** 開房的人看每個人有沒有啟用中的 AI 連結。 */
export function fetchTripAiLinks(
  code: string,
  ownerKey: string,
): Promise<ApiResult<{ members: Array<{ id: string; name: string; aiLinkActive: boolean }> }>> {
  return apiFetch(`/api/rooms/${encodeURIComponent(code)}/manage/ai-links`, {
    headers: ownerHeaders(ownerKey),
  });
}

function ownerHeaders(ownerKey?: string | null): Record<string, string> {
  return ownerKey ? { "x-owner-key": ownerKey } : {};
}

function tripPaymentUrl(
  code: string,
  current: { id: string; revision: number } | null,
  actorId?: string,
): string {
  const base = `/api/rooms/${encodeURIComponent(code)}/payments`;
  if (!current) {
    return base;
  }
  const params = new URLSearchParams({ revision: String(current.revision) });
  if (actorId) {
    params.set("actorId", actorId);
  }
  return `${base}/${encodeURIComponent(current.id)}?${params.toString()}`;
}

/** current 為 null 時新增一筆付款紀錄，否則依版本檢查後修改。 */
export function saveTripPayment(
  code: string,
  current: { id: string; revision: number } | null,
  payment: TripPaymentPayload,
  actor: TripActor,
): Promise<ApiResult<{ id: string }>> {
  return apiFetch(tripPaymentUrl(code, current), {
    method: current ? "PUT" : "POST",
    headers: { "Content-Type": "application/json", ...ownerHeaders(actor.ownerKey) },
    body: JSON.stringify({ ...payment, editorId: actor.memberId }),
  });
}

export function deleteTripPayment(
  code: string,
  current: { id: string; revision: number },
  actor: TripActor,
): Promise<ApiResult<{ id: string }>> {
  return apiFetch(tripPaymentUrl(code, current, actor.memberId), {
    method: "DELETE",
    headers: ownerHeaders(actor.ownerKey),
  });
}

/** 設定或清除旅行成員的收款帳號，next 為 null 代表清除。previous 是打開當下的帳號，別人改過就不寫入。 */
export function saveTripMemberAccount(
  code: string,
  memberId: string,
  next: PaymentInfo | null,
  previous: PaymentInfo | null,
  actor: TripActor,
): Promise<ApiResult<{ id: string }>> {
  return apiFetch(
    `/api/rooms/${encodeURIComponent(code)}/members/${encodeURIComponent(memberId)}/account`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...ownerHeaders(actor.ownerKey) },
      body: JSON.stringify({ payment: next, previous, actorId: actor.memberId }),
    },
  );
}

export function addTripMember(
  code: string,
  name: string,
): Promise<ApiResult<{ id: string }>> {
  return apiFetch(`/api/rooms/${encodeURIComponent(code)}/members`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
}

export function updateTripMember(
  code: string,
  memberId: string,
  patch: UpdateTripMemberPayload,
): Promise<ApiResult<UpdateTripMemberResponseDto>> {
  return apiFetch(
    `/api/rooms/${encodeURIComponent(code)}/members/${encodeURIComponent(memberId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    },
  );
}

export function fetchRoom(
  rawCode: string,
  voteToken?: string | null,
  ownerKey?: string | null,
): Promise<ApiResult<RoomResponseDto>> {
  const code = normalizeRoomCode(rawCode);
  const headers: Record<string, string> = { ...ownerHeaders(ownerKey) };
  if (voteToken) {
    headers["x-vote-token"] = voteToken;
  }
  return apiFetch<RoomResponseDto>(`/api/rooms/${encodeURIComponent(code)}`, {
    headers,
  });
}

/**
 * 房主切換旅行房間的結算方式。已有人付款時要帶 confirmed，是確認時看到的誰付給誰。
 * 沒帶回 payments_exist，和現在算出來的不同回 conflict。
 */
export function updateTripSettlementMethod(
  rawCode: string,
  ownerKey: string,
  method: TripSettlementMethod,
  confirmed?: PublicTripDto["transfers"],
): Promise<ApiResult<{ status: "ok"; settlementMethod: TripSettlementMethod }>> {
  const code = normalizeRoomCode(rawCode);
  return apiFetch(`/api/rooms/${encodeURIComponent(code)}/manage/settlement`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      "x-owner-key": ownerKey,
    },
    body: JSON.stringify({ method, confirmed }),
  });
}

/** 訊號很弱時請求會一直卡著，超過這麼久就當作沒送出去。 */
const VOTE_TIMEOUT_MS = 10_000;

export function castVote(
  rawCode: string,
  questionId: string,
  voteToken: string,
  answer: VoteAnswer,
): Promise<ApiResult<VoteMutationResponseDto>> {
  const code = normalizeRoomCode(rawCode);
  return apiFetch<VoteMutationResponseDto>(
    `/api/rooms/${encodeURIComponent(code)}/questions/${encodeURIComponent(questionId)}/vote`,
    {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "x-vote-token": voteToken,
      },
      body: JSON.stringify({ answer }),
      signal: AbortSignal.timeout(VOTE_TIMEOUT_MS),
    },
  );
}

/** 認領不帶投票代號，伺服器才不會知道哪一票是誰投的。 */
export function claimItems(
  rawCode: string,
  memberId: string,
  claims: ItemClaim[],
): Promise<ApiResult<ClaimItemsResponseDto>> {
  const code = normalizeRoomCode(rawCode);
  return apiFetch<ClaimItemsResponseDto>(
    `/api/rooms/${encodeURIComponent(code)}/members/${encodeURIComponent(memberId)}/claims`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ claims }),
    },
  );
}

export function fetchManageRoom(
  rawCode: string,
  ownerKey: string,
  voteToken?: string | null,
): Promise<ApiResult<ManageResponseDto>> {
  const code = normalizeRoomCode(rawCode);
  const headers: Record<string, string> = {
    "x-owner-key": ownerKey,
  };
  if (voteToken) {
    headers["x-vote-token"] = voteToken;
  }
  return apiFetch<ManageResponseDto>(
    `/api/rooms/${encodeURIComponent(code)}/manage`,
    { headers },
  );
}

export function revealQuestion(
  rawCode: string,
  questionId: string,
  ownerKey: string,
): Promise<ApiResult<RevealResponseDto>> {
  const code = normalizeRoomCode(rawCode);
  return apiFetch<RevealResponseDto>(
    `/api/rooms/${encodeURIComponent(code)}/manage/questions/${encodeURIComponent(questionId)}/reveal`,
    {
      method: "POST",
      headers: {
        "x-owner-key": ownerKey,
      },
    },
  );
}

export function closeRoom(
  rawCode: string,
  ownerKey: string,
): Promise<ApiResult<CloseRoomResponseDto>> {
  const code = normalizeRoomCode(rawCode);
  return apiFetch<CloseRoomResponseDto>(
    `/api/rooms/${encodeURIComponent(code)}/manage/close`,
    {
      method: "POST",
      headers: {
        "x-owner-key": ownerKey,
      },
    },
  );
}

export function updateMemberPaid(
  rawCode: string,
  memberId: string,
  ownerKey: string,
  paid: boolean,
  amount: number,
): Promise<ApiResult<UpdateMemberPaidResponseDto>> {
  const code = normalizeRoomCode(rawCode);
  return apiFetch<UpdateMemberPaidResponseDto>(
    `/api/rooms/${encodeURIComponent(code)}/manage/members/${encodeURIComponent(memberId)}`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "x-owner-key": ownerKey,
      },
      body: JSON.stringify(paid ? { paid, amount } : { paid }),
    },
  );
}

export function fetchEditRoom(
  rawCode: string,
  ownerKey: string,
): Promise<ApiResult<EditRoomDto>> {
  const code = normalizeRoomCode(rawCode);
  return apiFetch<EditRoomDto>(`/api/rooms/${encodeURIComponent(code)}/manage/edit`, {
    headers: { "x-owner-key": ownerKey },
  });
}

export function updateRoom(
  rawCode: string,
  ownerKey: string,
  body: EditRoomPayload,
): Promise<ApiResult<{ status: "ok" }>> {
  const code = normalizeRoomCode(rawCode);
  return apiFetch<{ status: "ok" }>(
    `/api/rooms/${encodeURIComponent(code)}/manage/edit`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json", "x-owner-key": ownerKey },
      body: JSON.stringify(body),
    },
  );
}
