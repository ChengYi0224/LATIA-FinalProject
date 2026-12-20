"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

let browserClient: SupabaseClient | null = null;

/** 取得瀏覽器端 Supabase client；缺少公開環境變數時回傳 null。 */
export function getBrowserSupabaseClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    return null;
  }
  if (!browserClient) {
    browserClient = createBrowserClient(url, key);
  }
  return browserClient;
}

export type AdminSignInResult =
  | { ok: true }
  | { ok: false; message: string };

/** 使用 Email 與密碼登入後台，session 會寫入 cookie。 */
export async function signInAdmin(
  email: string,
  password: string,
): Promise<AdminSignInResult> {
  const client = getBrowserSupabaseClient();
  if (!client) {
    return { ok: false, message: "缺少登入設定" };
  }

  try {
    const { error } = await client.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) {
      if (error.status === 0 || error.name === "AuthRetryableFetchError") {
        return { ok: false, message: "連不上網路" };
      }
      if (error.status === 400 || error.status === 401) {
        return { ok: false, message: "帳號或密碼錯誤" };
      }
      return { ok: false, message: "暫時無法登入" };
    }
    return { ok: true };
  } catch {
    return { ok: false, message: "連不上網路" };
  }
}

/** 登出目前後台帳號並清除 auth cookie。 */
export async function signOutAdmin(): Promise<boolean> {
  const client = getBrowserSupabaseClient();
  if (!client) {
    return false;
  }
  try {
    const { error } = await client.auth.signOut();
    return !error;
  } catch {
    return false;
  }
}
