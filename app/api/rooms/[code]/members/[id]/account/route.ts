import { setTripMemberAccount } from "@/lib/db/trip";
import { resolveTripActor, resolveTripRoom } from "@/lib/trip/http";
import { tripMemberAccountBodySchema } from "@/lib/validation/room";
import { isValidUuid } from "@/lib/validation/vote";
import { dbErrorResponse, jsonResponse } from "@/lib/vote/http";

/** 旅行房間成員設定或清除收款帳號。本人自己填，房主帶 x-owner-key 可代填。 */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ code: string; id: string }> },
) {
  const { code, id } = await params;
  const roomCheck = await resolveTripRoom(request, code);
  if (!roomCheck.ok) {
    return roomCheck.response;
  }

  if (!isValidUuid(id)) {
    return dbErrorResponse("not_found");
  }

  const parsed = tripMemberAccountBodySchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return jsonResponse({ error: "invalid_input" }, 400);
  }
  const actorCheck = resolveTripActor(request, roomCheck.room, parsed.data.actorId);
  if (!actorCheck.ok) {
    return actorCheck.response;
  }

  const res = await setTripMemberAccount(
    roomCheck.room.id,
    id,
    actorCheck.actor,
    parsed.data.payment,
    parsed.data.previous,
  );
  return res.ok ? jsonResponse({ id: res.id }) : dbErrorResponse(res.reason);
}
