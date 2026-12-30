import { CheckIcon } from "@/components/icons";

interface CheckBoxProps {
  checked: boolean | "mixed";
  /** 勾誰付過錢用的，勾起來是綠底打勾。 */
  paid?: boolean;
}

/** 勾選框的外觀，放在 role="checkbox" 的按鈕裡用。mixed 是選的那幾個裡有的有、有的沒有。 */
export function CheckBox({ checked, paid = false }: CheckBoxProps) {
  if (paid) {
    return (
      <span
        aria-hidden="true"
        className={`flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-[6px] border-[1.5px] transition-all duration-150 ${
          checked === true
            ? "border-[var(--ok)] bg-[var(--ok)] text-[#111113]"
            : "border-[var(--faint)] bg-transparent"
        }`}
      >
        {checked === true ? <CheckIcon className="check-draw h-3 w-3 stroke-[3]" /> : null}
      </span>
    );
  }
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
