import { getTripByRoom, setTripSettlementMethod } from "@/lib/db/trip";
import { buildPublicTripDto, type PublicTripDto } from "@/lib/trip/http";
import { tripSettlementMethodBodySchema } from "@/lib/validation/room";
import {
  dbErrorResponse,
  isForeignWrite,
  jsonResponse,
  resolveAuthorizedRoom,
} from "@/lib/vote/http";

function isSameTransfers(a: PublicTripDto["transfers"], b: PublicTripDto["transfers"]): boolean {
  const key = (transfers: PublicTripDto["transfers"]) =>
    transfers
      .map(({ fromMemberId, toMemberId, amount }) => `${fromMemberId}>${toMemberId}:${amount}`)
      .sort()
      .join();
  return key(a) === key(b);
}

/** 房主切換旅行房間的結算方式。只有旅行房間有，其他房間回 404。 */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ code: string }> },
) {
  if (isForeignWrite(request)) {
    return dbErrorResponse("forbidden");
  }

  const { code } = await params;
  const authCheck = await resolveAuthorizedRoom(request, code);
  if (!authCheck.ok) {
    return authCheck.response;
  }

  if (authCheck.room.type !== "trip") {
    return dbErrorResponse("not_found");
  }

  const parsed = tripSettlementMethodBodySchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return jsonResponse({ error: "invalid_input" }, 400);
  }

  const { method, confirmed } = parsed.data;
  if (confirmed) {
    // 確認之後又有人記帳，換完會和他看到的不同，要再問一次
    const tripRes = await getTripByRoom(authCheck.room.id);
    if (!tripRes.ok) {
      return dbErrorResponse(tripRes.reason);
    }
    const next = buildPublicTripDto({ ...tripRes.trip, settlementMethod: method });
    if (!isSameTransfers(next.transfers, confirmed)) {
      return dbErrorResponse("stale");
    }
  }

  const res = await setTripSettlementMethod(authCheck.room.id, method, confirmed !== undefined);
  if (!res.ok) {
    return dbErrorResponse(res.reason);
  }

  return jsonResponse({ status: "ok", settlementMethod: res.settlementMethod });
}
