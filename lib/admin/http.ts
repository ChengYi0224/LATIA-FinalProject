import { openAdminSession } from "@/lib/db/admin";
import type { AdminDb } from "@/lib/db/types";
import { dbErrorResponse, isForeignWrite, jsonResponse } from "@/lib/vote/http";

/** 驗證後台管理員 cookie session，並在回應中套用更新後的 auth cookies 與快取標頭。 */
export async function withAdminAuth(
  request: Request,
  handler: (db: AdminDb) => Promise<Response>,
): Promise<Response> {
  if (isForeignWrite(request)) {
    return dbErrorResponse("forbidden");
  }

  const session = await openAdminSession(request);
  if (!session.ok) {
    return session.applyCookies(dbErrorResponse(session.reason));
  }

  const response = await handler(session.db);
  return session.applyCookies(response);
}

/** 解析 JSON body，解析失敗時回傳 400 invalid_input。 */
export async function readJsonBody(
  request: Request,
): Promise<{ ok: true; data: unknown } | { ok: false; response: Response }> {
  try {
    const data = await request.json();
    return { ok: true, data };
  } catch {
    return { ok: false, response: jsonResponse({ error: "invalid_input" }, 400) };
  }
}
