"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

interface TooltipProps {
  content: string;
  disabled?: boolean;
  align?: "start" | "center" | "end";
  children: ReactNode;
}

/**
 * 滑鼠移入、鍵盤聚焦或手機輕點時顯示短說明。
 * 包住停用按鈕時仍可觸發說明，取代瀏覽器內建 title 提示。
 */
export function Tooltip({
  content,
  disabled = false,
  align = "center",
  children,
}: TooltipProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const timerRef = useRef<number | null>(null);
  const touchRef = useRef(false);

  useLayoutEffect(() => {
    return () => {
      setOpen(false);
    };
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleOutside = (event: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", handleOutside);
    return () => {
      document.removeEventListener("pointerdown", handleOutside);
    };
  }, [open]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  if (disabled || !content) {
    return <>{children}</>;
  }

  const showTemporarily = () => {
    setOpen((prev) => {
      // 手機輕點會先觸發移入或聚焦，這時已經是打開的，不能再切換成關閉
      const next = touchRef.current || !prev;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      if (next) {
        timerRef.current = window.setTimeout(() => setOpen(false), 2400);
      }
      return next;
    });
  };

  return (
    <span
      ref={wrapRef}
      className="relative inline-flex"
      aria-describedby={open ? id : undefined}
      onPointerDown={(event) => {
        touchRef.current = event.pointerType !== "mouse";
      }}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      onClick={showTemporarily}
    >
      <span className="inline-flex [&>button:disabled]:pointer-events-none">
        {children}
      </span>
      <span
        id={id}
        role="tooltip"
        className={`pointer-events-none absolute bottom-[calc(100%+8px)] z-40 w-max max-w-[220px] rounded-[8px] border border-[var(--line-bright)] bg-[var(--control)] px-2.5 py-1.5 text-[12px] leading-[1.35] text-[var(--text)] shadow-[0_10px_28px_rgba(0,0,0,0.45)] transition-all duration-150 ${
          align === "end"
            ? "right-0"
            : align === "start"
              ? "left-0"
              : "left-1/2 -translate-x-1/2"
        } ${open ? "translate-y-0 opacity-100" : "translate-y-1 opacity-0"}`}
      >
        {content}
      </span>
    </span>
  );
}
