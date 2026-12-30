import type { ReactNode } from "react";

interface RowIconButtonProps {
  ariaLabel: string;
  onClick: () => void;
  children: ReactNode;
}

/** 清單每一列右邊只有圖示的按鈕，例如移除、修改。 */
export function RowIconButton({ ariaLabel, onClick, children }: RowIconButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      // 圖示比按鈕小，往右移才會貼齊清單的右邊線
      className="last:-mr-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--faint)] transition-colors hover:bg-[var(--control)] hover:text-[var(--text)]"
    >
      {children}
    </button>
  );
}
