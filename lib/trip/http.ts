import { takeRoomQuota } from "@/lib/db/bill";
import {
  getTripByRoom,
  saveTripItem,
  type TripDataRecord,
  type TripItemMutationResult,
} from "@/lib/db/trip";
import type { DbErrorResult, RoomRecord, SplitMode } from "@/lib/db/types";
import { hashClientNetwork } from "@/lib/rooms/quota";
import { calculateTrip, type TripTransfer } from "@/lib/trip/calculate";
import { MAX_BILL_ITEMS, MAX_BILL_SHARES, type TripItemBody } from "@/lib/validation/room";
import { dbErrorResponse, isForeignWrite, resolveRoom } from "@/lib/vote/http";

export interface PublicTripMemberDto {
  id: string;
  name: string;
  paid: number;
  share: number;
  balance: number;
}

export interface PublicTripItemDto {
  id: string;
  name: string;
  price: number;
  payerMemberId: string;
  editorMemberId: string | null;
  revision: number;
  splitMode: SplitMode;
  shares: Record<string, number>;
  weights: Record<string, number>;
}

export interface PublicTripDto {
  members: PublicTripMemberDto[];
  items: PublicTripItemDto[];
  total: number;
  transfers: TripTransfer[];
}

/** 將資料層的旅行資料轉換為含每人金額與結算的公開 DTO。 */
export function buildPublicTripDto(trip: TripDataRecord): PublicTripDto {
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
  );

  return {
    members: trip.members.map((member) => ({
      id: member.id,
      name: member.name,
      ...calc.memberTotals[member.id],
    })),
    items: trip.items.map((item) => ({
      id: item.id,
      name: item.name,
      price: item.price,
      payerMemberId: item.payerMemberId,
      editorMemberId: item.editorMemberId,
      revision: item.revision,
      splitMode: item.splitMode,
      shares: calc.itemShares[item.id],
      weights: item.weights,
    })),
    total: calc.total,
    transfers: calc.transfers,
  };
}

/** 改花費之前查房間。別的網站代送的不收，不是旅行房間的當成找不到。 */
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
  const memberIds = trip.members.map((member) => member.id);
  if (
    !memberIds.includes(item.payerId) ||
    !memberIds.includes(item.editorId) ||
    Object.keys(item.weights).length !== memberIds.length ||
    memberIds.some((id) => item.weights[id] === undefined)
  ) {
    return "invalid_input";
  }
  const count = trip.items.length + 1;
  return count > MAX_BILL_ITEMS || count * memberIds.length > MAX_BILL_SHARES
    ? "too_many_items"
    : null;
}

/**
 * 新增花費。一定存不進去的先擋，不扣額度。同時有人操作時，最後仍由資料庫函式擋。
 */
export async function addTripItem(
  request: Request,
  room: RoomRecord,
  trip: TripDataRecord,
  item: TripItemBody,
): Promise<TripItemMutationResult | { ok: false; reason: "too_many_changes" }> {
  if (room.status === "closed") {
    return { ok: false, reason: "room_closed" };
  }
  const itemError = findNewItemError(trip, item);
  if (itemError) {
    return { ok: false, reason: itemError };
  }
  const clientHash = hashClientNetwork(request);
  const rows = 1 + trip.members.length;
  if (clientHash && !(await takeRoomQuota(clientHash, rows))) {
    return { ok: false, reason: "too_many_changes" };
  }
  return saveTripItem(room.id, null, item);
}

/** 讀出旅行房間並算好每個人的金額。資料對不上時不回傳算錯的數字。 */
export async function loadPublicTrip(
  roomId: string,
): Promise<{ ok: true; trip: PublicTripDto } | DbErrorResult> {
  const res = await getTripByRoom(roomId);
  if (!res.ok) {
    return res;
  }
  try {
    return { ok: true, trip: buildPublicTripDto(res.trip) };
  } catch {
    console.error("[trip:buildPublicTripDto] unexpected error");
    return { ok: false, reason: "internal_error" };
  }
}
