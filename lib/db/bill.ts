import type { SupabaseClient } from "@supabase/supabase-js";
import { mapDbResultString, mapPgErrorCode } from "@/lib/db/errors";
import { getServiceRoleClient } from "@/lib/db/supabase";
import type {
  DbErrorResult,
  DbMutationFailure,
  RoomStatus,
  RoomType,
  SplitMode,
} from "@/lib/db/types";
import type { Sha256Hex } from "@/lib/vote/crypto";

export interface MemberRecord {
  id: string;
  roomId: string;
  name: string;
  roundUp: boolean;
  paidAt: string | null;
}

export interface ItemShareRecord {
  itemId: string;
  memberId: string;
  weight: number;
}

export interface ItemRecord {
  id: string;
  roomId: string;
  name: string;
  price: number;
  splitMode: SplitMode;
  sortOrder: number;
  claimable: boolean;
  quantity: number;
}

export interface BillDataRecord {
  serviceFeePct: number;
  paymentBankCode: string | null;
  paymentAccount: string | null;
  payerMemberId: string | null;
  members: MemberRecord[];
  items: ItemRecord[];
  shares: ItemShareRecord[];
}

export type BillQueryResult =
  | { ok: true; bill: BillDataRecord }
  | DbErrorResult;

export type CloseRoomResult =
  | { ok: true; status: "closed"; closedAt: string | null }
  | { ok: false; reason: DbMutationFailure };

export type UpdateMemberPaidResult =
  | { ok: true; member: MemberRecord }
  | { ok: false; reason: DbMutationFailure };

export type MarkMemberPaidResult =
  | { ok: true; paidAt: string }
  | { ok: false; reason: DbMutationFailure | "stale" };

/** 認領某個品項幾個。 */
export interface ItemClaim {
  itemId: string;
  count: number;
}

export type ClaimItemsResult =
  | { ok: true }
  | { ok: false; reason: DbMutationFailure };

export interface CreateRoomQuestionInput {
  templateId?: string | null;
  text?: string;
  requiredVotes?: number;
  thresholdPct?: number;
}

export interface CreateRoomInput {
  code: string;
  name: string;
  type: RoomType;
  expectedTotal: number;
  ownerKeyHash: Sha256Hex;
  serviceFeePct: number;
  paymentBankCode: string | null;
  paymentAccount: string | null;
  members: Array<{ name: string; roundUp?: boolean }>;
  payerIndex: number | null;
  items: Array<{
    name: string;
    price: number;
    splitMode: SplitMode;
    weights: number[];
    claimable?: boolean;
    quantity?: number;
  }>;
  questions: CreateRoomQuestionInput[];
}

export type CreateRoomResult =
  | { ok: true; id: string; code: string }
  | { ok: false; reason: DbMutationFailure | "code_conflict" };

export interface BillDb {
  createRoom(input: CreateRoomInput): Promise<CreateRoomResult>;
  takeRoomQuota(clientHash: string, rows: number): Promise<boolean>;
  getBillByRoom(roomId: string): Promise<BillQueryResult>;
  closeRoom(roomId: string): Promise<CloseRoomResult>;
  setMemberPaid(
    roomId: string,
    memberId: string,
    paid: boolean,
  ): Promise<UpdateMemberPaidResult>;
  getBillFingerprint(
    roomId: string,
  ): Promise<{ ok: true; fingerprint: string } | DbErrorResult>;
  markMemberPaid(
    roomId: string,
    memberId: string,
    fingerprint: string,
  ): Promise<MarkMemberPaidResult>;
  claimItems(
    roomId: string,
    memberId: string,
    claims: ItemClaim[],
  ): Promise<ClaimItemsResult>;
}

interface RoomBillRow {
  service_fee_pct: number | string;
  payment_bank_code: string | null;
  payment_account: string | null;
  payer_member_id: string | null;
}

interface MemberRow {
  id: string;
  room_id: string;
  name: string;
  round_up?: boolean;
  paid_at: string | null;
}

interface ItemRow {
  id: string;
  room_id: string;
  name: string;
  price: number;
  split_mode: SplitMode;
  sort_order: number;
  claimable: boolean;
  quantity: number;
}

interface ItemShareRow {
  item_id: string;
  member_id: string;
  weight: number;
}

interface RoomStatusRow {
  status: RoomStatus;
  closed_at: string | null;
}

function logDbError(operation: string, code: string | undefined): void {
  console.error(`[db:${operation}] error code=${code ?? "unknown"}`);
}

function toMemberRecord(row: MemberRow): MemberRecord {
  return {
    id: row.id,
    roomId: row.room_id,
    name: row.name,
    roundUp: Boolean(row.round_up),
    paidAt: row.paid_at,
  };
}

function toItemRecord(row: ItemRow): ItemRecord {
  return {
    id: row.id,
    roomId: row.room_id,
    name: row.name,
    price: row.price,
    splitMode: row.split_mode,
    sortOrder: row.sort_order,
    claimable: Boolean(row.claimable),
    quantity: row.quantity,
  };
}

interface CreateRoomRpcPayload {
  id?: unknown;
  code?: unknown;
}

/** 建立分帳資料層實例。未傳入 client 時使用伺服器 service role 連線。 */
export function createBillDb(client?: SupabaseClient): BillDb {
  const resolveClient = () => client ?? getServiceRoleClient();

  async function createRoom(input: CreateRoomInput): Promise<CreateRoomResult> {
    const { data, error } = await resolveClient().rpc("create_room", {
      p_code: input.code,
      p_name: input.name,
      p_type: input.type,
      p_expected_total: input.expectedTotal,
      p_owner_key_hash: input.ownerKeyHash,
      p_service_fee_pct: input.serviceFeePct,
      p_payment_bank_code: input.paymentBankCode,
      p_payment_account: input.paymentAccount,
      p_members: input.members.map((member) => ({
        name: member.name,
        round_up: Boolean(member.roundUp),
      })),
      p_payer_index: input.payerIndex,
      p_items: input.items.map((item) => ({
        name: item.name,
        price: item.price,
        split_mode: item.splitMode,
        weights: item.weights,
        claimable: Boolean(item.claimable),
        quantity: item.quantity ?? 1,
      })),
      p_questions: input.questions.map((question) => ({
        template_id: question.templateId ?? null,
        text: question.text ?? null,
        required_votes: question.requiredVotes ?? null,
        threshold_pct: question.thresholdPct ?? null,
      })),
    });

    if (error) {
      if (error.code === "23505") {
        return { ok: false, reason: "code_conflict" };
      }
      logDbError("createRoom", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }

    if (!data || typeof data !== "object") {
      return { ok: false, reason: "internal_error" };
    }

    const payload = data as CreateRoomRpcPayload;
    if (typeof payload.id !== "string" || typeof payload.code !== "string") {
      return { ok: false, reason: "internal_error" };
    }

    return { ok: true, id: payload.id, code: payload.code };
  }

  /** 扣掉這個網路這小時的建房額度，超過回傳 false。查不到額度時照常建房。 */
  async function takeRoomQuota(clientHash: string, rows: number): Promise<boolean> {
    const { data, error } = await resolveClient().rpc("take_room_quota", {
      p_client_hash: clientHash,
      p_rows: rows,
    });
    if (error) {
      logDbError("takeRoomQuota", error.code);
      return true;
    }
    return data !== false;
  }

  async function getBillByRoom(roomId: string): Promise<BillQueryResult> {
    const supabase = resolveClient();

    const [roomResult, memberResult, itemResult] = await Promise.all([
      supabase
        .from("rooms")
        .select("service_fee_pct, payment_bank_code, payment_account, payer_member_id")
        .eq("id", roomId)
        .maybeSingle<RoomBillRow>(),
      supabase
        .from("members")
        .select("id, room_id, name, round_up, paid_at")
        .eq("room_id", roomId)
        .order("id", { ascending: true })
        .returns<MemberRow[]>(),
      supabase
        .from("items")
        .select("id, room_id, name, price, split_mode, sort_order, claimable, quantity")
        .eq("room_id", roomId)
        .order("sort_order", { ascending: true })
        .returns<ItemRow[]>(),
    ]);

    if (roomResult.error) {
      logDbError("getBillByRoom.rooms", roomResult.error.code);
      return { ok: false, reason: mapPgErrorCode(roomResult.error.code) };
    }
    if (!roomResult.data) {
      return { ok: false, reason: "not_found" };
    }

    if (memberResult.error) {
      logDbError("getBillByRoom.members", memberResult.error.code);
      return { ok: false, reason: mapPgErrorCode(memberResult.error.code) };
    }
    const members = (memberResult.data ?? []).map(toMemberRecord);
    if (members.length === 0) {
      return { ok: false, reason: "not_found" };
    }

    if (itemResult.error) {
      logDbError("getBillByRoom.items", itemResult.error.code);
      return { ok: false, reason: mapPgErrorCode(itemResult.error.code) };
    }

    const roomRow = roomResult.data;
    const items = (itemResult.data ?? []).map(toItemRecord);
    let shares: ItemShareRecord[] = [];

    if (items.length > 0) {
      const { data: shareRows, error: shareError } = await supabase
        .from("item_shares")
        .select("item_id, member_id, weight")
        .in(
          "item_id",
          items.map((item) => item.id),
        )
        .returns<ItemShareRow[]>();

      if (shareError) {
        logDbError("getBillByRoom.item_shares", shareError.code);
        return { ok: false, reason: mapPgErrorCode(shareError.code) };
      }

      shares = (shareRows ?? []).map((row) => ({
        itemId: row.item_id,
        memberId: row.member_id,
        weight: row.weight,
      }));

      // 建房時每個品項都會存下每個人的份數。少了就是沒讀完整，不能拿來算錢
      if (shares.length !== items.length * members.length) {
        logDbError("getBillByRoom.item_shares", "incomplete");
        return { ok: false, reason: "internal_error" };
      }
    }

    const serviceFeePct = Number(roomRow.service_fee_pct);
    if (!Number.isFinite(serviceFeePct)) {
      return { ok: false, reason: "internal_error" };
    }

    return {
      ok: true,
      bill: {
        serviceFeePct,
        paymentBankCode: roomRow.payment_bank_code,
        paymentAccount: roomRow.payment_account,
        payerMemberId: roomRow.payer_member_id,
        members,
        items,
        shares,
      },
    };
  }

  async function closeRoom(roomId: string): Promise<CloseRoomResult> {
    const supabase = resolveClient();
    const { data, error } = await supabase
      .from("rooms")
      .update({ status: "closed", closed_at: new Date().toISOString() })
      .eq("id", roomId)
      .eq("status", "open")
      .select("status, closed_at")
      .maybeSingle<RoomStatusRow>();

    if (error) {
      logDbError("closeRoom", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }

    if (data) {
      return { ok: true, status: "closed", closedAt: data.closed_at };
    }

    // 房間可能已經關閉，查詢既有狀態以保持等冪且不覆蓋 closed_at
    const { data: existing, error: readError } = await supabase
      .from("rooms")
      .select("status, closed_at")
      .eq("id", roomId)
      .maybeSingle<RoomStatusRow>();

    if (readError) {
      logDbError("closeRoom.readExisting", readError.code);
      return { ok: false, reason: mapPgErrorCode(readError.code) };
    }

    if (!existing) {
      return { ok: false, reason: "not_found" };
    }

    if (existing.status !== "closed") {
      return { ok: false, reason: "internal_error" };
    }

    return { ok: true, status: "closed", closedAt: existing.closed_at };
  }

  async function setMemberPaid(
    roomId: string,
    memberId: string,
    paid: boolean,
  ): Promise<UpdateMemberPaidResult> {
    const { data, error } = await resolveClient()
      .from("members")
      .update({ paid_at: paid ? new Date().toISOString() : null })
      .eq("id", memberId)
      .eq("room_id", roomId)
      .select("id, room_id, name, round_up, paid_at")
      .maybeSingle<MemberRow>();

    if (error) {
      logDbError("setMemberPaid", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }

    if (!data) {
      return { ok: false, reason: "not_found" };
    }

    return { ok: true, member: toMemberRecord(data) };
  }

  /** 決定每個人金額的內容的指紋。要在讀帳單之前拿。 */
  async function getBillFingerprint(
    roomId: string,
  ): Promise<{ ok: true; fingerprint: string } | DbErrorResult> {
    const { data, error } = await resolveClient().rpc("bill_fingerprint", {
      p_room_id: roomId,
    });
    if (error) {
      logDbError("bill_fingerprint", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }
    return { ok: true, fingerprint: String(data) };
  }

  /** 勾「已收到」。拿指紋之後帳單有變動就回 stale，不寫入。 */
  async function markMemberPaid(
    roomId: string,
    memberId: string,
    fingerprint: string,
  ): Promise<MarkMemberPaidResult> {
    const { data, error } = await resolveClient().rpc("mark_member_paid", {
      p_room_id: roomId,
      p_member_id: memberId,
      p_fingerprint: fingerprint,
    });
    if (error) {
      logDbError("mark_member_paid", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }
    const result = data as { status: string; paid_at?: string };
    if (result.status === "ok" && result.paid_at) {
      return { ok: true, paidAt: result.paid_at };
    }
    return {
      ok: false,
      reason:
        result.status === "stale" || result.status === "not_found"
          ? result.status
          : "internal_error",
    };
  }

  /** 改這個成員在這些品項各認領幾個，沒列出來的不變。由資料庫函式一次檢查完再寫入。 */
  async function claimItems(
    roomId: string,
    memberId: string,
    claims: ItemClaim[],
  ): Promise<ClaimItemsResult> {
    const { data, error } = await resolveClient().rpc("claim_items", {
      p_room_id: roomId,
      p_member_id: memberId,
      p_item_ids: claims.map((claim) => claim.itemId),
      p_counts: claims.map((claim) => claim.count),
    });

    if (error) {
      logDbError("claim_items", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }

    const mapped = mapDbResultString(String(data));
    return mapped === "ok" ? { ok: true } : { ok: false, reason: mapped };
  }

  return {
    createRoom,
    takeRoomQuota,
    getBillByRoom,
    closeRoom,
    setMemberPaid,
    getBillFingerprint,
    markMemberPaid,
    claimItems,
  };
}

const defaultBillDb = createBillDb();

export const createRoom = defaultBillDb.createRoom;
export const takeRoomQuota = defaultBillDb.takeRoomQuota;
export const getBillByRoom = defaultBillDb.getBillByRoom;
export const closeRoom = defaultBillDb.closeRoom;
export const setMemberPaid = defaultBillDb.setMemberPaid;
export const getBillFingerprint = defaultBillDb.getBillFingerprint;
export const markMemberPaid = defaultBillDb.markMemberPaid;
export const claimItems = defaultBillDb.claimItems;
