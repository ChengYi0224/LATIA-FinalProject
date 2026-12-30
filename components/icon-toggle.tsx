"use client";

import type { ReactNode } from "react";
import { EqualIcon, RatioIcon } from "@/components/icons";
import { Tooltip } from "@/components/tooltip";

/** 只有圖示的切換按鈕。 */
export function IconToggle({
  label,
  align,
  onClick,
  children,
}: {
  label: string;
  align: "start" | "end";
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip content={label} align={align}>
      <button
        type="button"
        aria-label={label}
        onClick={onClick}
        className="inline-flex h-8 w-10 items-center justify-center rounded-full bg-[var(--control)] text-[var(--text)] transition-all duration-150 hover:bg-[var(--control-hover)] active:scale-90 [&>svg]:h-[15px] [&>svg]:w-[15px]"
      >
        {children}
      </button>
    </Tooltip>
  );
}

/** 平分和按比例的切換，圖示是現在的分法。 */
export function SplitModeButton({ isRatio, onClick }: { isRatio: boolean; onClick: () => void }) {
  return (
    <IconToggle label={isRatio ? "按比例" : "平分"} align="end" onClick={onClick}>
      {isRatio ? <RatioIcon /> : <EqualIcon />}
    </IconToggle>
  );
}
