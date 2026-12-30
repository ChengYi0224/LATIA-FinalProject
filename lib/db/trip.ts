import type { SupabaseClient } from "@supabase/supabase-js";
import type { CreateRoomResult } from "@/lib/db/bill";
import { logDbError, mapDbResultString, mapPgErrorCode } from "@/lib/db/errors";
import { getServiceRoleClient } from "@/lib/db/supabase";
import type {
  DbErrorResult,
  DbMutationFailure,
  SplitMode,
  TripSettlementMethod,
} from "@/lib/db/types";
import type {
  PaymentInfo,
  TripItemBody,
  TripPaymentBody,
  UpdateTripMemberBody,
} from "@/lib/validation/room";
import type { Sha256Hex } from "@/lib/vote/crypto";

export interface TripDataRecord {
  settlementMethod: TripSettlementMethod;
  members: Array<{ id: string; name: string; isActive: boolean; payment: PaymentInfo | null }>;
  items: Array<{
    id: string;
    name: string;
    price: number;
    splitMode: SplitMode;
    payerMemberId: string;
    /** 最後編輯的人。 */
    editorMemberId: string | null;
    /** 每改一次加 1，儲存時要和現在的一樣。 */
    revision: number;
    /** {成員 id: 份數}，全部的人都有。 */
    weights: Record<string, number>;
  }>;
  payments: Array<{
    id: string;
    fromMemberId: string;
    toMemberId: string;
    amount: number;
    editorMemberId: string | null;
    revision: number;
  }>;
}

/** 資料庫函式 get_trip 回傳的內容。 */
interface TripPayload {
  settlement_method?: TripSettlementMethod;
  members: Array<{
    id: string;
    name: string;
    is_active?: boolean;
    payment_bank_code?: string | null;
    payment_account?: string | null;
  }>;
  items: Array<{
    id: string;
    name: string;
    price: number;
    split_mode: SplitMode;
    payer_member_id: string;
    editor_member_id: string | null;
    revision: number;
    weights: Record<string, number>;
  }>;
  payments: Array<{
    id: string;
    from_member_id: string;
    to_member_id: string;
    amount: number;
    editor_member_id: string | null;
    revision: number;
  }>;
}

export type TripQueryResult = { ok: true; trip: TripDataRecord } | DbErrorResult;

export type TripMutationResult =
  | { ok: true; id: string }
  | { ok: false; reason: DbMutationFailure };

/** 執行付款或收款帳號操作的人。房主帶正確 x-owner-key 時 isOwner 為 true。 */
export interface TripActor {
  isOwner: boolean;
  memberId: string | null;
}

export type TripMemberUpdateResult =
  | { ok: true; member: { id: string; name: string; isActive: boolean } }
  | { ok: false; reason: DbMutationFailure };

export type TripSettlementMutationResult =
  | { ok: true; settlementMethod: TripSettlementMethod }
  | { ok: false; reason: DbMutationFailure };

export interface CreateTripRoomInput {
  code: string;
  name: string;
  ownerKeyHash: Sha256Hex;
  memberNames: string[];
}

/** 要改或要刪的花費或付款紀錄，和打開時的版本。 */
export interface TripRecordRef {
  id: string;
  revision: number;
}

export interface TripDb {
  createTripRoom(input: CreateTripRoomInput): Promise<CreateRoomResult>;
  getTripByRoom(roomId: string): Promise<TripQueryResult>;
  /** current 為 null 時新增，否則整筆換成新的內容。版本和現在不同就不寫入。 */
  saveTripItem(
    roomId: string,
    current: TripRecordRef | null,
    item: TripItemBody,
  ): Promise<TripMutationResult>;
  deleteTripItem(roomId: string, current: TripRecordRef): Promise<TripMutationResult>;
  /** current 為 null 時新增一筆付款紀錄，否則依版本檢查後修改。 */
  saveTripPayment(
    roomId: string,
    current: TripRecordRef | null,
    actor: TripActor,
    payment: Omit<TripPaymentBody, "editorId">,
  ): Promise<TripMutationResult>;
  deleteTripPayment(
    roomId: string,
    current: TripRecordRef,
    actor: TripActor,
  ): Promise<TripMutationResult>;
  /** 設定或清除成員的收款帳號，next 為 null 代表清除。previous 是打開當下的帳號，和現在不同就不寫入。 */
  setTripMemberAccount(
    roomId: string,
    memberId: string,
    actor: TripActor,
    next: PaymentInfo | null,
    previous: PaymentInfo | null,
  ): Promise<TripMutationResult>;
  createTripMember(roomId: string, name: string): Promise<TripMutationResult>;
  updateTripMember(
    roomId: string,
    memberId: string,
    patch: UpdateTripMemberBody,
  ): Promise<TripMemberUpdateResult>;
  setTripSettlementMethod(
    roomId: string,
    method: TripSettlementMethod,
    confirmed: boolean,
  ): Promise<TripSettlementMutationResult>;
}

function isSettlementMethod(value: unknown): value is TripSettlementMethod {
  return value === "net" || value === "direct";
}

/** 建立旅行房間資料層實例。未傳入 client 時使用伺服器 service role 連線。 */
export function createTripDb(client?: SupabaseClient): TripDb {
  const resolveClient = () => client ?? getServiceRoleClient();

  async function createTripRoom(input: CreateTripRoomInput): Promise<CreateRoomResult> {
    const { data, error } = await resolveClient().rpc("create_trip_room", {
      p_code: input.code,
      p_name: input.name,
      p_owner_key_hash: input.ownerKeyHash,
      p_member_names: input.memberNames,
    });
    if (error) {
      if (error.code === "23505") {
        return { ok: false, reason: "code_conflict" };
      }
      logDbError("createTripRoom", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }
    const payload = data as { id?: unknown; code?: unknown } | null;
    if (typeof payload?.id !== "string" || typeof payload.code !== "string") {
      return { ok: false, reason: "internal_error" };
    }
    return { ok: true, id: payload.id, code: payload.code };
  }

  async function getTripByRoom(roomId: string): Promise<TripQueryResult> {
    const { data, error } = await resolveClient().rpc("get_trip", { p_room_id: roomId });
    if (error) {
      logDbError("getTripByRoom", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }
    const payload = data as TripPayload | null;
    if (!payload) {
      return { ok: false, reason: "not_found" };
    }
    return {
      ok: true,
      trip: {
        // 舊的資料庫函式沒有這一欄，當成互相抵銷
        settlementMethod: payload.settlement_method ?? "net",
        members: payload.members.map((row) => ({
          id: row.id,
          name: row.name,
          // 舊的資料庫函式沒有這一欄，當成沒停用
          isActive: row.is_active ?? true,
          payment:
            // 舊的資料庫函式沒有這兩欄，也當成沒填
            row.payment_bank_code && row.payment_account
              ? { bankCode: row.payment_bank_code, account: row.payment_account }
              : null,
        })),
        items: payload.items.map((row) => ({
          id: row.id,
          name: row.name,
          price: row.price,
          splitMode: row.split_mode,
          payerMemberId: row.payer_member_id,
          editorMemberId: row.editor_member_id,
          revision: row.revision,
          weights: row.weights,
        })),
        payments: (payload.payments ?? []).map((row) => ({
          id: row.id,
          fromMemberId: row.from_member_id,
          toMemberId: row.to_member_id,
          amount: row.amount,
          editorMemberId: row.editor_member_id,
          revision: row.revision,
        })),
      },
    };
  }

  async function mutateTrip(
    fn:
      | "save_trip_item"
      | "delete_trip_item"
      | "save_trip_payment"
      | "delete_trip_payment"
      | "set_trip_member_account"
      | "add_trip_member",
    params: Record<string, unknown>,
  ): Promise<TripMutationResult> {
    const { data, error } = await resolveClient().rpc(fn, params);
    if (error) {
      logDbError(fn, error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }
    const payload = data as { status?: unknown; id?: unknown } | null;
    const status = mapDbResultString(String(payload?.status));
    if (status !== "ok") {
      return { ok: false, reason: status };
    }
    return typeof payload?.id === "string"
      ? { ok: true, id: payload.id }
      : { ok: false, reason: "internal_error" };
  }

  async function updateTripMember(
    roomId: string,
    memberId: string,
    patch: UpdateTripMemberBody,
  ): Promise<TripMemberUpdateResult> {
    const { data, error } = await resolveClient().rpc("update_trip_member", {
      p_room_id: roomId,
      p_member_id: memberId,
      p_name: patch.name ?? null,
      p_is_active: patch.isActive ?? null,
    });
    if (error) {
      logDbError("update_trip_member", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }
    const payload = data as {
      status?: unknown;
      id?: unknown;
      name?: unknown;
      is_active?: unknown;
    } | null;
    const status = mapDbResultString(String(payload?.status));
    if (status !== "ok") {
      return { ok: false, reason: status };
    }
    if (
      typeof payload?.id !== "string" ||
      typeof payload.name !== "string" ||
      typeof payload.is_active !== "boolean"
    ) {
      return { ok: false, reason: "internal_error" };
    }
    return {
      ok: true,
      member: { id: payload.id, name: payload.name, isActive: payload.is_active },
    };
  }

  async function setTripSettlementMethod(
    roomId: string,
    method: TripSettlementMethod,
    confirmed: boolean,
  ): Promise<TripSettlementMutationResult> {
    const { data, error } = await resolveClient().rpc("set_trip_settlement_method", {
      p_room_id: roomId,
      p_method: method,
      p_confirmed: confirmed,
    });
    if (error) {
      logDbError("set_trip_settlement_method", error.code);
      return { ok: false, reason: mapPgErrorCode(error.code) };
    }
    const payload = data as { status?: unknown; settlement_method?: unknown } | null;
    const status = mapDbResultString(String(payload?.status));
    if (status !== "ok") {
      return { ok: false, reason: status };
    }
    return isSettlementMethod(payload?.settlement_method)
      ? { ok: true, settlementMethod: payload.settlement_method }
      : { ok: false, reason: "internal_error" };
  }

  return {
    createTripRoom,
    getTripByRoom,
    saveTripItem: (roomId, current, item) =>
      mutateTrip("save_trip_item", {
        p_room_id: roomId,
        p_item_id: current?.id ?? null,
        p_revision: current?.revision ?? null,
        p_editor_member_id: item.editorId,
        p_name: item.name,
        p_price: item.price,
        p_payer_member_id: item.payerId,
        p_split_mode: item.splitMode,
        p_weights: item.weights,
      }),
    deleteTripItem: (roomId, current) =>
      mutateTrip("delete_trip_item", {
        p_room_id: roomId,
        p_item_id: current.id,
        p_revision: current.revision,
      }),
    saveTripPayment: (roomId, current, actor, payment) =>
      mutateTrip("save_trip_payment", {
        p_room_id: roomId,
        p_payment_id: current?.id ?? null,
        p_revision: current?.revision ?? null,
        p_is_owner: actor.isOwner,
        p_actor_member_id: actor.memberId,
        p_from_member_id: payment.fromMemberId,
        p_to_member_id: payment.toMemberId,
        p_amount: payment.amount,
      }),
    deleteTripPayment: (roomId, current, actor) =>
      mutateTrip("delete_trip_payment", {
        p_room_id: roomId,
        p_payment_id: current.id,
        p_revision: current.revision,
        p_is_owner: actor.isOwner,
        p_actor_member_id: actor.memberId,
      }),
    setTripMemberAccount: (roomId, memberId, actor, next, previous) =>
      mutateTrip("set_trip_member_account", {
        p_room_id: roomId,
        p_member_id: memberId,
        p_is_owner: actor.isOwner,
        p_actor_member_id: actor.memberId,
        p_bank_code: next?.bankCode ?? null,
        p_account: next?.account ?? null,
        p_previous_bank_code: previous?.bankCode ?? null,
        p_previous_account: previous?.account ?? null,
      }),
    createTripMember: (roomId, name) =>
      mutateTrip("add_trip_member", { p_room_id: roomId, p_name: name }),
    updateTripMember,
    setTripSettlementMethod,
  };
}

const defaultTripDb = createTripDb();

export const createTripRoom = defaultTripDb.createTripRoom;
export const getTripByRoom = defaultTripDb.getTripByRoom;
export const saveTripItem = defaultTripDb.saveTripItem;
export const deleteTripItem = defaultTripDb.deleteTripItem;
export const saveTripPayment = defaultTripDb.saveTripPayment;
export const deleteTripPayment = defaultTripDb.deleteTripPayment;
export const setTripMemberAccount = defaultTripDb.setTripMemberAccount;
export const createTripMember = defaultTripDb.createTripMember;
export const updateTripMember = defaultTripDb.updateTripMember;
export const setTripSettlementMethod = defaultTripDb.setTripSettlementMethod;
