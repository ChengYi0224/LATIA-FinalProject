import { createHash, timingSafeEqual } from "node:crypto";
import { sha256HexSchema } from "@/lib/validation/vote";

export type Sha256Hex = string & { readonly __brand: "Sha256Hex" };

function sha256Hex(value: string): Sha256Hex {
  return createHash("sha256").update(value, "utf8").digest("hex") as Sha256Hex;
}

/** 將投票代號做 SHA-256（小寫 hex），再傳給資料庫函式。 */
export function hashVoteToken(voteToken: string): Sha256Hex {
  return sha256Hex(voteToken);
}

/** 將房主金鑰做 SHA-256（小寫 hex），與資料庫存的雜湊比對。 */
export function hashOwnerKey(ownerKey: string): Sha256Hex {
  return sha256Hex(ownerKey);
}

/** 將旅行 AI 專用連結代號做 SHA-256（小寫 hex），再傳給資料庫函式。 */
export function hashAiToken(aiToken: string): Sha256Hex {
  return sha256Hex(aiToken);
}

/** 以固定時間比較驗證房主金鑰，避免透過比較時間推測雜湊值。 */
export function verifyOwnerKey(ownerKey: string, storedHash: string): boolean {
  if (!sha256HexSchema.safeParse(storedHash).success) {
    return false;
  }
  const candidate = Buffer.from(hashOwnerKey(ownerKey), "hex");
  const expected = Buffer.from(storedHash, "hex");
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}
