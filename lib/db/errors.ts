import type { DbMutationFailure } from "@/lib/db/types";

export interface HttpErrorDescriptor {
  status: number;
  error: string;
}

/** 只記操作和代碼，不記內容。 */
export function logDbError(operation: string, code: string | undefined): void {
  console.error(`[db:${operation}] error code=${code ?? "unknown"}`);
}

/** 依 PLANS.md 函式回傳與錯誤對照表，將 PostgreSQL 錯誤代碼轉為內部失敗原因。 */
export function mapPgErrorCode(code: string | undefined): DbMutationFailure {
  switch (code) {
    case "23502":
    case "23503":
    case "23514":
      return "invalid_input";
    case "23505":
      return "conflict";
    case "42501":
      return "forbidden";
    default:
      return "internal_error";
  }
}

/** 將投票、揭曉、認領、編輯與旅行花費資料庫函式回傳的狀態字串轉為內部失敗原因。 */
export function mapDbResultString(
  result: string,
): Exclude<
  DbMutationFailure,
  "invalid_input" | "unauthorized" | "conflict" | "amount_changed"
> | "ok" {
  switch (result) {
    case "ok":
    case "not_found":
    case "forbidden":
    case "already_voted":
    case "revealed":
    case "room_closed":
    case "full":
    case "not_enough":
    case "claim_locked":
    case "too_many_votes":
    case "question_locked":
    case "gone":
    case "stale":
    case "item_not_found":
    case "too_many_items":
    case "payment_not_found":
    case "too_many_payments":
    case "member_not_found":
    case "duplicate_name":
    case "too_many_members":
    case "payments_exist":
      return result;
    default:
      return "internal_error";
  }
}

/** 將內部失敗原因轉成 API 回應的 HTTP 狀態碼與對外錯誤訊息。 */
export function mapDbFailureToHttp(reason: DbMutationFailure): HttpErrorDescriptor {
  switch (reason) {
    case "not_found":
      return { status: 404, error: "not_found" };
    case "already_voted":
      return { status: 409, error: "already_voted" };
    case "revealed":
      return { status: 409, error: "revealed" };
    case "room_closed":
      return { status: 409, error: "room_closed" };
    case "full":
      return { status: 409, error: "full" };
    case "not_enough":
      return { status: 409, error: "not_enough" };
    case "item_not_found":
      return { status: 404, error: "item_not_found" };
    case "too_many_items":
      return { status: 409, error: "too_many_items" };
    case "payment_not_found":
      return { status: 404, error: "payment_not_found" };
    case "too_many_payments":
      return { status: 409, error: "too_many_payments" };
    case "member_not_found":
      return { status: 404, error: "member_not_found" };
    case "duplicate_name":
      return { status: 409, error: "duplicate_name" };
    case "too_many_members":
      return { status: 409, error: "too_many_members" };
    case "payments_exist":
      return { status: 409, error: "payments_exist" };
    case "claim_locked":
      return { status: 409, error: "claim_locked" };
    case "amount_changed":
      return { status: 409, error: "amount_changed" };
    case "too_many_votes":
      return { status: 409, error: "too_many_votes" };
    case "gone":
      return { status: 409, error: "gone" };
    case "question_locked":
      return { status: 409, error: "question_locked" };
    case "stale":
    case "conflict":
      return { status: 409, error: "conflict" };
    case "invalid_input":
      return { status: 400, error: "invalid_input" };
    case "unauthorized":
      return { status: 401, error: "unauthorized" };
    case "forbidden":
      return { status: 403, error: "forbidden" };
    default:
      return { status: 500, error: "internal_error" };
  }
}
