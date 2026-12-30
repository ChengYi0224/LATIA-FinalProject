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

interface SelectAllButtonProps {
  allPicked: boolean;
  /** 傳入現在要全部勾起來，還是全部取消。 */
  onChange: (pickAll: boolean) => void;
  /** 同一頁有好幾個時，寫是哪個品項或哪個人的。 */
  target?: string;
  disabled?: boolean;
  className?: string;
}

/** 「全選」，全部勾起來之後變成「取消全選」。 */
export function SelectAllButton({
  allPicked,
  onChange,
  target,
  disabled,
  className,
}: SelectAllButtonProps) {
  const label = allPicked ? "取消全選" : "全選";
  return (
    <TextButton
      ariaLabel={target ? `${target} ${label}` : undefined}
      disabled={disabled}
      className={className}
      onClick={() => onChange(!allPicked)}
    >
      {label}
    </TextButton>
  );
}
