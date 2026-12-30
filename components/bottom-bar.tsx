import type { ReactNode } from "react";

interface BottomBarProps {
  /** 貓不站在這裡時設成 false，例如品項頁的貓站在「AI 讀收據」上。 */
  catHome?: boolean;
  children: ReactNode;
}

/** 固定在畫面底部的按鈕列，例如「下一步」「儲存」。 */
export function BottomBar({ catHome = true, children }: BottomBarProps) {
  return (
    <div
      data-cat={catHome ? "home" : undefined}
      className="sticky bottom-0 -mx-5 border-t border-[var(--line)]/70 bg-[var(--bg)]/90 px-5 pt-3 pb-[max(16px,env(safe-area-inset-bottom))] backdrop-blur-md"
    >
      {children}
    </div>
  );
}
