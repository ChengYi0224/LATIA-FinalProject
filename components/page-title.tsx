import type { ReactNode } from "react";

/** 頁面最上面的大標題。 */
export function PageTitle({ children }: { children: ReactNode }) {
  return (
    <h1
      className="stagger-item mb-5 text-[28px] font-bold leading-[1.2] tracking-[-0.015em] wrap-anywhere"
      style={{ ["--i" as string]: 0 }}
    >
      {children}
    </h1>
  );
}
