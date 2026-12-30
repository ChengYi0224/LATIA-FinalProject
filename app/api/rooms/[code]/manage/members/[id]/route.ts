import { buildPublicBillDto } from "@/lib/bill/http";
import {
  getBillByRoom,
  getBillFingerprint,
  markMemberPaid,
  setMemberPaid,
} from "@/lib/db/bill";
import { updateMemberPaidBodySchema } from "@/lib/validation/room";
import { isValidUuid } from "@/lib/validation/vote";
import {
  dbErrorResponse,
  jsonResponse,
  resolveAuthorizedRoom,
} from "@/lib/vote/http";

/** 讀完帳單到寫入之間，有人改了認領就重算，最多試這麼多次。 */
const MAX_MARK_ATTEMPTS = 5;

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ code: string; id: string }> },
) {
  const { code, id } = await params;
  const authCheck = await resolveAuthorizedRoom(request, code);
  if (!authCheck.ok) {
    return authCheck.response;
  }

  if (!isValidUuid(id)) {
    return jsonResponse({ error: "not_found" }, 404);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "invalid_input" }, 400);
  }

  const parsed = updateMemberPaidBodySchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "invalid_input" }, 400);
  }

  if (authCheck.room.type !== "bill") {
    return dbErrorResponse("not_found");
  }

  const { paid, amount } = parsed.data;
  const roomId = authCheck.room.id;

  if (!paid) {
    const updateRes = await setMemberPaid(roomId, id, false);
    return updateRes.ok
      ? jsonResponse({ id, name: updateRes.member.name, paidAt: null })
      : dbErrorResponse(updateRes.reason);
  }

  for (let attempt = 0; attempt < MAX_MARK_ATTEMPTS; attempt += 1) {
    // 指紋要在讀帳單之前拿，中間有變動時寫入才會被擋下
    const fingerprintRes = await getBillFingerprint(roomId);
    if (!fingerprintRes.ok) {
      return dbErrorResponse(fingerprintRes.reason);
    }
    const billRes = await getBillByRoom(roomId);
    if (!billRes.ok) {
      return dbErrorResponse(billRes.reason);
    }
    const member = buildPublicBillDto(billRes.bill).members.find((entry) => entry.id === id);
    if (!member) {
      return dbErrorResponse("not_found");
    }
    if (amount !== undefined && member.amount !== amount) {
      return dbErrorResponse("amount_changed");
    }
    const markRes = await markMemberPaid(roomId, id, fingerprintRes.fingerprint);
    if (markRes.ok) {
      return jsonResponse({ id, name: member.name, paidAt: markRes.paidAt });
    }
    if (markRes.reason !== "stale") {
      return dbErrorResponse(markRes.reason);
    }
  }

  return dbErrorResponse("amount_changed");
}
