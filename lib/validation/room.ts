import { z } from "zod";
import {
  convertToTwd,
  EXCHANGE_RATE_DECIMALS,
  EXCHANGE_RATE_MAX,
  FOREIGN_CURRENCIES,
  hasAtMostDecimals,
  ORIGINAL_AMOUNT_DECIMALS,
  ORIGINAL_AMOUNT_MAX,
} from "@/lib/trip/currency";
import { URL_TOKEN_PATTERN, uuidSchema } from "@/lib/validation/vote";

export const ROOM_NAME_MAX_LENGTH = 40;
export const QUESTION_TEXT_MAX_LENGTH = 40;
export const MEMBER_NAME_MAX_LENGTH = 12;
export const ITEM_NAME_MAX_LENGTH = 40;
export const ITEM_PRICE_MIN = 0;
export const ITEM_PRICE_MAX = 100000;
export const SHARE_WEIGHT_MIN = 0;
export const SHARE_WEIGHT_MAX = 99;
export const ITEM_QUANTITY_MAX = 99;
export const EXPECTED_TOTAL_MAX = 200;
export const MAX_BILL_ITEMS = 100;
/** 品項數乘以人數的上限。Supabase 一次最多回 1,000 列，超過的房間份數讀不完整，金額會算錯。 */
export const MAX_BILL_SHARES = 1000;
export const TRIP_PAYMENT_AMOUNT_MIN = 1;
export const TRIP_PAYMENT_AMOUNT_MAX = 10000000;
export const MAX_TRIP_PAYMENTS = 200;
export const MAX_ROOM_QUESTIONS = 20;
export const MIN_SIGNAL_MEMBERS = 3;
export const MIN_BILL_MEMBERS = 2;
export const MIN_QUESTION_MEMBERS = 3;
export const SERVICE_FEE_MIN = 0;
export const SERVICE_FEE_MAX = 100;

const BANK_CODE_PATTERN = /^[0-9]{3}$/;
const BANK_ACCOUNT_PATTERN = /^[0-9]{4,20}$/;

/** 將百分比門檻（1 到 100）換算成成立人數，採無條件進位。 */
export function calculateRequiredVotes(
  expectedTotal: number,
  thresholdPct: number,
): number {
  return Math.floor((expectedTotal * thresholdPct + 99) / 100);
}

/** 品項數量要是 1 到 99 的整數。 */
export function isItemQuantity(value: unknown): value is number {
  return (
    Number.isInteger(value) &&
    (value as number) >= 1 &&
    (value as number) <= ITEM_QUANTITY_MAX
  );
}

/** 資料庫存不了空字元和半個 emoji，先擋下才會回 400。 */
function isStorableText(value: string): boolean {
  return !/[\0\p{Surrogate}]/u.test(value);
}

const roomNameSchema = z
  .string()
  .refine(isStorableText)
  .transform((value) => value.trim())
  .pipe(z.string().min(1).max(ROOM_NAME_MAX_LENGTH));

const memberNameSchema = z
  .string()
  .refine(isStorableText)
  .transform((value) => value.trim())
  .pipe(z.string().min(1).max(MEMBER_NAME_MAX_LENGTH));

const itemNameSchema = z
  .string()
  .refine(isStorableText)
  .transform((value) => value.trim())
  .pipe(z.string().min(1).max(ITEM_NAME_MAX_LENGTH));

const questionTextSchema = z
  .string()
  .refine(isStorableText)
  .transform((value) => value.trim())
  .pipe(z.string().min(1).max(QUESTION_TEXT_MAX_LENGTH));

const serviceFeePctSchema = z
  .number()
  .finite()
  .min(SERVICE_FEE_MIN)
  .max(SERVICE_FEE_MAX)
  .refine(
    (value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-9,
    "serviceFeePct must have at most 2 decimal places",
  );

export const paymentInfoSchema = z
  .object({
    bankCode: z.string().regex(BANK_CODE_PATTERN),
    account: z.string().regex(BANK_ACCOUNT_PATTERN),
  })
  .strict();

export type PaymentInfo = z.infer<typeof paymentInfoSchema>;

export const roomQuestionInputSchema = z
  .object({
    templateId: uuidSchema.nullable().optional(),
    text: questionTextSchema.optional(),
    requiredVotes: z.number().int().min(1).max(EXPECTED_TOTAL_MAX).optional(),
    thresholdPct: z.number().int().min(1).max(100).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const hasTemplate =
      typeof value.templateId === "string" && value.templateId.length > 0;
    const hasText = typeof value.text === "string" && value.text.length > 0;

    if (!hasTemplate && !hasText) {
      ctx.addIssue({
        code: "custom",
        message: "Question requires either templateId or text",
        path: ["text"],
      });
    }

    if (hasTemplate && hasText) {
      ctx.addIssue({
        code: "custom",
        message: "Specify either templateId or text, not both",
        path: ["text"],
      });
    }

    if (value.requiredVotes !== undefined && value.thresholdPct !== undefined) {
      ctx.addIssue({
        code: "custom",
        message: "Specify either requiredVotes or thresholdPct, not both",
        path: ["requiredVotes"],
      });
    }

    if (
      !hasTemplate &&
      value.requiredVotes === undefined &&
      value.thresholdPct === undefined
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Custom question requires requiredVotes or thresholdPct",
        path: ["requiredVotes"],
      });
    }
  });

export type RoomQuestionInput = z.infer<typeof roomQuestionInputSchema>;

const billItemInputSchema = z
  .object({
    name: itemNameSchema,
    price: z.number().int().min(ITEM_PRICE_MIN).max(ITEM_PRICE_MAX),
    splitMode: z.enum(["equal", "ratio"]),
    weights: z.array(z.number().int().min(SHARE_WEIGHT_MIN).max(SHARE_WEIGHT_MAX)),
    claimable: z.boolean().optional().default(false),
    /** 數量，讓大家認領時才用到。 */
    quantity: z.number().int().min(1).max(ITEM_QUANTITY_MAX).optional().default(1),
  })
  .strict()
  .superRefine((item, ctx) => {
    // 讓大家認領的品項可以先幫人填幾個，也可以都不填
    if (item.claimable) {
      if (item.splitMode !== "ratio") {
        ctx.addIssue({
          code: "custom",
          message: "Claimable items must be ratio split",
          path: ["claimable"],
        });
      }
      return;
    }
    if (item.splitMode === "equal") {
      const hasInvalidWeight = item.weights.some((w) => w > 1);
      if (hasInvalidWeight) {
        ctx.addIssue({
          code: "custom",
          message: "Equal split only allows weight 0 or 1",
          path: ["weights"],
        });
      }
    }
    if (!item.weights.some((w) => w > 0)) {
      ctx.addIssue({
        code: "custom",
        message: "Each item must have at least one positive share",
        path: ["weights"],
      });
    }
  });

export const createSignalRoomSchema = z
  .object({
    type: z.literal("signal"),
    name: roomNameSchema,
    expectedTotal: z.number().int().min(MIN_SIGNAL_MEMBERS).max(EXPECTED_TOTAL_MAX),
    questions: z.array(roomQuestionInputSchema).min(1).max(MAX_ROOM_QUESTIONS),
    members: z.undefined().optional(),
    items: z.undefined().optional(),
    payerIndex: z.undefined().optional(),
    serviceFeePct: z.undefined().optional(),
    payment: z.undefined().optional(),
  })
  .strict()
  .superRefine((room, ctx) => {
    room.questions.forEach((question, index) => {
      if (
        question.requiredVotes !== undefined &&
        question.requiredVotes > room.expectedTotal
      ) {
        ctx.addIssue({
          code: "custom",
          message: "requiredVotes exceeds expectedTotal",
          path: ["questions", index, "requiredVotes"],
        });
      }
    });
  });

const billMemberInputSchema = z
  .object({
    name: memberNameSchema,
    roundUp: z.boolean().optional(),
  })
  .strict();

export const createBillRoomSchema = z
  .object({
    type: z.literal("bill"),
    name: roomNameSchema,
    expectedTotal: z.number().int().min(MIN_BILL_MEMBERS).max(EXPECTED_TOTAL_MAX).optional(),
    members: z
      .array(billMemberInputSchema)
      .min(MIN_BILL_MEMBERS)
      .max(EXPECTED_TOTAL_MAX),
    payerIndex: z.number().int().min(0),
    items: z.array(billItemInputSchema).max(MAX_BILL_ITEMS),
    serviceFeePct: serviceFeePctSchema.optional().default(0),
    payment: paymentInfoSchema.nullable().optional().default(null),
    questions: z
      .array(roomQuestionInputSchema)
      .max(MAX_ROOM_QUESTIONS)
      .optional()
      .default([]),
  })
  .strict()
  .superRefine((room, ctx) => {
    const memberCount = room.members.length;

    if (room.expectedTotal !== undefined && room.expectedTotal !== memberCount) {
      ctx.addIssue({
        code: "custom",
        message: "expectedTotal must equal member count for bill rooms",
        path: ["expectedTotal"],
      });
    }

    const seenNames = new Set<string>();
    room.members.forEach((member, index) => {
      if (seenNames.has(member.name)) {
        ctx.addIssue({
          code: "custom",
          message: "Duplicate member name",
          path: ["members", index, "name"],
        });
      }
      seenNames.add(member.name);
    });

    if (room.payerIndex >= memberCount) {
      ctx.addIssue({
        code: "custom",
        message: "payerIndex out of range",
        path: ["payerIndex"],
      });
    }

    if (room.items.length * memberCount > MAX_BILL_SHARES) {
      ctx.addIssue({
        code: "custom",
        message: `Items times members must not exceed ${MAX_BILL_SHARES}`,
        path: ["items"],
      });
    }

    room.items.forEach((item, index) => {
      if (item.weights.length !== memberCount) {
        ctx.addIssue({
          code: "custom",
          message: "Item weights length must equal member count",
          path: ["items", index, "weights"],
        });
      }
    });

    if (room.questions.length > 0 && memberCount < MIN_QUESTION_MEMBERS) {
      ctx.addIssue({
        code: "custom",
        message: "Rooms with questions require at least 3 members",
        path: ["questions"],
      });
    }

    room.questions.forEach((question, index) => {
      if (
        question.requiredVotes !== undefined &&
        question.requiredVotes > memberCount
      ) {
        ctx.addIssue({
          code: "custom",
          message: "requiredVotes exceeds member count",
          path: ["questions", index, "requiredVotes"],
        });
      }
    });
  });

/** 旅行房間建立時只有名單，花費之後才一筆一筆加。 */
export const createTripRoomSchema = z
  .object({
    type: z.literal("trip"),
    name: roomNameSchema,
    members: z
      .array(z.object({ name: memberNameSchema }).strict())
      .min(MIN_BILL_MEMBERS)
      .max(EXPECTED_TOTAL_MAX)
      .refine(
        (members) => new Set(members.map((member) => member.name)).size === members.length,
        "Duplicate member name",
      ),
  })
  .strict();

export const createRoomBodySchema = z.discriminatedUnion("type", [
  createSignalRoomSchema,
  createBillRoomSchema,
  createTripRoomSchema,
]);

export type CreateRoomBody = z.infer<typeof createRoomBodySchema>;

/** 打開花費或付款紀錄時的版本，放在網址，所以是文字。 */
export const tripRevisionSchema = z
  .string()
  .regex(/^[1-9]\d{0,8}$/)
  .transform(Number);

/** AI 工具送來的版本，是數字。 */
export const tripRevisionNumberSchema = z.number().int().min(1).max(999_999_999);

const aiTokenSchema = z.string().regex(URL_TOKEN_PATTERN);

export function isValidAiToken(value: string): boolean {
  return aiTokenSchema.safeParse(value).success;
}

const tripItemFields = {
  name: itemNameSchema,
  payerId: z.guid(),
  editorId: z.guid(),
  splitMode: z.enum(["equal", "ratio"]),
  weights: z.record(z.guid(), z.number().int().min(SHARE_WEIGHT_MIN).max(SHARE_WEIGHT_MAX)),
};
const tripPriceSchema = z.number().int().min(ITEM_PRICE_MIN).max(ITEM_PRICE_MAX);

const twdItemSchema = z
  .object({ ...tripItemFields, currency: z.literal("TWD").optional(), price: tripPriceSchema })
  .strict()
  .transform((item) => ({
    ...item,
    currency: "TWD" as const,
    originalAmount: null,
    exchangeRate: null,
  }));

const foreignItemSchema = z
  .object({
    ...tripItemFields,
    currency: z.enum(FOREIGN_CURRENCIES),
    originalAmount: z
      .number()
      .min(0)
      .max(ORIGINAL_AMOUNT_MAX)
      .refine((value) => hasAtMostDecimals(value, ORIGINAL_AMOUNT_DECIMALS)),
    exchangeRate: z
      .number()
      .positive()
      .max(EXCHANGE_RATE_MAX)
      .refine((value) => hasAtMostDecimals(value, EXCHANGE_RATE_DECIMALS)),
  })
  .strict()
  .transform((item) => ({ ...item, price: convertToTwd(item.originalAmount, item.exchangeRate) }))
  .refine((item) => item.price <= ITEM_PRICE_MAX, "Converted amount out of range");

/**
 * 旅行房間的一筆花費。weights 是 {成員 id: 份數}，至少一個人大於 0。
 * 台幣填 price，外幣填 originalAmount 和 exchangeRate，price 由這裡換算。
 * 視窗開著時有人加進名單，漏掉的新成員會補 0；修改時漏掉原本份數大於 0 的成員仍會擋下。
 * editorId 是記這筆的人。
 */
export const tripItemBodySchema = z
  .union([twdItemSchema, foreignItemSchema])
  .refine((item) => Object.keys(item.weights).length <= EXPECTED_TOTAL_MAX, "Too many members")
  .refine(
    (item) => item.splitMode === "ratio" || Object.values(item.weights).every((w) => w <= 1),
    "Equal split only allows weight 0 or 1",
  )
  .refine(
    (item) => Object.values(item.weights).some((w) => w > 0),
    "Each item must have at least one positive share",
  );

export type TripItemBody = z.infer<typeof tripItemBodySchema>;

/** 旅行房間的一筆付款紀錄：誰付給誰、多少錢。房主代記時 editorId 可省略或傳 null。 */
export const tripPaymentBodySchema = z
  .object({
    fromMemberId: z.guid(),
    toMemberId: z.guid(),
    amount: z
      .number()
      .int()
      .min(TRIP_PAYMENT_AMOUNT_MIN)
      .max(TRIP_PAYMENT_AMOUNT_MAX),
    editorId: z.guid().nullable().optional().default(null),
  })
  .strict()
  .refine(
    (payment) => payment.fromMemberId.toLowerCase() !== payment.toMemberId.toLowerCase(),
    "fromMemberId and toMemberId must differ",
  );

export type TripPaymentBody = z.infer<typeof tripPaymentBodySchema>;

/** 旅行房間成員的收款帳號，payment 為 null 代表清除。previous 是打開當下的帳號。 */
export const tripMemberAccountBodySchema = z
  .object({
    payment: paymentInfoSchema.nullable(),
    previous: paymentInfoSchema.nullable(),
    actorId: z.guid().nullable().optional().default(null),
  })
  .strict();

/** 旅行房間新增一位成員。 */
export const tripMemberBodySchema = z
  .object({
    name: memberNameSchema,
  })
  .strict();

/** 旅行房間修改一位成員的名字或停用狀態，至少要帶一欄。 */
export const updateTripMemberBodySchema = z
  .object({
    name: memberNameSchema.optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine(
    (value) => value.name !== undefined || value.isActive !== undefined,
    "At least one field must be provided",
  );

export type UpdateTripMemberBody = z.infer<typeof updateTripMemberBodySchema>;

/** 房主換旅行房間的結算方式。 */
export const tripSettlementMethodBodySchema = z
  .object({
    method: z.enum(["net", "direct"]),
    /** 已有人付款時才要帶：房主在確認視窗看到的誰付給誰。 */
    confirmed: z
      .array(
        z
          .object({ fromMemberId: z.guid(), toMemberId: z.guid(), amount: z.number().int() })
          .strict(),
      )
      .max(EXPECTED_TOTAL_MAX * EXPECTED_TOTAL_MAX)
      .optional(),
  })
  .strict();

export const updateMemberPaidBodySchema = z
  .object({
    paid: z.boolean(),
    /** 房主勾選時畫面上的金額。 */
    amount: z.number().int().optional(),
  })
  .strict();

/** 一個成員改了哪些品項、各認領幾個，0 是不認領。沒列出來的不變。 */
export const claimItemsBodySchema = z
  .object({
    claims: z
      .array(
        z
          .object({
            itemId: uuidSchema,
            count: z.number().int().min(0).max(SHARE_WEIGHT_MAX),
          })
          .strict(),
      )
      .max(MAX_BILL_ITEMS)
      .refine(
        (claims) => new Set(claims.map((claim) => claim.itemId)).size === claims.length,
        "Duplicate itemId",
      ),
  })
  .strict();

export type UpdateMemberPaidBody = z.infer<typeof updateMemberPaidBodySchema>;

/** 編輯時帶著 id 的是原本就有的，沒帶的是新增。 */
const savedIdShape = { id: uuidSchema.optional() };

function hasUniqueIds(entries: ReadonlyArray<{ id?: string }>): boolean {
  const ids = entries.flatMap((entry) => (entry.id ? [entry.id] : []));
  return new Set(ids).size === ids.length;
}

const editQuestionSchema = roomQuestionInputSchema.safeExtend(savedIdShape);

const editRoomShape = {
  /** 打開編輯時拿到的版本。和現在不同就是別台裝置存過，不會存。 */
  version: z.string().min(1).max(64),
  /** 房主確認過要取消「已收到」的人。改完還有別人要重新收款時不會存。 */
  unpaidMemberIds: z.array(uuidSchema).max(EXPECTED_TOTAL_MAX).optional().default([]),
};

/** 房主編輯房間的內容，規則和建房一樣。 */
export const editRoomBodySchema = z.discriminatedUnion("type", [
  createSignalRoomSchema.safeExtend({
    ...editRoomShape,
    questions: z
      .array(editQuestionSchema)
      .min(1)
      .max(MAX_ROOM_QUESTIONS)
      .refine(hasUniqueIds, "Duplicate id"),
  }),
  createBillRoomSchema.safeExtend({
    ...editRoomShape,
    members: z
      .array(billMemberInputSchema.safeExtend(savedIdShape))
      .min(MIN_BILL_MEMBERS)
      .max(EXPECTED_TOTAL_MAX)
      .refine(hasUniqueIds, "Duplicate id"),
    items: z
      .array(
        billItemInputSchema.safeExtend({
          ...savedIdShape,
          /** 房主沒改過認領的人，名單的第幾個。這些人存最新的認領，不看 weights。 */
          keepClaims: z.array(z.number().int().min(0)).max(EXPECTED_TOTAL_MAX).optional().default([]),
          /** 改回自己分時，照著算的認領，每個人幾個。存之前有人改了認領就不存。 */
          seenClaims: z.array(z.number().int().min(0)).max(EXPECTED_TOTAL_MAX).optional(),
        }),
      )
      .max(MAX_BILL_ITEMS)
      .refine(hasUniqueIds, "Duplicate id"),
    questions: z
      .array(editQuestionSchema)
      .max(MAX_ROOM_QUESTIONS)
      .refine(hasUniqueIds, "Duplicate id")
      .optional()
      .default([]),
  }),
]);

export type EditRoomBody = z.infer<typeof editRoomBodySchema>;
