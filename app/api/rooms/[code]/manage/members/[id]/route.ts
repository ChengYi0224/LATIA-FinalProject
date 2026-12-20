import { setMemberPaid } from "@/lib/db/bill";
import { updateMemberPaidBodySchema } from "@/lib/validation/room";
import { isValidUuid } from "@/lib/validation/vote";
import {
  dbErrorResponse,
  jsonResponse,
  resolveAuthorizedRoom,
} from "@/lib/vote/http";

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

  const updateRes = await setMemberPaid(authCheck.room.id, id, parsed.data.paid);
  if (!updateRes.ok) {
    return dbErrorResponse(updateRes.reason);
  }

  return jsonResponse({
    id: updateRes.member.id,
    name: updateRes.member.name,
    paidAt: updateRes.member.paidAt,
  });
}
