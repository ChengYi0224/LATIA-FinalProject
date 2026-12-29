import { NextResponse, type NextRequest } from "next/server";
import { getRoomByCode } from "@/lib/db/vote";
import { isValidRoomCode, normalizeRoomCode } from "@/lib/rooms/code";
import { isNonEmptyOwnerKey } from "@/lib/validation/vote";
import { verifyOwnerKey } from "@/lib/vote/crypto";

const SUPABASE_AUTH_COOKIE_PATTERN = /^sb-.+-auth-token(?:\.\d+)?$/;
const MANAGE_PREFIX = "/manage/";
const MANAGE_FORBIDDEN_PATH = "/manage/forbidden";

/** 檢查 cookie 名稱是否包含 Supabase auth session cookie（含分塊格式）。 */
export function hasSupabaseAuthCookie(cookieNames: Iterable<string>): boolean {
  for (const name of cookieNames) {
    if (SUPABASE_AUTH_COOKIE_PATTERN.test(name)) {
      return true;
    }
  }
  return false;
}

function decodeRoomCodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/** Rewrite 至呼叫 forbidden() 的頁面，由該頁回傳 HTTP 403 並顯示沒有權限畫面。 */
function rewriteManageForbidden(request: NextRequest): NextResponse {
  const response = NextResponse.rewrite(
    new URL(MANAGE_FORBIDDEN_PATH, request.url),
  );
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("X-Robots-Tag", "noindex");
  return response;
}

/** 驗證房主頁的房主金鑰；未帶金鑰或金鑰錯誤時回 HTTP 403 並顯示沒有權限畫面。 */
async function handleManageRequest(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  if (pathname === MANAGE_FORBIDDEN_PATH) {
    return NextResponse.next();
  }

  const ownerKey = request.nextUrl.searchParams.get("k")?.trim() ?? null;
  if (!isNonEmptyOwnerKey(ownerKey)) {
    return rewriteManageForbidden(request);
  }

  const decodedCode = decodeRoomCodeSegment(pathname.slice(MANAGE_PREFIX.length).split("/")[0]);
  if (decodedCode === null) {
    return NextResponse.next();
  }

  const code = normalizeRoomCode(decodedCode);
  if (!isValidRoomCode(code)) {
    return NextResponse.next();
  }

  try {
    const roomRes = await getRoomByCode(code);
    if (!roomRes.ok || !roomRes.room) {
      return NextResponse.next();
    }
    if (!verifyOwnerKey(ownerKey, roomRes.room.ownerKeyHash)) {
      return rewriteManageForbidden(request);
    }
    return NextResponse.next();
  } catch {
    console.error("[proxy:manage] room lookup failed");
    return NextResponse.next();
  }
}

/** 攔截 /admin 登入導向與 /manage/[code] 房主金鑰 403 檢查；頁面與 API 仍各自驗證權限。 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname.startsWith(MANAGE_PREFIX)) {
    return handleManageRequest(request);
  }

  const cookieNames = request.cookies.getAll().map((cookie) => cookie.name);
  if (!hasSupabaseAuthCookie(cookieNames)) {
    const loginUrl = new URL("/admin/login", request.url);
    return NextResponse.redirect(loginUrl);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/admin", "/manage/:code", "/manage/:code/edit"],
};
