"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

interface PopoverProps {
  trigger: ReactNode;
  triggerAriaLabel: string;
  align?: "start" | "end";
  widthClassName?: string;
  onOpenChange?: (open: boolean) => void;
  children: (close: () => void) => ReactNode;
}

export function Popover({
  trigger,
  triggerAriaLabel,
  align = "end",
  widthClassName = "w-[176px]",
  onOpenChange,
  children,
}: PopoverProps) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const onOpenChangeRef = useRef(onOpenChange);

  useLayoutEffect(() => {
    onOpenChangeRef.current = onOpenChange;
  }, [onOpenChange]);

  useLayoutEffect(() => {
    onOpenChangeRef.current?.(open);
    if (open) {
      panelRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [open]);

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
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", handleOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("pointerdown", handleOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [open]);

  const close = () => setOpen(false);

  return (
    <div ref={wrapRef} className="relative inline-flex shrink-0">
      <button
        type="button"
        aria-label={triggerAriaLabel}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-haspopup="menu"
        onClick={() => setOpen((prev) => !prev)}
        className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--muted)] transition-all duration-150 hover:bg-[var(--control)] hover:text-[var(--text)] active:scale-95"
      >
        {trigger}
      </button>
      {open ? (
        <div
          ref={panelRef}
          id={menuId}
          role="menu"
          className={`popover-panel scroll-mb-28 absolute top-[calc(100%+8px)] z-30 ${widthClassName} rounded-[14px] border border-[var(--line-bright)] bg-[var(--control)] p-1.5 shadow-[0_14px_38px_rgba(0,0,0,0.5)] ${
            align === "end" ? "right-0" : "left-0"
          }`}
        >
          {children(close)}
        </div>
      ) : null}
    </div>
  );
}
