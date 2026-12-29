import type { SupabaseClient } from "@supabase/supabase-js";
import type { CreateRoomQuestionInput } from "@/lib/db/bill";
import { mapDbResultString, mapPgErrorCode } from "@/lib/db/errors";
import { getServiceRoleClient } from "@/lib/db/supabase";
import type { DbErrorResult, DbMutationFailure, SplitMode } from "@/lib/db/types";

export interface EditableQuestionRecord {
  id: string;
  requiredVotes: number;
}

export interface UpdateRoomInput {
  /** 讀帳單之前取得的指紋，寫入時不同就代表有人改過。 */
  fingerprint: string;
  name: string;
  expectedTotal: number;
  serviceFeePct: number;
  paymentBankCode: string | null;
  paymentAccount: string | null;
  members: Array<{ id?: string; name: string; roundUp?: boolean }>;
  payerIndex: number | null;
  items: Array<{
    id?: string;
    name: string;
    price: number;
    splitMode: SplitMode;
    weights: number[];
    claimable: boolean;
    quantity: number;
  }>;
  questions: Array<CreateRoomQuestionInput & { id?: string }>;
  /** 要取消「已收到」的成員。 */
  unpaidMemberIds: string[];
}

export type UpdateRoomResult = { ok: true } | { ok: false; reason: DbMutationFailure };

function fail(operation: string, code: string | undefined): DbErrorResult {
  console.error(`[db:${operation}] error code=${code ?? "unknown"}`);
  return { ok: false, reason: mapPgErrorCode(code) };
}

/** 建立編輯房間的資料層。未傳入 client 時使用伺服器 service role 連線。 */
export function createEditDb(client?: SupabaseClient) {
  const resolveClient = () => client ?? getServiceRoleClient();

  /** 房間名稱、預計人數和每題的門檻。只給房主編輯用，不能放進公開的回應。 */
  async function getRoomThresholds(
    roomId: string,
  ): Promise<
    | { ok: true; name: string; expectedTotal: number; questions: EditableQuestionRecord[] }
    | DbErrorResult
  > {
    const [roomRes, questionRes] = await Promise.all([
      resolveClient()
        .from("rooms")
        .select("name, expected_total")
        .eq("id", roomId)
        .maybeSingle<{ name: string; expected_total: number }>(),
      resolveClient()
        .from("questions")
        .select("id, required_votes")
        .eq("room_id", roomId)
        .returns<Array<{ id: string; required_votes: number }>>(),
    ]);
    if (roomRes.error) {
      return fail("getRoomThresholds.rooms", roomRes.error.code);
    }
    if (questionRes.error) {
      return fail("getRoomThresholds.questions", questionRes.error.code);
    }
    if (!roomRes.data) {
      return { ok: false, reason: "not_found" };
    }
    return {
      ok: true,
      name: roomRes.data.name,
      expectedTotal: roomRes.data.expected_total,
      questions: (questionRes.data ?? []).map((row) => ({
        id: row.id,
        requiredVotes: row.required_votes,
      })),
    };
  }

  async function getRoomFingerprint(
    roomId: string,
  ): Promise<{ ok: true; fingerprint: string } | DbErrorResult> {
    const { data, error } = await resolveClient().rpc("room_fingerprint", {
      p_room_id: roomId,
    });
    if (error) {
      return fail("room_fingerprint", error.code);
    }
    return { ok: true, fingerprint: String(data) };
  }

  /** 房主能編輯的內容的版本，認領、付款、投票不會改變它。 */
  async function getRoomEditVersion(
    roomId: string,
  ): Promise<{ ok: true; version: string } | DbErrorResult> {
    const { data, error } = await resolveClient().rpc("room_edit_version", {
      p_room_id: roomId,
    });
    if (error) {
      return fail("room_edit_version", error.code);
    }
    return { ok: true, version: String(data) };
  }

  /** 由資料庫函式在同一個交易裡檢查並寫入整間房。 */
  async function updateRoom(
    roomId: string,
    input: UpdateRoomInput,
  ): Promise<UpdateRoomResult> {
    const { data, error } = await resolveClient().rpc("update_room", {
      p_room_id: roomId,
      p_fingerprint: input.fingerprint,
      p_name: input.name,
      p_expected_total: input.expectedTotal,
      p_service_fee_pct: input.serviceFeePct,
      p_payment_bank_code: input.paymentBankCode,
      p_payment_account: input.paymentAccount,
      p_members: input.members.map((member) => ({
        id: member.id ?? null,
        name: member.name,
        round_up: Boolean(member.roundUp),
      })),
      p_payer_index: input.payerIndex,
      p_items: input.items.map((item) => ({
        id: item.id ?? null,
        name: item.name,
        price: item.price,
        split_mode: item.splitMode,
        weights: item.weights,
        claimable: item.claimable,
        quantity: item.quantity,
      })),
      p_questions: input.questions.map((question) => ({
        id: question.id ?? null,
        template_id: question.templateId ?? null,
        text: question.text ?? null,
        required_votes: question.requiredVotes ?? null,
        threshold_pct: question.thresholdPct ?? null,
      })),
      p_unpaid_ids: input.unpaidMemberIds,
    });
    if (error) {
      return fail("update_room", error.code);
    }
    const mapped = mapDbResultString(String(data));
    return mapped === "ok" ? { ok: true } : { ok: false, reason: mapped };
  }

  return { getRoomThresholds, getRoomFingerprint, getRoomEditVersion, updateRoom };
}

const defaultEditDb = createEditDb();

export const getRoomThresholds = defaultEditDb.getRoomThresholds;
export const getRoomFingerprint = defaultEditDb.getRoomFingerprint;
export const getRoomEditVersion = defaultEditDb.getRoomEditVersion;
export const updateRoom = defaultEditDb.updateRoom;
