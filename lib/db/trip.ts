import type { SupabaseClient } from "@supabase/supabase-js";
import type { CreateRoomResult } from "@/lib/db/bill";
import { logDbError, mapDbResultString, mapPgErrorCode } from "@/lib/db/errors";
import { getServiceRoleClient } from "@/lib/db/supabase";
import type { DbErrorResult, DbMutationFailure, SplitMode } from "@/lib/db/types";
import type { TripItemBody } from "@/lib/validation/room";
import type { Sha256Hex } from "@/lib/vote/crypto";

export interface TripDataRecord {
  members: Array<{ id: string; name: string }>;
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
}

/** 資料庫函式 get_trip 回傳的內容。 */
interface TripPayload {
  members: Array<{ id: string; name: string }>;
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
}

export type TripQueryResult = { ok: true; trip: TripDataRecord } | DbErrorResult;

export type TripItemMutationResult =
  | { ok: true; id: string }
  | { ok: false; reason: DbMutationFailure };

export interface CreateTripRoomInput {
  code: string;
  name: string;
  ownerKeyHash: Sha256Hex;
  memberNames: string[];
}

/** 要改或要刪的花費，和打開時的版本。 */
export interface TripItemRef {
  id: string;
  revision: number;
}

export interface TripDb {
  createTripRoom(input: CreateTripRoomInput): Promise<CreateRoomResult>;
  getTripByRoom(roomId: string): Promise<TripQueryResult>;
  /** current 為 null 時新增，否則整筆換成新的內容。版本和現在不同就不寫入。 */
  saveTripItem(
    roomId: string,
    current: TripItemRef | null,
    item: TripItemBody,
  ): Promise<TripItemMutationResult>;
  deleteTripItem(roomId: string, current: TripItemRef): Promise<TripItemMutationResult>;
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
        members: payload.members.map((row) => ({ id: row.id, name: row.name })),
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
      },
    };
  }

  async function mutateItem(
    fn: "save_trip_item" | "delete_trip_item",
    params: Record<string, unknown>,
  ): Promise<TripItemMutationResult> {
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

  return {
    createTripRoom,
    getTripByRoom,
    saveTripItem: (roomId, current, item) =>
      mutateItem("save_trip_item", {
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
      mutateItem("delete_trip_item", {
        p_room_id: roomId,
        p_item_id: current.id,
        p_revision: current.revision,
      }),
  };
}

const defaultTripDb = createTripDb();

export const createTripRoom = defaultTripDb.createTripRoom;
export const getTripByRoom = defaultTripDb.getTripByRoom;
export const saveTripItem = defaultTripDb.saveTripItem;
export const deleteTripItem = defaultTripDb.deleteTripItem;
