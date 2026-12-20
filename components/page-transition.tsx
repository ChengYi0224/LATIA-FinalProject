import { ViewTransition, type ReactNode } from "react";

interface PageTransitionProps {
  children: ReactNode;
  className?: string;
}

/**
 * 結合 React ViewTransition（換頁方向動畫）與初次載入進場動畫。
 */
export function PageTransition({
  children,
  className = "",
}: PageTransitionProps) {
  return (
    <ViewTransition
      enter={{
        "nav-forward": "nav-forward",
        "nav-back": "nav-back",
        default: "none",
      }}
      exit={{
        "nav-forward": "nav-forward",
        "nav-back": "nav-back",
        default: "none",
      }}
      default="none"
    >
      <main className={`app-shell page-enter ${className}`}>{children}</main>
    </ViewTransition>
  );
}
