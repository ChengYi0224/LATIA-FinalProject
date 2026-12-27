import { openAdminSession } from "@/lib/db/admin";
import type { AdminDb } from "@/lib/db/types";
import { dbErrorResponse, jsonResponse } from "@/lib/vote/http";

/**
 * 判斷是不是別的網站代替管理員送出的寫入請求。
 * 登入 cookie 是 SameSite=Lax，同網域底下其他子網域的網頁送出時仍會帶上，所以要另外擋。
 */
function isForeignWrite(request: Request): boolean {
  if (request.method === "GET" || request.method === "HEAD") {
    return false;
  }
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite !== null) {
    return fetchSite !== "same-origin";
  }
  // 舊瀏覽器沒有 Sec-Fetch-Site，改比對 Origin。兩個都沒有就不是瀏覽器送的
  const origin = request.headers.get("origin");
  if (origin === null) {
    return false;
  }
  const url = new URL(request.url);
  const host = request.headers.get("host") ?? url.host;
  const protocol = request.headers.get("x-forwarded-proto") ?? url.protocol.slice(0, -1);
  return origin !== new URL(`${protocol}://${host}`).origin;
}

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
