"use client";

import { useId, useState, type ReactNode } from "react";
import { ChevronDownIcon } from "@/components/icons";

interface CollapsibleProps {
  label: string;
  /** 摺疊標題右側的簡短狀態值（例如門檻人數）。 */
  summary?: string;
  variant?: "chevron" | "switch";
  /** 跟「服務費」這類開關列同樣的字級與高度。 */
  prominent?: boolean;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
  className?: string;
}

export function Collapsible({
  label,
  summary,
  variant = "chevron",
  prominent = false,
  defaultOpen = false,
  open: controlledOpen,
  onOpenChange,
  children,
  className = "",
}: CollapsibleProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const contentId = useId();
  const isOpen = controlledOpen ?? uncontrolledOpen;

  const toggle = () => {
    const next = !isOpen;
    if (controlledOpen === undefined) {
      setUncontrolledOpen(next);
    }
    onOpenChange?.(next);
  };

  return (
    <div className={className}>
      {variant === "switch" ? (
        <div className="flex min-h-[48px] items-center justify-between gap-3">
          <span className="text-[15px] text-[var(--text)]">{label}</span>
          <button
            type="button"
            role="switch"
            aria-checked={isOpen}
            aria-controls={contentId}
            aria-label={label}
            onClick={toggle}
            className={`relative h-[28px] w-[46px] shrink-0 rounded-full transition-colors duration-200 active:scale-[0.96] ${
              isOpen ? "bg-[var(--accent)]" : "bg-[var(--control)]"
            }`}
          >
            <span
              className={`absolute top-[3px] left-[3px] h-[22px] w-[22px] rounded-full bg-[var(--text)] shadow-sm transition-transform duration-200 ease-[var(--ease-spring)] ${
                isOpen ? "translate-x-[18px]" : "translate-x-0"
              }`}
            />
          </button>
        </div>
      ) : (
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls={contentId}
          onClick={toggle}
          className={`flex w-full items-center justify-between gap-3 text-left transition-colors ${
            prominent
              ? "min-h-[48px] text-[15px] text-[var(--text)]"
              : "min-h-[42px] text-[14px] text-[var(--muted)] hover:text-[var(--text)]"
          }`}
        >
          <span>{label}</span>
          <span className="flex items-center gap-2">
            {summary ? (
              <span className="text-[13px] text-[var(--faint)]">{summary}</span>
            ) : null}
            <ChevronDownIcon
              className={`h-4 w-4 text-[var(--faint)] transition-transform duration-200 ${
                isOpen ? "rotate-180 text-[var(--muted)]" : "rotate-0"
              }`}
            />
          </span>
        </button>
      )}
      <div
        id={contentId}
        data-open={isOpen ? "true" : "false"}
        aria-hidden={!isOpen}
        inert={!isOpen}
        className="collapse-grid"
      >
        <div className="collapse-inner">
          <div className="pt-2 pb-1">{children}</div>
        </div>
      </div>
    </div>
  );
}
