import { createRoom, takeRoomQuota } from "@/lib/db/bill";
import { generateOwnerKey, generateRoomCode } from "@/lib/rooms/generate";
import { countRoomRows, hashClientNetwork } from "@/lib/rooms/quota";
import { createRoomBodySchema } from "@/lib/validation/room";
import { hashOwnerKey } from "@/lib/vote/crypto";
import { dbErrorResponse, isForeignWrite, jsonResponse } from "@/lib/vote/http";

const MAX_CODE_ATTEMPTS = 5;

export async function POST(request: Request) {
  // 別的網站代送會用掉訪客自己的建房額度
  if (isForeignWrite(request)) {
    return dbErrorResponse("forbidden");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "invalid_input" }, 400);
  }

  const parsed = createRoomBodySchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "invalid_input" }, 400);
  }

  const data = parsed.data;
  const ownerKey = generateOwnerKey();
  const ownerKeyHash = hashOwnerKey(ownerKey);

  const baseInput =
    data.type === "signal"
      ? {
          name: data.name,
          type: "signal" as const,
          expectedTotal: data.expectedTotal,
          ownerKeyHash,
          serviceFeePct: 0,
          paymentBankCode: null,
          paymentAccount: null,
          members: [],
          payerIndex: null,
          items: [],
          questions: data.questions,
        }
      : {
          name: data.name,
          type: "bill" as const,
          expectedTotal: data.members.length,
          ownerKeyHash,
          serviceFeePct: data.serviceFeePct,
          paymentBankCode: data.payment ? data.payment.bankCode : null,
          paymentAccount: data.payment ? data.payment.account : null,
          members: data.members.map((member, index) => ({
            name: member.name,
            roundUp: index === data.payerIndex ? false : Boolean(member.roundUp),
          })),
          payerIndex: data.payerIndex,
          items: data.items,
          questions: data.questions,
        };

  const clientHash = hashClientNetwork(request);
  if (clientHash && !(await takeRoomQuota(clientHash, countRoomRows(baseInput)))) {
    return jsonResponse({ error: "too_many_rooms" }, 429);
  }

  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
    const code = generateRoomCode();
    const res = await createRoom({
      ...baseInput,
      code,
    });

    if (res.ok) {
      return jsonResponse(
        {
          room: {
            code: res.code,
            name: data.name,
            type: data.type,
            status: "open",
          },
          ownerKey,
        },
        201,
      );
    }

    if (res.reason === "code_conflict") {
      continue;
    }

    return dbErrorResponse(res.reason);
  }

  return jsonResponse({ error: "internal_error" }, 500);
}
