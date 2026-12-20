import { withAdminAuth } from "@/lib/admin/http";
import { dbErrorResponse, jsonResponse } from "@/lib/vote/http";

export async function GET(request: Request) {
  return withAdminAuth(request, async (db) => {
    const result = await db.getStats();
    if (!result.ok) {
      return dbErrorResponse(result.reason);
    }
    return jsonResponse(result.data);
  });
}
