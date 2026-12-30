"use client";

import { CheckBox } from "@/components/check-box";
import { ListRow } from "@/components/list";
import { Stepper } from "@/components/stepper";
import { SHARE_WEIGHT_MAX } from "@/lib/validation/room";

interface SplitCellProps {
  label: string;
  /** 名字後面的淡色字，例如「我」。 */
  tag?: string;
  amount?: string;
  ariaLabel: string;
  count: number | "mixed";
  /** 平分用勾選框，其他用「− 1 ＋」。 */
  counted: boolean;
  onChange: (count: number) => void;
}

/** 一個人在一個品項的份數，是清單的一列。用在品項底下、名單底下和一次分好幾個品項的視窗。 */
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
    <ListRow
      name={label}
      tag={tag}
      values={[amount]}
      actions={
        counted ? (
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
        )
      }
    />
  );
}
