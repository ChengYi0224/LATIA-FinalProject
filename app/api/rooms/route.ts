import { createRoom, takeRoomQuota, type CreateRoomInput } from "@/lib/db/bill";
import { createTripRoom } from "@/lib/db/trip";
import { generateOwnerKey, generateRoomCode } from "@/lib/rooms/generate";
import { countRoomRows, hashClientNetwork } from "@/lib/rooms/quota";
import { createRoomBodySchema, type CreateRoomBody } from "@/lib/validation/room";
import { hashOwnerKey, type Sha256Hex } from "@/lib/vote/crypto";
import { dbErrorResponse, isForeignWrite, jsonResponse } from "@/lib/vote/http";

const MAX_CODE_ATTEMPTS = 5;

/** 建這個房間要扣的額度，和拿到代碼後怎麼存。 */
function prepareRoom(data: CreateRoomBody, ownerKeyHash: Sha256Hex) {
  if (data.type === "trip") {
    // 只寫入名單，花費之後每加一筆再各自扣額度
    return {
      rows: countRoomRows({ members: data.members, items: [], questions: [] }),
      save: (code: string) =>
        createTripRoom({
          code,
          name: data.name,
          ownerKeyHash,
          memberNames: data.members.map((member) => member.name),
        }),
    };
  }

  const input: Omit<CreateRoomInput, "code"> =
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

  return {
    rows: countRoomRows(input),
    save: (code: string) => createRoom({ ...input, code }),
  };
}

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
  const { rows, save } = prepareRoom(data, ownerKeyHash);

  const clientHash = hashClientNetwork(request);
  if (clientHash && !(await takeRoomQuota(clientHash, rows))) {
    return jsonResponse({ error: "too_many_rooms" }, 429);
  }

  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
    const code = generateRoomCode();
    const res = await save(code);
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
