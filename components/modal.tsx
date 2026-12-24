"use client";

import { useEffect, useEffectEvent, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface ModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children?: ReactNode;
  actions?: ReactNode;
  /** 貼在視窗上緣外側的裝飾。 */
  ornament?: ReactNode;
}

/**
 * 底部滑出確認視窗（桌面維持置中比例），取代瀏覽器內建 alert 與 confirm。
 */
export function Modal({ open, title, onClose, children, actions, ornament }: ModalProps) {
  const titleId = useId();
  const sheetRef = useRef<HTMLDivElement>(null);

  // onClose 每次重畫都是新的；放進相依會讓下面的 focus 重跑，搶走輸入框焦點
  const handleKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Escape") {
      onClose();
    }
  });

  useEffect(() => {
    if (!open) {
      return;
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sheetRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => handleKey(event);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!open) {
    return null;
  }

  // 頁面外框有進場動畫，放在裡面的話 fixed 只會蓋住外框
  return createPortal(
    <div
      className="modal-scrim fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-[2px]"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={sheetRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="modal-sheet relative w-full max-w-[440px] rounded-t-[var(--r-modal)] border border-b-0 border-[var(--line-bright)] bg-[var(--surface)] px-5 pt-6 pb-[max(20px,env(safe-area-inset-bottom))] outline-none shadow-[0_-16px_48px_rgba(0,0,0,0.45)]"
      >
        {ornament}
        <h3
          id={titleId}
          className="text-[20px] font-semibold leading-[1.3] text-[var(--text)]"
        >
          {title}
        </h3>
        {children ? <div className="mt-3 text-[15px] text-[var(--muted)]">{children}</div> : null}
        {actions ? <div className="mt-6 flex gap-2.5">{actions}</div> : null}
      </div>
    </div>,
    document.body,
  );
}
