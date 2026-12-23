"use client";

import { useEffect, useRef, useState } from "react";
import { CheckIcon, CopyIcon } from "@/components/icons";
import { useToast } from "@/components/toast";

interface CopyableProps {
  /** 實際寫入剪貼簿的內容。 */
  value: string;
  /** 畫面上顯示的文字；未提供時顯示 value。 */
  label?: string;
  /** 無障礙標籤。 */
  ariaLabel?: string;
  /** 複製成功時的 Toast 文字。 */
  toastMessage?: string;
  /** 複製成功後通知外面。 */
  onCopied?: () => void;
  /** 顯示方式：預設整列按鈕，mono 適合代碼與網址。 */
  mono?: boolean;
  /** 是否以置中代碼條樣式顯示。 */
  variant?: "default" | "code";
  className?: string;
}

export async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }
  if (typeof document === "undefined") {
    return false;
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function Copyable({
  value,
  label,
  ariaLabel,
  toastMessage = "已複製",
  onCopied,
  mono = false,
  variant = "default",
  className = "",
}: CopyableProps) {
  const { showToast } = useToast();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    const ok = await copyText(value);
    if (!ok) {
      showToast("複製失敗");
      return;
    }
    setCopied(true);
    showToast(toastMessage);
    onCopied?.();
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => setCopied(false), 1400);
  };

  const displayText = label ?? value;

  if (variant === "code") {
    return (
      <button
        type="button"
        onClick={handleCopy}
        aria-label={ariaLabel ?? `複製 ${displayText}`}
        className={`group flex h-12 w-full items-center justify-between gap-3 rounded-[var(--r-control)] border border-[var(--line)] bg-[var(--surface)] px-4 text-left transition-all duration-150 hover:border-[var(--line-bright)] hover:bg-[var(--surface-raised)] active:scale-[0.98] ${className}`}
      >
        <span className="text-[13px] text-[var(--faint)]">代碼</span>
        <span className="flex-1 text-center text-[19px] font-semibold tracking-[0.26em] text-[var(--text)]">
          {displayText}
        </span>
        <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--muted)] transition-colors group-hover:text-[var(--text)]">
          {copied ? (
            <CheckIcon className="h-[18px] w-[18px] text-[var(--ok)] check-draw" />
          ) : (
            <CopyIcon className="h-[18px] w-[18px]" />
          )}
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={ariaLabel ?? `複製 ${displayText}`}
      className={`group flex h-12 w-full min-w-0 items-center justify-between gap-3 rounded-[var(--r-control)] border border-[var(--line)] bg-[var(--surface)] px-3.5 text-left transition-all duration-150 hover:border-[var(--line-bright)] hover:bg-[var(--surface-raised)] active:scale-[0.98] ${className}`}
    >
      <span
        className={`min-w-0 truncate text-[14px] text-[var(--muted)] transition-colors group-hover:text-[var(--text)] ${
          mono ? "tracking-[0.02em]" : ""
        }`}
      >
        {displayText}
      </span>
      <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--faint)] transition-colors group-hover:text-[var(--text)]">
        {copied ? (
          <CheckIcon className="h-[18px] w-[18px] text-[var(--ok)] check-draw" />
        ) : (
          <CopyIcon className="h-[18px] w-[18px]" />
        )}
      </span>
    </button>
  );
}
