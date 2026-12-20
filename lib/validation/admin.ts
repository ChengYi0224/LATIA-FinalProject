import { z } from "zod";
import { uuidSchema } from "@/lib/validation/vote";

const TEMPLATE_KEY_PATTERN = /^[a-z0-9_]{1,30}$/;
const PG_INT_MIN = -2147483648;
const PG_INT_MAX = 2147483647;

/** 以 Unicode code point 計算長度，與 PostgreSQL char_length() 一致。 */
function codePointLength(value: string): number {
  return Array.from(value).length;
}

function trimmedTextSchema(maxLength: number) {
  return z
    .string()
    .transform((value) => value.trim())
    .refine(
      (value) => {
        if (value.includes("\u0000")) {
          return false;
        }
        const len = codePointLength(value);
        return len >= 1 && len <= maxLength;
      },
      { message: `Text length must be between 1 and ${maxLength}` },
    );
}

export const questionOutcomeSchema = z.enum(["passed", "failed"]);

export const templateKeySchema = z.string().regex(TEMPLATE_KEY_PATTERN);
export const thresholdPctSchema = z.number().int().min(1).max(100);
export const sortOrderSchema = z.number().int().min(PG_INT_MIN).max(PG_INT_MAX);

export const createQuestionTemplateBodySchema = z
  .object({
    key: templateKeySchema,
    text: trimmedTextSchema(40),
    defaultThresholdPct: thresholdPctSchema.default(50),
    isActive: z.boolean().default(true),
    sortOrder: sortOrderSchema.default(0),
  })
  .strict();

export const updateQuestionTemplateBodySchema = z
  .object({
    key: templateKeySchema.optional(),
    text: trimmedTextSchema(40).optional(),
    defaultThresholdPct: thresholdPctSchema.optional(),
    isActive: z.boolean().optional(),
    sortOrder: sortOrderSchema.optional(),
  })
  .strict()
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: "At least one field must be provided",
  });

export const createClosingPhraseBodySchema = z
  .object({
    templateId: uuidSchema.nullable().default(null),
    outcome: questionOutcomeSchema,
    text: trimmedTextSchema(60),
    isActive: z.boolean().default(true),
  })
  .strict();

export const updateClosingPhraseBodySchema = z
  .object({
    templateId: uuidSchema.nullable().optional(),
    outcome: questionOutcomeSchema.optional(),
    text: trimmedTextSchema(60).optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: "At least one field must be provided",
  });

/** 解析台詞清單的查詢條件（templateId=null 代表通用台詞）。 */
export function parsePhrasesFilter(url: URL):
  | {
      ok: true;
      filter: { templateId?: string | null; outcome?: "passed" | "failed" };
    }
  | { ok: false } {
  const filter: { templateId?: string | null; outcome?: "passed" | "failed" } =
    {};

  const rawTemplateIds = url.searchParams.getAll("templateId");
  if (rawTemplateIds.length > 1) {
    return { ok: false };
  }
  if (rawTemplateIds.length === 1) {
    const rawTemplateId = rawTemplateIds[0];
    if (rawTemplateId === "null") {
      filter.templateId = null;
    } else if (uuidSchema.safeParse(rawTemplateId).success) {
      filter.templateId = rawTemplateId;
    } else {
      return { ok: false };
    }
  }

  const rawOutcomes = url.searchParams.getAll("outcome");
  if (rawOutcomes.length > 1) {
    return { ok: false };
  }
  if (rawOutcomes.length === 1) {
    const parsedOutcome = questionOutcomeSchema.safeParse(rawOutcomes[0]);
    if (!parsedOutcome.success) {
      return { ok: false };
    }
    filter.outcome = parsedOutcome.data;
  }

  return { ok: true, filter };
}
