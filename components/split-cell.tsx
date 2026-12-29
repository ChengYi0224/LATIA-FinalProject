"use client";

import { CheckBox } from "@/components/check-box";
import { formatAmount } from "@/components/bill-view";
import { Stepper } from "@/components/stepper";
import { SHARE_WEIGHT_MAX } from "@/lib/validation/room";

interface SplitCellProps {
  label: string;
  /** 名字後面的淡色字，例如「我」。 */
  tag?: string;
  /** 沒給就不顯示金額。null 是還算不出來。 */
  amount?: number | null;
  ariaLabel: string;
  count: number | "mixed";
  /** 平分用勾選框，其他用「− 1 ＋」。 */
  counted: boolean;
  onChange: (count: number) => void;
}

/** 一個人在一個品項的份數，用在品項底下、名單底下和一次分好幾個品項的視窗。 */
export function SplitCell({
  label,
  tag,
  amount,
  ariaLabel,
  count,
  counted,
  onChange,
}: SplitCellProps) {
  return (
    <div className="flex min-h-[44px] items-center justify-between gap-2 py-1.5">
      <span className="min-w-0 flex-1 truncate text-[14px] text-[var(--text)]">
        {label}
        {tag ? (
          <span className="ml-1.5 text-[12px] text-[var(--faint)]">{tag}</span>
        ) : null}
      </span>
      <div className="flex shrink-0 items-center gap-2.5">
        {amount === undefined ? null : (
          <span className="min-w-[56px] text-right text-[13px] tabular-nums text-[var(--muted)]">
            {amount === null ? "—" : formatAmount(amount)}
          </span>
        )}
        {counted ? (
          <Stepper
            value={count === "mixed" ? 0 : count}
            mixed={count === "mixed"}
            min={0}
            max={SHARE_WEIGHT_MAX}
            editable
            ariaLabel={`${ariaLabel} 份數`}
            onChange={onChange}
          />
        ) : (
          <button
            type="button"
            role="checkbox"
            aria-checked={count === "mixed" ? "mixed" : count > 0}
            aria-label={ariaLabel}
            onClick={() => onChange(count === "mixed" || count === 0 ? 1 : 0)}
            className="-m-2.5 p-2.5 transition-transform duration-150 active:scale-90"
          >
            <CheckBox checked={count === "mixed" ? "mixed" : count > 0} />
          </button>
        )}
      </div>
    </div>
  );
}
