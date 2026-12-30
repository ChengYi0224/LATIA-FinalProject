import { takeRoomQuota } from "@/lib/db/bill";
import {
  createTripMember,
  getTripByRoom,
  saveTripItem,
  saveTripPayment,
  type TripDataRecord,
  type TripActor,
  type TripMutationResult,
} from "@/lib/db/trip";
import type {
  DbErrorResult,
  RoomRecord,
  SplitMode,
  TripSettlementMethod,
} from "@/lib/db/types";
import { hashClientNetwork } from "@/lib/rooms/quota";
import { calculateTrip, type TripTransfer } from "@/lib/trip/calculate";
import type { TripCurrency } from "@/lib/trip/currency";
import {
  EXPECTED_TOTAL_MAX,
  MAX_BILL_ITEMS,
  MAX_BILL_SHARES,
  MAX_TRIP_PAYMENTS,
  type PaymentInfo,
  type TripItemBody,
  type TripPaymentBody,
} from "@/lib/validation/room";
import { isNonEmptyOwnerKey } from "@/lib/validation/vote";
import { verifyOwnerKey } from "@/lib/vote/crypto";
import {
  dbErrorResponse,
  isForeignWrite,
  jsonResponse,
  OWNER_KEY_HEADER,
  resolveRoom,
} from "@/lib/vote/http";

export interface PublicTripMemberDto {
  id: string;
  name: string;
  isActive: boolean;
  paid: number;
  share: number;
  sent: number;
  received: number;
  balance: number;
  payment: PaymentInfo | null;
}

export interface PublicTripItemDto {
  id: string;
  name: string;
  price: number;
  currency: TripCurrency;
  originalAmount: number | null;
  exchangeRate: number | null;
  payerMemberId: string;
  editorMemberId: string | null;
  revision: number;
  splitMode: SplitMode;
  shares: Record<string, number>;
  weights: Record<string, number>;
}

export interface PublicTripPaymentDto {
  id: string;
  fromMemberId: string;
  toMemberId: string;
  amount: number;
  editorMemberId: string | null;
  revision: number;
}

export interface PublicTripDto {
  isOwner: boolean;
  settlementMethod: TripSettlementMethod;
  members: PublicTripMemberDto[];
  items: PublicTripItemDto[];
  payments: PublicTripPaymentDto[];
  total: number;
  transfers: TripTransfer[];
}

/** 將資料層的旅行資料轉換為含每人金額、付款紀錄與結算的公開 DTO。 */
export function buildPublicTripDto(trip: TripDataRecord, isOwner = false): PublicTripDto {
  const calc = calculateTrip(
    trip.members.map((member) => member.id),
    trip.items.map((item) => ({
      id: item.id,
      price: item.price,
      payerMemberId: item.payerMemberId,
      shares: Object.entries(item.weights).map(([memberId, weight]) => ({
        memberId,
        weight,
      })),
    })),
    {
      method: trip.settlementMethod,
      payments: trip.payments.map((payment) => ({
        id: payment.id,
        fromMemberId: payment.fromMemberId,
        toMemberId: payment.toMemberId,
        amount: payment.amount,
      })),
    },
  );

  return {
    isOwner,
    settlementMethod: trip.settlementMethod,
    members: trip.members.map((member) => ({
      id: member.id,
      name: member.name,
      isActive: member.isActive,
      ...calc.memberTotals[member.id],
      payment: member.payment,
    })),
    items: trip.items.map((item) => ({
      id: item.id,
      name: item.name,
      price: item.price,
      currency: item.currency,
      originalAmount: item.originalAmount,
      exchangeRate: item.exchangeRate,
      payerMemberId: item.payerMemberId,
      editorMemberId: item.editorMemberId,
      revision: item.revision,
      splitMode: item.splitMode,
      shares: calc.itemShares[item.id],
      weights: item.weights,
    })),
    payments: trip.payments.map((payment) => ({
      id: payment.id,
      fromMemberId: payment.fromMemberId,
      toMemberId: payment.toMemberId,
      amount: payment.amount,
      editorMemberId: payment.editorMemberId,
      revision: payment.revision,
    })),
    total: calc.total,
    transfers: calc.transfers,
  };
}

/** 檢查選填的房主金鑰。讀取頁面時用，未帶或錯誤只回傳 false，不阻擋進房。 */
export function isTripOwnerRequest(request: Request, room: RoomRecord): boolean {
  const ownerKey = request.headers.get(OWNER_KEY_HEADER);
  return isNonEmptyOwnerKey(ownerKey) && verifyOwnerKey(ownerKey, room.ownerKeyHash);
}

/**
 * 付款紀錄和收款帳號是誰在寫。沒帶房主金鑰是一般成員，要說自己是哪一個。金鑰有帶但不對回 403。
 */
export function resolveTripActor(
  request: Request,
  room: RoomRecord,
  memberId: string | null,
): { ok: true; actor: TripActor } | { ok: false; response: Response } {
  const isOwner = isTripOwnerRequest(request, room);
  if (!isOwner && request.headers.has(OWNER_KEY_HEADER)) {
    return { ok: false, response: dbErrorResponse("forbidden") };
  }
  if (!isOwner && memberId === null) {
    return { ok: false, response: jsonResponse({ error: "invalid_input" }, 400) };
  }
  return { ok: true, actor: { isOwner, memberId } };
}

/** 改花費、付款紀錄或收款帳號之前查房間。別的網站代送的不收，不是旅行房間的當成找不到。 */
export async function resolveTripRoom(
  request: Request,
  code: string,
): Promise<{ ok: true; room: RoomRecord } | { ok: false; response: Response }> {
  if (isForeignWrite(request)) {
    return { ok: false, response: dbErrorResponse("forbidden") };
  }
  const roomCheck = await resolveRoom(code);
  if (roomCheck.ok && roomCheck.room.type !== "trip") {
    return { ok: false, response: dbErrorResponse("not_found") };
  }
  return roomCheck;
}

function findNewItemError(
  trip: TripDataRecord,
  item: TripItemBody,
): "invalid_input" | "too_many_items" | null {
  const memberIds = new Set(trip.members.map((member) => member.id));
  if (
    !memberIds.has(item.payerId) ||
    !memberIds.has(item.editorId) ||
    Object.keys(item.weights).some((id) => !memberIds.has(id))
  ) {
    return "invalid_input";
  }
  const count = trip.items.length + 1;
  return count > MAX_BILL_ITEMS || count * memberIds.size > MAX_BILL_SHARES
    ? "too_many_items"
    : null;
}

/** 扣這個網路的額度，rows 是這次寫入幾筆。額度不夠回傳 false。 */
async function takeChangeQuota(request: Request, rows: number): Promise<boolean> {
  const clientHash = hashClientNetwork(request);
  return !clientHash || takeRoomQuota(clientHash, rows);
}

/**
 * 新增花費。一定存不進去的先擋，不扣額度。同時有人操作時，最後仍由資料庫函式擋。
 */
export async function addTripItem(
  request: Request,
  room: Pick<RoomRecord, "id" | "status">,
  trip: TripDataRecord,
  item: TripItemBody,
): Promise<TripMutationResult | { ok: false; reason: "too_many_changes" }> {
  if (room.status === "closed") {
    return { ok: false, reason: "room_closed" };
  }
  const itemError = findNewItemError(trip, item);
  if (itemError) {
    return { ok: false, reason: itemError };
  }
  if (!(await takeChangeQuota(request, 1 + trip.members.length))) {
    return { ok: false, reason: "too_many_changes" };
  }
  return saveTripItem(room.id, null, item);
}

/**
 * 新增付款紀錄。一定存不進去的先擋，不扣額度。同時有人操作時，最後仍由資料庫函式擋。
 */
export async function addTripPayment(
  request: Request,
  room: Pick<RoomRecord, "id" | "status">,
  trip: TripDataRecord,
  actor: TripActor,
  payment: Omit<TripPaymentBody, "editorId">,
): Promise<TripMutationResult | { ok: false; reason: "too_many_changes" }> {
  if (room.status === "closed") {
    return { ok: false, reason: "room_closed" };
  }
  const memberIds = new Set(trip.members.map((member) => member.id.toLowerCase()));
  const fromId = payment.fromMemberId.toLowerCase();
  const toId = payment.toMemberId.toLowerCase();
  const actorId = actor.memberId?.toLowerCase();
  if (
    !memberIds.has(fromId) ||
    !memberIds.has(toId) ||
    (actorId !== undefined && !memberIds.has(actorId))
  ) {
    return { ok: false, reason: "invalid_input" };
  }
  if (!actor.isOwner && actorId !== fromId) {
    return { ok: false, reason: "forbidden" };
  }
  if (trip.payments.length >= MAX_TRIP_PAYMENTS) {
    return { ok: false, reason: "too_many_payments" };
  }
  if (!(await takeChangeQuota(request, 1))) {
    return { ok: false, reason: "too_many_changes" };
  }
  return saveTripPayment(room.id, null, actor, payment);
}

/**
 * 新增旅行成員。一定存不進去的先擋，不扣額度。同時有人操作時，最後仍由資料庫函式擋。
 */
export async function addTripMember(
  request: Request,
  room: Pick<RoomRecord, "id" | "status">,
  trip: TripDataRecord,
  name: string,
): Promise<TripMutationResult | { ok: false; reason: "too_many_changes" }> {
  if (room.status === "closed") {
    return { ok: false, reason: "room_closed" };
  }
  if (trip.members.some((member) => member.name === name)) {
    return { ok: false, reason: "duplicate_name" };
  }
  if (
    trip.members.length >= EXPECTED_TOTAL_MAX ||
    (trip.members.length + 1) * trip.items.length > MAX_BILL_SHARES
  ) {
    return { ok: false, reason: "too_many_members" };
  }
  if (!(await takeChangeQuota(request, 1 + trip.items.length))) {
    return { ok: false, reason: "too_many_changes" };
  }
  return createTripMember(room.id, name);
}

/** 讀出旅行房間並算好每個人的金額。資料對不上時不回傳算錯的數字。 */
export async function loadPublicTrip(
  roomId: string,
  isOwner = false,
): Promise<{ ok: true; trip: PublicTripDto } | DbErrorResult> {
  const res = await getTripByRoom(roomId);
  if (!res.ok) {
    return res;
  }
  try {
    return { ok: true, trip: buildPublicTripDto(res.trip, isOwner) };
  } catch {
    console.error("[trip:buildPublicTripDto] unexpected error");
    return { ok: false, reason: "internal_error" };
  }
}
