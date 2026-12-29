import { claimItems } from "@/lib/db/bill";
import { claimItemsBodySchema } from "@/lib/validation/room";
import { isValidUuid } from "@/lib/validation/vote";
import {
  dbErrorResponse,
  isForeignWrite,
  jsonResponse,
  resolveRoom,
} from "@/lib/vote/http";

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ code: string; id: string }> },
) {
  if (isForeignWrite(request)) {
    return dbErrorResponse("forbidden");
  }

  const { code, id } = await params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "invalid_input" }, 400);
  }

  const parsed = claimItemsBodySchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "invalid_input" }, 400);
  }

  if (!isValidUuid(id)) {
    return jsonResponse({ error: "not_found" }, 404);
  }

  const roomCheck = await resolveRoom(code);
  if (!roomCheck.ok) {
    return roomCheck.response;
  }

  const result = await claimItems(roomCheck.room.id, id, parsed.data.claims);
  if (!result.ok) {
    return dbErrorResponse(result.reason);
  }

  return jsonResponse({ status: "ok" });
}
