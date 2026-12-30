import { revokeTripAiLink } from "@/lib/db/trip";
import { isValidUuid } from "@/lib/validation/vote";
import { dbErrorResponse, isForeignWrite, jsonResponse, resolveAuthorizedRoom } from "@/lib/vote/http";

/** 房主停用旅行房間任一位成員的 AI 專用連結。 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ code: string; id: string }> },
) {
  if (isForeignWrite(request)) {
    return dbErrorResponse("forbidden");
  }
  const { code, id } = await params;
  const authCheck = await resolveAuthorizedRoom(request, code);
  if (!authCheck.ok) {
    return authCheck.response;
  }
  if (authCheck.room.type !== "trip") {
    return dbErrorResponse("not_found");
  }
  if (!isValidUuid(id)) {
    return jsonResponse({ error: "not_found" }, 404);
  }

  const res = await revokeTripAiLink(authCheck.room.id, id);
  return res.ok ? jsonResponse({ status: "ok" }) : dbErrorResponse(res.reason);
}
