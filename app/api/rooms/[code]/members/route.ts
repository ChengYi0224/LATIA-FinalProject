import { getTripByRoom } from "@/lib/db/trip";
import { addTripMember, resolveTripRoom } from "@/lib/trip/http";
import { tripMemberBodySchema } from "@/lib/validation/room";
import { dbErrorResponse, jsonResponse } from "@/lib/vote/http";

/** 旅行房間新增一位成員。拿到房間連結的人都能加，不用房主金鑰。 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code } = await params;
  const roomCheck = await resolveTripRoom(request, code);
  if (!roomCheck.ok) {
    return roomCheck.response;
  }

  const parsed = tripMemberBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return jsonResponse({ error: "invalid_input" }, 400);
  }

  const tripRes = await getTripByRoom(roomCheck.room.id);
  if (!tripRes.ok) {
    return dbErrorResponse(tripRes.reason);
  }

  const res = await addTripMember(
    request,
    roomCheck.room,
    tripRes.trip,
    parsed.data.name,
  );
  if (res.ok) {
    return jsonResponse({ id: res.id }, 201);
  }
  return res.reason === "too_many_changes"
    ? jsonResponse({ error: res.reason }, 429)
    : dbErrorResponse(res.reason);
}
