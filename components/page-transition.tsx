import { ViewTransition, type ReactNode } from "react";

interface PageTransitionProps {
  children: ReactNode;
  className?: string;
  wide?: boolean;
}

/**
 * 結合 React ViewTransition（換頁方向動畫）與初次載入進場動畫。
 */
export function PageTransition({
  children,
  className = "",
  wide = false,
}: PageTransitionProps) {
  const shellClass = wide ? "app-shell app-shell--wide" : "app-shell";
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
      <main className={`${shellClass} page-enter ${className}`}>{children}</main>
    </ViewTransition>
  );
}
