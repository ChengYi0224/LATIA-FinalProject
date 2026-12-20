import { broadcastRoomRevealed, revealQuestion } from "@/lib/db/vote";
import { isValidUuid } from "@/lib/validation/vote";
import {
  dbErrorResponse,
  jsonResponse,
  resolveAuthorizedRoom,
} from "@/lib/vote/http";

export async function POST(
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

  const result = await revealQuestion(authCheck.room.id, id);
  if (!result.ok) {
    return dbErrorResponse(result.reason);
  }

  await broadcastRoomRevealed(authCheck.room.code);

  return jsonResponse({
    outcome: result.outcome,
    closingText: result.closingText,
  });
}
