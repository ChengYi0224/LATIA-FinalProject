/** 房間代碼：6 碼，去掉容易混淆的 I、L、O、0、1。 */
export const ROOM_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const ROOM_CODE_LENGTH = 6;

const ROOM_CODE_PATTERN = /^[A-HJKMNP-Z2-9]{6}$/;

/** 使用者輸入的代碼：轉大寫、去掉空白。 */
export function normalizeRoomCode(input: string): string {
  return input.replace(/\s+/g, "").toUpperCase();
}

export function isValidRoomCode(code: string): boolean {
  return ROOM_CODE_PATTERN.test(code);
}
