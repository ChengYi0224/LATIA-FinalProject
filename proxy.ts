import { NextResponse, type NextRequest } from "next/server";

const SUPABASE_AUTH_COOKIE_PATTERN = /^sb-.+-auth-token(?:\.\d+)?$/;

/** 檢查 cookie 名稱是否包含 Supabase auth session cookie（含分塊格式）。 */
export function hasSupabaseAuthCookie(cookieNames: Iterable<string>): boolean {
  for (const name of cookieNames) {
    if (SUPABASE_AUTH_COOKIE_PATTERN.test(name)) {
      return true;
    }
  }
  return false;
}

/** 未帶登入 cookie 造訪 /admin 時直接導向 /admin/login；真正授權由頁面與 API 驗證。 */
export function proxy(request: NextRequest) {
  const cookieNames = request.cookies.getAll().map((cookie) => cookie.name);
  if (!hasSupabaseAuthCookie(cookieNames)) {
    const loginUrl = new URL("/admin/login", request.url);
    return NextResponse.redirect(loginUrl);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/admin"],
};
