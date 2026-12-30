import type { RoomType } from "@/components/client/api";
import {
  parseBillDraft,
  validatePaymentFields,
  type BillDraft,
  type PaymentInfo,
} from "@/components/client/bill-form";
import { isValidRoomCode, normalizeRoomCode } from "@/lib/rooms/code";
import { isValidVoteToken } from "@/lib/validation/vote";

const VOTE_TOKEN_PREFIX = "signal:vote-token:";
const OWNER_KEY_PREFIX = "signal:owner-key:";
const ROOM_TYPE_PREFIX = "signal:room-type:";
const SELECTED_MEMBER_PREFIX = "signal:member:";
const RECENT_ROOMS_KEY = "signal:recent-rooms";
const BILL_DRAFT_KEY = "signal:bill-draft";
const EDIT_DRAFT_PREFIX = "signal:edit-draft:";
const SAVED_PAYMENTS_KEY = "signal:payments";
const MAX_SAVED_PAYMENTS = 3;
const MAX_RECENT_ROOMS = 5;
/** 自己開的房間另外計算，不會被逛過的房間擠掉。 */
const MAX_OWNED_ROOMS = 10;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function resolveStorage(custom?: StorageLike): StorageLike | null {
  if (custom) {
    return custom;
  }
  if (typeof window === "undefined") {
    return null;
  }
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function resolveSessionStorage(custom?: StorageLike): StorageLike | null {
  if (custom) {
    return custom;
  }
  if (typeof window === "undefined") {
    return null;
  }
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/** 產生 32 碼 base64url 隨機投票代號，符合後端格式要求。 */
export function generateVoteToken(): string {
  const bytes = new Uint8Array(24);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
    return toBase64Url(bytes);
  }
  throw new Error("Secure random generator is unavailable");
}

/** 讀取指定房間既有的投票代號；不存在或格式不符時回傳 null。 */
export function readVoteToken(
  rawCode: string,
  customStorage?: StorageLike,
): string | null {
  const storage = resolveStorage(customStorage);
  const code = normalizeRoomCode(rawCode);
  if (!storage || !isValidRoomCode(code)) {
    return null;
  }
  try {
    const value = storage.getItem(`${VOTE_TOKEN_PREFIX}${code}`);
    return value && isValidVoteToken(value) ? value : null;
  } catch {
    return null;
  }
}

/** 取得指定房間的投票代號；若尚未建立則產生並寫入 localStorage。 */
export function getOrCreateVoteToken(
  rawCode: string,
  customStorage?: StorageLike,
): string {
  const existing = readVoteToken(rawCode, customStorage);
  if (existing) {
    return existing;
  }

  const token = generateVoteToken();
  const storage = resolveStorage(customStorage);
  const code = normalizeRoomCode(rawCode);
  if (storage && isValidRoomCode(code)) {
    try {
      storage.setItem(`${VOTE_TOKEN_PREFIX}${code}`, token);
    } catch {
      // localStorage 無法寫入時仍回傳當次記憶體中的代號
    }
  }
  return token;
}

/** 儲存房主金鑰供分享頁重新載入時顯示連結。 */
export function saveOwnerKey(
  rawCode: string,
  ownerKey: string,
  customStorage?: StorageLike,
): void {
  const storage = resolveStorage(customStorage);
  const code = normalizeRoomCode(rawCode);
  const trimmed = ownerKey.trim();
  if (!storage || !isValidRoomCode(code) || !trimmed) {
    return;
  }
  try {
    storage.setItem(`${OWNER_KEY_PREFIX}${code}`, trimmed);
  } catch {
    // 忽略寫入失敗
  }
}

/** 讀取指定房間已儲存的房主金鑰。 */
export function readOwnerKey(
  rawCode: string,
  customStorage?: StorageLike,
): string | null {
  const storage = resolveStorage(customStorage);
  const code = normalizeRoomCode(rawCode);
  if (!storage || !isValidRoomCode(code)) {
    return null;
  }
  try {
    const value = storage.getItem(`${OWNER_KEY_PREFIX}${code}`);
    return value && value.trim().length > 0 ? value.trim() : null;
  } catch {
    return null;
  }
}

/** 記下房間類型，讓入口頁知道旅行房間不用顯示「房主頁面」按鈕。 */
export function saveRoomType(
  rawCode: string,
  type: RoomType,
  customStorage?: StorageLike,
): void {
  const storage = resolveStorage(customStorage);
  const code = normalizeRoomCode(rawCode);
  if (!storage || !isValidRoomCode(code)) {
    return;
  }
  try {
    storage.setItem(`${ROOM_TYPE_PREFIX}${code}`, type);
  } catch {
    // 忽略寫入失敗
  }
}

/** 讀取已儲存的房間類型；未記錄或無效時回傳 null。 */
export function readRoomType(
  rawCode: string,
  customStorage?: StorageLike,
): RoomType | null {
  const storage = resolveStorage(customStorage);
  const code = normalizeRoomCode(rawCode);
  if (!storage || !isValidRoomCode(code)) {
    return null;
  }
  try {
    const value = storage.getItem(`${ROOM_TYPE_PREFIX}${code}`);
    return value === "bill" || value === "signal" || value === "trip" ? value : null;
  } catch {
    return null;
  }
}

/** 儲存分帳房間選定的身分（只存於瀏覽器，伺服器不會記錄）。 */
export function saveSelectedMember(
  rawCode: string,
  memberId: string,
  customStorage?: StorageLike,
): void {
  const storage = resolveStorage(customStorage);
  const code = normalizeRoomCode(rawCode);
  const trimmed = memberId.trim();
  if (!storage || !isValidRoomCode(code) || !trimmed) {
    return;
  }
  try {
    storage.setItem(`${SELECTED_MEMBER_PREFIX}${code}`, trimmed);
  } catch {
    // 忽略寫入失敗
  }
}

/** 讀取指定分帳房間上次選定的成員 ID。 */
export function readSelectedMember(
  rawCode: string,
  customStorage?: StorageLike,
): string | null {
  const storage = resolveStorage(customStorage);
  const code = normalizeRoomCode(rawCode);
  if (!storage || !isValidRoomCode(code)) {
    return null;
  }
  try {
    const value = storage.getItem(`${SELECTED_MEMBER_PREFIX}${code}`);
    return value && value.trim().length > 0 ? value.trim() : null;
  } catch {
    return null;
  }
}

/** 清除指定分帳房間已選定的身分。 */
export function clearSelectedMember(
  rawCode: string,
  customStorage?: StorageLike,
): void {
  const storage = resolveStorage(customStorage);
  const code = normalizeRoomCode(rawCode);
  if (!storage || !isValidRoomCode(code)) {
    return;
  }
  try {
    storage.removeItem(`${SELECTED_MEMBER_PREFIX}${code}`);
  } catch {
    // 忽略清除失敗
  }
}

/** 讀取最近的房間代碼（最新在前，造訪過的最多 5 筆，自己開的最多 10 筆）。 */
export function readRecentRooms(customStorage?: StorageLike): string[] {
  const storage = resolveStorage(customStorage);
  if (!storage) {
    return [];
  }
  try {
    const raw = storage.getItem(RECENT_ROOMS_KEY);
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    const seen = new Set<string>();
    const result: string[] = [];
    let ownedCount = 0;
    let visitedCount = 0;
    for (const item of parsed) {
      if (typeof item !== "string") {
        continue;
      }
      const code = normalizeRoomCode(item);
      if (!isValidRoomCode(code) || seen.has(code)) {
        continue;
      }
      seen.add(code);
      if (readOwnerKey(code, customStorage)) {
        ownedCount += 1;
        if (ownedCount > MAX_OWNED_ROOMS) {
          continue;
        }
      } else {
        visitedCount += 1;
        if (visitedCount > MAX_RECENT_ROOMS) {
          continue;
        }
      }
      result.push(code);
    }
    return result;
  } catch {
    return [];
  }
}

/** 將房間代碼記錄到最近造訪清單最前面。 */
export function pushRecentRoom(
  rawCode: string,
  customStorage?: StorageLike,
): string[] {
  const storage = resolveStorage(customStorage);
  const code = normalizeRoomCode(rawCode);
  if (!isValidRoomCode(code)) {
    return readRecentRooms(customStorage);
  }
  const current = readRecentRooms(customStorage).filter((item) => item !== code);
  const next = [code, ...current];
  if (!storage) {
    return next;
  }
  try {
    storage.setItem(RECENT_ROOMS_KEY, JSON.stringify(next));
    // 筆數上限由讀取時套用，再寫回一次避免越存越多
    const trimmed = readRecentRooms(customStorage);
    storage.setItem(RECENT_ROOMS_KEY, JSON.stringify(trimmed));
    return trimmed;
  } catch {
    // 忽略寫入失敗
    return next;
  }
}

/** 從最近的房間移除一筆，用在房間已經不存在時。 */
export function removeRecentRoom(
  rawCode: string,
  customStorage?: StorageLike,
): void {
  const storage = resolveStorage(customStorage);
  const code = normalizeRoomCode(rawCode);
  if (!storage) {
    return;
  }
  const next = readRecentRooms(customStorage).filter((item) => item !== code);
  try {
    storage.setItem(RECENT_ROOMS_KEY, JSON.stringify(next));
  } catch {
    // 忽略寫入失敗
  }
}

/** 清除全部最近造訪的房間紀錄。 */
export function clearRecentRooms(customStorage?: StorageLike): void {
  const storage = resolveStorage(customStorage);
  if (!storage) {
    return;
  }
  try {
    storage.removeItem(RECENT_ROOMS_KEY);
  } catch {
    // 忽略清除失敗
  }
}

function isSamePayment(a: PaymentInfo, b: PaymentInfo): boolean {
  return a.bankCode === b.bankCode && a.account === b.account;
}

function writeSavedPayments(
  payments: PaymentInfo[],
  customStorage?: StorageLike,
): void {
  try {
    resolveStorage(customStorage)?.setItem(SAVED_PAYMENTS_KEY, JSON.stringify(payments));
  } catch {
    // 忽略寫入失敗
  }
}

/** 讀取這台裝置用過的收款帳號（最近用的在前，最多 3 筆）。 */
export function readSavedPayments(customStorage?: StorageLike): PaymentInfo[] {
  try {
    const raw = resolveStorage(customStorage)?.getItem(SAVED_PAYMENTS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) {
      return [];
    }
    const result: PaymentInfo[] = [];
    for (const item of parsed as (Partial<Record<keyof PaymentInfo, unknown>> | null)[]) {
      if (typeof item?.bankCode !== "string" || typeof item.account !== "string") {
        continue;
      }
      const checked = validatePaymentFields(true, item.bankCode, item.account);
      if (checked.ok && checked.payment) {
        result.push(checked.payment);
      }
    }
    return result.slice(0, MAX_SAVED_PAYMENTS);
  } catch {
    return [];
  }
}

/** 記住這次用的收款帳號，放到最前面。 */
export function savePayment(payment: PaymentInfo, customStorage?: StorageLike): void {
  const others = readSavedPayments(customStorage).filter(
    (item) => !isSamePayment(item, payment),
  );
  writeSavedPayments([payment, ...others].slice(0, MAX_SAVED_PAYMENTS), customStorage);
}

/** 刪除一筆收款帳號，回傳剩下的。 */
export function removeSavedPayment(
  payment: PaymentInfo,
  customStorage?: StorageLike,
): PaymentInfo[] {
  const next = readSavedPayments(customStorage).filter(
    (item) => !isSamePayment(item, payment),
  );
  writeSavedPayments(next, customStorage);
  return next;
}

/** 編輯房間的草稿每間房分開放，和建房的草稿不會混在一起。 */
function getDraftKey(editCode?: string): string {
  return editCode ? `${EDIT_DRAFT_PREFIX}${editCode}` : BILL_DRAFT_KEY;
}

/** 將分帳草稿寫入 sessionStorage，避免步驟返回、切換或重新整理後遺失。 */
export function saveBillDraft(
  draft: BillDraft,
  customStorage?: StorageLike,
  editCode?: string,
): void {
  const storage = resolveSessionStorage(customStorage);
  if (!storage) {
    return;
  }
  try {
    storage.setItem(getDraftKey(editCode), JSON.stringify(draft));
  } catch {
    // 忽略寫入失敗
  }
}

/** 讀取暫存的分帳草稿；不存在或格式不符時回傳 null。 */
export function readBillDraft(
  customStorage?: StorageLike,
  editCode?: string,
): BillDraft | null {
  const storage = resolveSessionStorage(customStorage);
  if (!storage) {
    return null;
  }
  try {
    const raw = storage.getItem(getDraftKey(editCode));
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    return parseBillDraft(parsed);
  } catch {
    return null;
  }
}

/** 清除暫存的分帳草稿。 */
export function clearBillDraft(customStorage?: StorageLike, editCode?: string): void {
  const storage = resolveSessionStorage(customStorage);
  if (!storage) {
    return;
  }
  try {
    storage.removeItem(getDraftKey(editCode));
  } catch {
    // 忽略清除失敗
  }
}
