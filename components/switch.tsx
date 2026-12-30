interface SwitchProps {
  checked: boolean;
  label: string;
  onToggle: () => void;
  disabled?: boolean;
  /** 展開的內容的 id。 */
  controls?: string;
  /** 後台清單裡每一列都有開關時用小的，打開時是低飽和的顏色，才不會整排都很亮。 */
  small?: boolean;
}

/** 開關。 */
export function Switch({
  checked,
  label,
  onToggle,
  disabled = false,
  controls,
  small = false,
}: SwitchProps) {
  const trackOn = small
    ? "bg-[var(--ok-bg)] ring-1 ring-inset ring-[var(--ok)]/45"
    : "bg-[var(--accent)]";
  const thumb = small
    ? `h-[16px] w-[16px] ${
        checked ? "translate-x-[16px] bg-[var(--ok)]" : "translate-x-0 bg-[var(--muted)]"
      }`
    : `h-[22px] w-[22px] bg-[var(--text)] ${checked ? "translate-x-[18px]" : "translate-x-0"}`;

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-controls={controls}
      aria-label={label}
      disabled={disabled}
      onClick={onToggle}
      className={`relative shrink-0 rounded-full transition-colors duration-200 active:scale-[0.96] disabled:opacity-45 ${
        small ? "h-[22px] w-[38px]" : "h-[28px] w-[46px]"
      } ${checked ? trackOn : "bg-[var(--control-hover)]"}`}
    >
      <span
        className={`absolute top-[3px] left-[3px] rounded-full shadow-sm transition-transform duration-200 ease-[var(--ease-spring)] ${thumb}`}
      />
    </button>
  );
}
