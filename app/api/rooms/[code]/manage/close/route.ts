import { closeRoom } from "@/lib/db/bill";
import {
  dbErrorResponse,
  jsonResponse,
  resolveAuthorizedRoom,
} from "@/lib/vote/http";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code } = await params;
  const authCheck = await resolveAuthorizedRoom(request, code);
  if (!authCheck.ok) {
    return authCheck.response;
  }

  // 旅行房間不用關閉就能結清
  if (authCheck.room.type === "trip") {
    return dbErrorResponse("not_found");
  }

  const closeRes = await closeRoom(authCheck.room.id);
  if (!closeRes.ok) {
    return dbErrorResponse(closeRes.reason);
  }

  return jsonResponse({
    status: closeRes.status,
    closedAt: closeRes.closedAt,
  });
}
