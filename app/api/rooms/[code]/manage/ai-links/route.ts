import { listTripAiLinks } from "@/lib/db/trip";
import { dbErrorResponse, jsonResponse, resolveAuthorizedRoom } from "@/lib/vote/http";

/** 房主查詢旅行房間每位成員目前有沒有啟用中的 AI 連結。不回傳任何連結或雜湊。 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code } = await params;
  const authCheck = await resolveAuthorizedRoom(request, code);
  if (!authCheck.ok) {
    return authCheck.response;
  }
  if (authCheck.room.type !== "trip") {
    return dbErrorResponse("not_found");
  }

  const res = await listTripAiLinks(authCheck.room.id);
  if (!res.ok) {
    return dbErrorResponse(res.reason);
  }
  if (!res.members) {
    return dbErrorResponse("not_found");
  }

  return jsonResponse({ members: res.members });
}
