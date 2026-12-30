import { z } from "zod";

export const voteAnswerSchema = z.enum(["yes", "no"]);
export type VoteAnswer = z.infer<typeof voteAnswerSchema>;

export const castVoteBodySchema = z.object({
  answer: voteAnswerSchema,
});

export const URL_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
export const voteTokenSchema = z.string().regex(URL_TOKEN_PATTERN);

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const uuidSchema = z.string().regex(UUID_PATTERN);

export const sha256HexSchema = z.string().regex(/^[0-9a-f]{64}$/);

export function isValidUuid(value: string): boolean {
  return uuidSchema.safeParse(value).success;
}

export function isValidVoteToken(value: string): boolean {
  return voteTokenSchema.safeParse(value).success;
}

export function isNonEmptyOwnerKey(value: string | null): value is string {
  return typeof value === "string" && value.trim().length > 0;
}
