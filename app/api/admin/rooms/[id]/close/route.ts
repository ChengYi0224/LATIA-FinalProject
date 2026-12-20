import { withAdminAuth } from "@/lib/admin/http";
import { isValidUuid } from "@/lib/validation/vote";
import { dbErrorResponse, jsonResponse } from "@/lib/vote/http";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return withAdminAuth(request, async (db) => {
    if (!isValidUuid(id)) {
      return jsonResponse({ error: "not_found" }, 404);
    }

    const result = await db.closeRoom(id);
    if (!result.ok) {
      return dbErrorResponse(result.reason);
    }

    return jsonResponse({
      status: "ok",
      id: result.data.id,
      roomStatus: result.data.roomStatus,
    });
  });
}
