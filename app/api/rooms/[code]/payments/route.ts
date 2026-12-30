import { getTripByRoom } from "@/lib/db/trip";
import {
  addTripPayment,
  resolveTripActor,
  resolveTripRoom,
} from "@/lib/trip/http";
import { tripPaymentBodySchema } from "@/lib/validation/room";
import { dbErrorResponse, jsonResponse } from "@/lib/vote/http";

/** 旅行房間新增一筆付款紀錄。付錢的人自己記，房主帶 x-owner-key 可代記。 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code } = await params;
  const roomCheck = await resolveTripRoom(request, code);
  if (!roomCheck.ok) {
    return roomCheck.response;
  }

  const parsed = tripPaymentBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return jsonResponse({ error: "invalid_input" }, 400);
  }
  const { editorId, ...payment } = parsed.data;
  const actorCheck = resolveTripActor(request, roomCheck.room, editorId);
  if (!actorCheck.ok) {
    return actorCheck.response;
  }

  const tripRes = await getTripByRoom(roomCheck.room.id);
  if (!tripRes.ok) {
    return dbErrorResponse(tripRes.reason);
  }

  const res = await addTripPayment(
    request,
    roomCheck.room,
    tripRes.trip,
    actorCheck.actor,
    payment,
  );
  if (res.ok) {
    return jsonResponse({ id: res.id }, 201);
  }
  return res.reason === "too_many_changes"
    ? jsonResponse({ error: res.reason }, 429)
    : dbErrorResponse(res.reason);
}
