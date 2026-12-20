import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  castVoteBodySchema,
  isNonEmptyOwnerKey,
  isValidUuid,
  isValidVoteToken,
  voteAnswerSchema,
} from "@/lib/validation/vote";
import { hashOwnerKey, hashVoteToken, verifyOwnerKey } from "@/lib/vote/crypto";

describe("投票驗證", () => {
  it("答案只接受 yes 或 no", () => {
    expect(voteAnswerSchema.safeParse("yes").success).toBe(true);
    expect(voteAnswerSchema.safeParse("no").success).toBe(true);
    expect(voteAnswerSchema.safeParse("maybe").success).toBe(false);
    expect(voteAnswerSchema.safeParse("").success).toBe(false);
    expect(voteAnswerSchema.safeParse(null).success).toBe(false);
    expect(castVoteBodySchema.safeParse({ answer: "yes" }).success).toBe(true);
    expect(castVoteBodySchema.safeParse({}).success).toBe(false);
  });

  it("投票代號格式檢查", () => {
    expect(isValidVoteToken("00000000-0000-4000-8000-000000000001")).toBe(true);
    expect(isValidVoteToken("a".repeat(16))).toBe(true);
    expect(isValidVoteToken("abc_DEF-1234567890")).toBe(true);
    expect(isValidVoteToken("")).toBe(false);
    expect(isValidVoteToken("   ")).toBe(false);
    expect(isValidVoteToken("short")).toBe(false);
    expect(isValidVoteToken("a".repeat(129))).toBe(false);
    expect(isValidVoteToken("invalid token with space")).toBe(false);
    expect(isValidVoteToken("invalid!token!chars!")).toBe(false);
  });

  it("UUID 格式檢查", () => {
    expect(isValidUuid("00000000-0000-0000-0000-000000000001")).toBe(true);
    expect(isValidUuid("A1B2C3D4-E5F6-4789-8ABC-DEF012345678")).toBe(true);
    expect(isValidUuid("not-a-uuid")).toBe(false);
    expect(isValidUuid("")).toBe(false);
  });

  it("房主金鑰不可為空或只有空白", () => {
    expect(isNonEmptyOwnerKey("secret-owner-key")).toBe(true);
    expect(isNonEmptyOwnerKey(null)).toBe(false);
    expect(isNonEmptyOwnerKey("")).toBe(false);
    expect(isNonEmptyOwnerKey("   ")).toBe(false);
  });
});

describe("投票與房主金鑰雜湊", () => {
  it("投票代號雜湊為 64 碼小寫 SHA-256 hex", () => {
    const token = "device-token-12345678";
    const expected = createHash("sha256").update(token, "utf8").digest("hex");
    expect(hashVoteToken(token)).toBe(expected);
    expect(hashVoteToken(token)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("驗證房主金鑰正確與錯誤情況", () => {
    const key = "owner-secret-key-xyz";
    const storedHash = hashOwnerKey(key);
    expect(verifyOwnerKey(key, storedHash)).toBe(true);
    expect(verifyOwnerKey("wrong-key", storedHash)).toBe(false);
    expect(verifyOwnerKey(key, "not-a-hash")).toBe(false);
    expect(verifyOwnerKey(key, storedHash.toUpperCase())).toBe(false);
  });
});
