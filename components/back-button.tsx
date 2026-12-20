"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { BackIcon } from "@/components/icons";

let internalNavDepth = 0;
let popstateBound = false;

function handlePopState(): void {
  internalNavDepth = Math.max(0, internalNavDepth - 1);
}

/** 記錄應用程式內的路由前進，讓上一頁按鈕能與手機返回鍵行為一致且不會退回外部網站。 */
export function markInternalNav(): void {
  if (typeof window !== "undefined" && !popstateBound) {
    window.addEventListener("popstate", handlePopState);
    popstateBound = true;
  }
  internalNavDepth += 1;
}

export function canUseHistoryBack(): boolean {
  return internalNavDepth > 0;
}

export function resetInternalNavForTest(): void {
  internalNavDepth = 0;
}

interface BackButtonProps {
  href?: string;
  onClick?: () => void;
  /** 開啟時：若從站內導進來就走 router.back()，直接開網址則 replace 到 href。 */
  preferHistoryBack?: boolean;
  ariaLabel?: string;
}

export function BackButton({
  href,
  onClick,
  preferHistoryBack = false,
  ariaLabel = "上一頁",
}: BackButtonProps) {
  const router = useRouter();
  const className =
    "-ml-2 inline-flex h-9 w-9 items-center justify-center rounded-full text-[var(--muted)] transition-all duration-150 hover:bg-[var(--control)] hover:text-[var(--text)] active:scale-90";

  if (href && !onClick && !preferHistoryBack) {
    return (
      <Link
        href={href}
        transitionTypes={["nav-back"]}
        aria-label={ariaLabel}
        className={className}
      >
        <BackIcon />
      </Link>
    );
  }

  const handleClick = () => {
    if (onClick) {
      onClick();
      return;
    }
    if (preferHistoryBack && canUseHistoryBack()) {
      router.back();
      return;
    }
    if (href) {
      router.replace(href, { transitionTypes: ["nav-back"] });
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label={ariaLabel}
      className={className}
    >
      <BackIcon />
    </button>
  );
}
