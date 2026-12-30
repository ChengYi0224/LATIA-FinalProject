"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signOutAdmin } from "@/components/client/supabase-browser";
import { EmptyState } from "@/components/empty-state";
import { useToast } from "@/components/toast";

export function AdminForbiddenScreen() {
  const router = useRouter();
  const { showToast } = useToast();
  const [signingOut, setSigningOut] = useState(false);

  const handleSignOut = async () => {
    setSigningOut(true);
    const ok = await signOutAdmin();
    setSigningOut(false);
    if (!ok) {
      showToast("登出失敗");
      return;
    }
    router.replace("/admin/login");
    router.refresh();
  };

  return (
    <div className="flex flex-1 flex-col items-center justify-center py-12">
      <EmptyState
        title="沒有權限"
        className="w-full max-w-[380px]"
        action={
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleSignOut}
              disabled={signingOut}
              className="btn-base btn-primary btn-sm"
            >
              {signingOut ? "登出中" : "登出"}
            </button>
            <Link href="/" className="btn-base btn-sm">
              回首頁
            </Link>
          </div>
        }
      />
    </div>
  );
}
