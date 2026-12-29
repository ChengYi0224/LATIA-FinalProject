"use client";

import { useState } from "react";
import { MinusIcon, PlusIcon } from "@/components/icons";

interface StepperProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  editable?: boolean;
  /** 一次改好幾個、原本各不相同時顯示「—」，沒去動就不變。 */
  mixed?: boolean;
  disabled?: boolean;
  suffix?: string;
  ariaLabel: string;
  onChange: (value: number) => void;
  className?: string;
}

export function Stepper({
  value,
  min = 0,
  max = 99,
  step = 1,
  editable = false,
  mixed = false,
  disabled = false,
  suffix,
  ariaLabel,
  onChange,
  className = "",
}: StepperProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const clamp = (next: number) => Math.max(min, Math.min(max, next));

  const decrement = () => {
    setDraft(null);
    onChange(clamp(value - step));
  };

  const increment = () => {
    setDraft(null);
    onChange(clamp(value + step));
  };

  const commitDraft = (raw: string) => {
    const cleaned = raw.trim();
    if (!cleaned) {
      setDraft(null);
      return;
    }
    const parsed = Number(cleaned);
    if (Number.isInteger(parsed)) {
      onChange(parsed);
    }
    setDraft(null);
  };

  return (
    <div
      className={`inline-flex items-center rounded-[var(--r-control)] bg-[var(--control)] p-0.5 ${className}`}
      role="group"
      aria-label={ariaLabel}
    >
      <button
        type="button"
        onClick={decrement}
        disabled={disabled || value <= min}
        aria-label={`減少${ariaLabel}`}
        className="flex h-[34px] w-[36px] items-center justify-center rounded-[var(--r-sm)] text-[var(--muted)] transition-all duration-150 hover:bg-[var(--control-hover)] hover:text-[var(--text)] active:scale-90 disabled:opacity-35 disabled:hover:bg-transparent"
      >
        <MinusIcon className="h-4 w-4" />
      </button>
      {editable ? (
        <input
          type="text"
          inputMode="numeric"
          aria-label={ariaLabel}
          disabled={disabled}
          value={draft ?? (mixed ? "—" : String(value))}
          onFocus={(event) => {
            setDraft(mixed ? "" : String(value));
            event.currentTarget.select();
          }}
          onChange={(event) => {
            const next = event.target.value.replace(/[^\d-]/g, "");
            setDraft(next);
            const parsed = Number(next);
            if (next !== "" && next !== "-" && Number.isInteger(parsed)) {
              onChange(parsed);
            }
          }}
          onBlur={(event) => commitDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.currentTarget.blur();
            }
          }}
          className="h-[34px] w-[46px] bg-transparent text-center text-[15px] font-semibold text-[var(--text)] outline-none"
        />
      ) : (
        <output
          key={value}
          aria-live="polite"
          className="num-pop min-w-[30px] px-1 text-center text-[15px] font-semibold text-[var(--text)]"
        >
          {value}
          {suffix ? (
            <span className="ml-0.5 text-[13px] font-normal text-[var(--muted)]">
              {suffix}
            </span>
          ) : null}
        </output>
      )}
      {editable && suffix ? (
        <span className="-ml-1 pr-1 text-[13px] text-[var(--muted)]">{suffix}</span>
      ) : null}
      <button
        type="button"
        onClick={increment}
        disabled={disabled || value >= max}
        aria-label={`增加${ariaLabel}`}
        className="flex h-[34px] w-[36px] items-center justify-center rounded-[var(--r-sm)] text-[var(--muted)] transition-all duration-150 hover:bg-[var(--control-hover)] hover:text-[var(--text)] active:scale-90 disabled:opacity-35 disabled:hover:bg-transparent"
      >
        <PlusIcon className="h-4 w-4" />
      </button>
    </div>
  );
}
