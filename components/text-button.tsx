import type { ReactNode } from "react";

interface TextButtonProps {
  onClick: () => void;
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}

/** 清單上方的文字按鈕，例如「選取」「全部清除」。用淡色，和品項、名字分得開。 */
export function TextButton({
  onClick,
  ariaLabel,
  disabled = false,
  className = "",
  children,
}: TextButtonProps) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onClick}
      className={`-mx-2.5 shrink-0 px-2.5 py-2 action-link-muted text-[14px] font-medium transition-colors disabled:opacity-40 ${className}`}
    >
      {children}
    </button>
  );
}
