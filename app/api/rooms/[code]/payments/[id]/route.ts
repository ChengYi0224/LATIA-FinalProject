import {
  deleteTripPayment,
  saveTripPayment,
  type TripRecordRef,
} from "@/lib/db/trip";
import type { RoomRecord } from "@/lib/db/types";
import { resolveTripActor, resolveTripRoom } from "@/lib/trip/http";
import {
  tripPaymentBodySchema,
  tripRevisionSchema,
} from "@/lib/validation/room";
import { isValidUuid } from "@/lib/validation/vote";
import { dbErrorResponse, jsonResponse } from "@/lib/vote/http";

type Context = { params: Promise<{ code: string; id: string }> };

/** 查房間，並讀出網址上的付款紀錄和版本。 */
async function resolvePayment(
  request: Request,
  { params }: Context,
): Promise<
  | { ok: true; room: RoomRecord; payment: TripRecordRef }
  | { ok: false; response: Response }
> {
  const { code, id } = await params;
  const roomCheck = await resolveTripRoom(request, code);
  if (!roomCheck.ok) {
    return roomCheck;
  }
  if (!isValidUuid(id)) {
    return { ok: false, response: dbErrorResponse("payment_not_found") };
  }
  const revision = tripRevisionSchema.safeParse(
    new URL(request.url).searchParams.get("revision"),
  );
  if (!revision.success) {
    return { ok: false, response: jsonResponse({ error: "invalid_input" }, 400) };
  }
  return {
    ok: true,
    room: roomCheck.room,
    payment: { id, revision: revision.data },
  };
}

/** 修改一筆付款紀錄。非房主須為原本的付款人或收款人（且改完仍須包含自己），房主帶 x-owner-key 都能改。 */
export async function PUT(request: Request, context: Context) {
  const target = await resolvePayment(request, context);
  if (!target.ok) {
    return target.response;
  }

  const parsed = tripPaymentBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return jsonResponse({ error: "invalid_input" }, 400);
  }
  const { editorId, ...payment } = parsed.data;
  const actorCheck = resolveTripActor(request, target.room, editorId);
  if (!actorCheck.ok) {
    return actorCheck.response;
  }

  const res = await saveTripPayment(target.room.id, target.payment, actorCheck.actor, payment);
  return res.ok ? jsonResponse({ id: res.id }) : dbErrorResponse(res.reason);
}

/** 刪除一筆付款紀錄。非房主須帶 actorId，且只能是付錢的人或收錢的人。 */
export async function DELETE(request: Request, context: Context) {
  const target = await resolvePayment(request, context);
  if (!target.ok) {
    return target.response;
  }

  const actorId = new URL(request.url).searchParams.get("actorId");
  if (actorId !== null && !isValidUuid(actorId)) {
    return jsonResponse({ error: "invalid_input" }, 400);
  }
  const actorCheck = resolveTripActor(request, target.room, actorId);
  if (!actorCheck.ok) {
    return actorCheck.response;
  }

  const res = await deleteTripPayment(target.room.id, target.payment, actorCheck.actor);
  return res.ok ? jsonResponse({ id: res.id }) : dbErrorResponse(res.reason);
}
