"use client";

import { useId, useState, type ReactNode } from "react";
import { ChevronDownIcon } from "@/components/icons";
import { Switch } from "@/components/switch";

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
          <Switch checked={isOpen} label={label} controls={contentId} onToggle={toggle} />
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
      <CollapsePanel id={contentId} open={isOpen}>
        {children}
      </CollapsePanel>
    </div>
  );
}

interface CollapsePanelProps {
  id: string;
  open: boolean;
  children: ReactNode;
}

/** 展開和收合的內容。按鈕在別的地方時單獨用，例如清單的列。 */
export function CollapsePanel({ id, open, children }: CollapsePanelProps) {
  return (
    <div
      id={id}
      data-open={open ? "true" : "false"}
      aria-hidden={!open}
      inert={!open}
      className="collapse-grid"
    >
      <div className="collapse-inner">
        <div className="pt-2 pb-1">{children}</div>
      </div>
    </div>
  );
}
