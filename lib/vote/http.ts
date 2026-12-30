import { mapDbFailureToHttp } from "@/lib/db/errors";
import type { DbMutationFailure, RoomRecord } from "@/lib/db/types";
import { getRoomByCode } from "@/lib/db/vote";
import { isValidRoomCode, normalizeRoomCode } from "@/lib/rooms/code";
import { isNonEmptyOwnerKey, isValidVoteToken } from "@/lib/validation/vote";
import {
  hashVoteToken,
  verifyOwnerKey,
  type Sha256Hex,
} from "@/lib/vote/crypto";

export const VOTE_TOKEN_HEADER = "x-vote-token";
export const OWNER_KEY_HEADER = "x-owner-key";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
};

/** 建立不快取的 JSON 回應。 */
export function jsonResponse(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: NO_STORE_HEADERS,
  });
}

export function dbErrorResponse(reason: DbMutationFailure): Response {
  const { status, error } = mapDbFailureToHttp(reason);
  return jsonResponse({ error }, status);
}

/** 取得目前請求的 origin，並只接受 http 或 https。 */
export function requestOrigin(request: Request): string {
  const url = new URL(request.url);
  const host = request.headers.get("host") ?? url.host;
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const protocol =
    forwardedProto === "http" || forwardedProto === "https"
      ? forwardedProto
      : url.protocol.slice(0, -1);
  try {
    return new URL(`${protocol}://${host}`).origin;
  } catch {
    return url.origin;
  }
}

/**
 * 判斷是不是別的網站代替使用者送出的寫入請求。
 * 登入 cookie 是 SameSite=Lax，同網域底下其他子網域的網頁送出時仍會帶上，所以要另外擋。
 */
export function isForeignWrite(request: Request): boolean {
  if (request.method === "GET" || request.method === "HEAD") {
    return false;
  }
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite !== null) {
    return fetchSite !== "same-origin";
  }
  // 舊瀏覽器沒有 Sec-Fetch-Site，改比對 Origin。兩個都沒有就不是瀏覽器送的
  const origin = request.headers.get("origin");
  if (origin === null) {
    return false;
  }
  return origin !== requestOrigin(request);
}

/** 讀取選填的投票代號並回傳 SHA-256 雜湊；未帶回傳 null，格式錯誤回 400。 */
export function readOptionalVoteTokenHash(
  request: Request,
): { ok: true; tokenHash: Sha256Hex | null } | { ok: false; response: Response } {
  const rawToken = request.headers.get(VOTE_TOKEN_HEADER);
  if (rawToken === null) {
    return { ok: true, tokenHash: null };
  }
  if (!isValidVoteToken(rawToken)) {
    return {
      ok: false,
      response: jsonResponse({ error: "invalid_vote_token" }, 400),
    };
  }
  return { ok: true, tokenHash: hashVoteToken(rawToken) };
}

/** 讀取必填的投票代號並回傳 SHA-256 雜湊；缺失或格式錯誤回 400。 */
export function readRequiredVoteTokenHash(
  request: Request,
): { ok: true; tokenHash: Sha256Hex } | { ok: false; response: Response } {
  const tokenCheck = readOptionalVoteTokenHash(request);
  if (!tokenCheck.ok) {
    return tokenCheck;
  }
  if (tokenCheck.tokenHash === null) {
    return {
      ok: false,
      response: jsonResponse({ error: "invalid_vote_token" }, 400),
    };
  }
  return { ok: true, tokenHash: tokenCheck.tokenHash };
}

/** 將房間代碼正規化並查詢房間；格式不合法或不存在都回 404。 */
export async function resolveRoom(
  rawCode: string,
): Promise<{ ok: true; room: RoomRecord } | { ok: false; response: Response }> {
  const code = normalizeRoomCode(rawCode);
  if (!isValidRoomCode(code)) {
    return { ok: false, response: jsonResponse({ error: "not_found" }, 404) };
  }

  const roomRes = await getRoomByCode(code);
  if (!roomRes.ok) {
    return { ok: false, response: dbErrorResponse(roomRes.reason) };
  }
  if (!roomRes.room) {
    return { ok: false, response: jsonResponse({ error: "not_found" }, 404) };
  }

  return { ok: true, room: roomRes.room };
}

/** 驗證房主金鑰與房間。未帶金鑰或金鑰錯誤回 403，房間不存在回 404。 */
export async function resolveAuthorizedRoom(
  request: Request,
  rawCode: string,
): Promise<{ ok: true; room: RoomRecord } | { ok: false; response: Response }> {
  const ownerKey = request.headers.get(OWNER_KEY_HEADER);
  if (!isNonEmptyOwnerKey(ownerKey)) {
    return { ok: false, response: jsonResponse({ error: "forbidden" }, 403) };
  }

  const roomCheck = await resolveRoom(rawCode);
  if (!roomCheck.ok) {
    return roomCheck;
  }

  if (!verifyOwnerKey(ownerKey, roomCheck.room.ownerKeyHash)) {
    return { ok: false, response: jsonResponse({ error: "forbidden" }, 403) };
  }

  return roomCheck;
}

/** 組成公開的房間基本資訊，不含房主金鑰雜湊與預計人數。 */
export function toPublicRoomDto(room: RoomRecord) {
  return {
    code: room.code,
    name: room.name,
    type: room.type,
    status: room.status,
  };
}
