import { deleteTripItem, saveTripItem, type TripItemRef } from "@/lib/db/trip";
import type { RoomRecord } from "@/lib/db/types";
import { resolveTripRoom } from "@/lib/trip/http";
import { tripItemBodySchema, tripItemRevisionSchema } from "@/lib/validation/room";
import { isValidUuid } from "@/lib/validation/vote";
import { dbErrorResponse, jsonResponse } from "@/lib/vote/http";

type Context = { params: Promise<{ code: string; id: string }> };

/** 查房間，並讀出網址上的花費和版本。 */
async function resolveItem(
  request: Request,
  { params }: Context,
): Promise<{ ok: true; room: RoomRecord; item: TripItemRef } | { ok: false; response: Response }> {
  const { code, id } = await params;
  const roomCheck = await resolveTripRoom(request, code);
  if (!roomCheck.ok) {
    return roomCheck;
  }
  if (!isValidUuid(id)) {
    return { ok: false, response: dbErrorResponse("item_not_found") };
  }
  const revision = tripItemRevisionSchema.safeParse(
    new URL(request.url).searchParams.get("revision"),
  );
  if (!revision.success) {
    return { ok: false, response: jsonResponse({ error: "invalid_input" }, 400) };
  }
  return { ok: true, room: roomCheck.room, item: { id, revision: revision.data } };
}

export async function PUT(request: Request, context: Context) {
  const target = await resolveItem(request, context);
  if (!target.ok) {
    return target.response;
  }
  const parsed = tripItemBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return jsonResponse({ error: "invalid_input" }, 400);
  }

  const res = await saveTripItem(target.room.id, target.item, parsed.data);
  return res.ok ? jsonResponse({ id: res.id }) : dbErrorResponse(res.reason);
}

export async function DELETE(request: Request, context: Context) {
  const target = await resolveItem(request, context);
  if (!target.ok) {
    return target.response;
  }

  const res = await deleteTripItem(target.room.id, target.item);
  return res.ok ? jsonResponse({ id: res.id }) : dbErrorResponse(res.reason);
}
