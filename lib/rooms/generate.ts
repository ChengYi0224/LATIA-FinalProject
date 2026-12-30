import { randomBytes, randomInt } from "node:crypto";
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from "@/lib/rooms/code";

/** 產生 6 碼房間代碼，避開 I、L、O、0、1。 */
export function generateRoomCode(): string {
  let code = "";
  for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
    code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
  }
  return code;
}

function generateSecret(): string {
  return randomBytes(24).toString("base64url");
}

/** 產生房主金鑰（base64url 32 字元），僅於建房回應回傳一次。 */
export function generateOwnerKey(): string {
  return generateSecret();
}

/** 產生旅行成員的 AI 專用連結代號（base64url 32 字元），僅於產生當下回傳一次。 */
export function generateAiToken(): string {
  return generateSecret();
}
