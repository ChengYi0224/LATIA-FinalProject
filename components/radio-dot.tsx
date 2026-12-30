/** 單選圓點的外觀，放在 role="radio" 的按鈕裡用。 */
export function RadioDot({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`h-[20px] w-[20px] shrink-0 rounded-full border-[1.5px] transition-all duration-150 ${
        checked
          ? "border-[var(--text)] bg-[var(--text)] shadow-[inset_0_0_0_4px_var(--bg)]"
          : "border-[var(--faint)]"
      }`}
    />
  );
}
