/** 勾選框的外觀，放在 role="checkbox" 的按鈕裡用。mixed 是選的那幾個裡有的有、有的沒有。 */
export function CheckBox({ checked }: { checked: boolean | "mixed" }) {
  return (
    <span
      aria-hidden="true"
      className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[6px] border-[1.5px] transition-all duration-150 ${
        checked === true
          ? "border-[var(--text)] bg-[var(--text)]"
          : "border-[var(--faint)] bg-transparent"
      }`}
    >
      {checked === "mixed" ? (
        <span className="h-[2px] w-2.5 rounded-full bg-[var(--text)]" />
      ) : null}
    </span>
  );
}
