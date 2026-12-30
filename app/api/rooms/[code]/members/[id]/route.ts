import { updateTripMember } from "@/lib/db/trip";
import { resolveTripRoom } from "@/lib/trip/http";
import { updateTripMemberBodySchema } from "@/lib/validation/room";
import { isValidUuid } from "@/lib/validation/vote";
import { dbErrorResponse, jsonResponse } from "@/lib/vote/http";

/** 旅行房間修改一位成員的名字或停用狀態。拿到房間連結的人都能改，不用房主金鑰。 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ code: string; id: string }> },
) {
  const { code, id } = await params;
  const roomCheck = await resolveTripRoom(request, code);
  if (!roomCheck.ok) {
    return roomCheck.response;
  }
  if (!isValidUuid(id)) {
    return dbErrorResponse("member_not_found");
  }

  const parsed = updateTripMemberBodySchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return jsonResponse({ error: "invalid_input" }, 400);
  }

  const res = await updateTripMember(roomCheck.room.id, id, parsed.data);
  return res.ok ? jsonResponse(res.member) : dbErrorResponse(res.reason);
}
