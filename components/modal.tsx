"use client";

import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

/** 最後按的那顆按鈕的位置。按鈕所在的視窗可能已經換掉，所以按下去時就記。 */
let lastPressed: DOMRect | null = null;

if (typeof document !== "undefined") {
  document.addEventListener(
    "click",
    (event) => {
      const button = (event.target as Element | null)?.closest?.("button");
      if (button) {
        lastPressed = button.getBoundingClientRect();
      }
    },
    true,
  );
}

/** 和剛才那顆按鈕至少隔這麼遠，手指稍微偏掉也不會按到。 */
const SAFE_GAP = 16;

/** 剛打開的這段時間，連按的第二下會點到新出現的地方，先不處理。 */
const DOUBLE_TAP_MS = 400;

/** 記錄打開或狀態變化的時間，用來擋掉剛展開或移位時的連按；鍵盤操作（detail === 0）不擋。 */
export function useDoubleTapGuard(active: boolean, key?: unknown) {
  const openedAtRef = useRef(0);
  useLayoutEffect(() => {
    if (active) {
      openedAtRef.current = performance.now();
    }
  }, [active, key]);
  return (event: { detail: number }) =>
    active && event.detail > 0 && performance.now() - openedAtRef.current < DOUBLE_TAP_MS;
}

/** 確認視窗放哪裡，按鈕才不會疊在剛才按的那顆上。預設在底部，會疊到就往上移。 */
function findSafePlace(sheet: HTMLElement, actions: HTMLElement): "bottom" | "center" | "top" {
  const pressed = lastPressed;
  if (!pressed) {
    return "bottom";
  }
  // 視窗還在滑進來，用排版的高度算，不量動畫中的位置
  const height = sheet.offsetHeight;
  const tops = {
    bottom: window.innerHeight - height,
    center: (window.innerHeight - height) / 2,
    top: 0,
  };
  const isSafe = (place: keyof typeof tops) => {
    const top = tops[place] + actions.offsetTop;
    return (
      top - SAFE_GAP >= pressed.bottom || top + actions.offsetHeight + SAFE_GAP <= pressed.top
    );
  };
  return (["bottom", "center", "top"] as const).find(isSafe) ?? "bottom";
}

interface ModalProps {
  open: boolean;
  /** 確認才執行的視窗。按鈕會避開剛才按的那顆，連按兩下才不會直接確認。 */
  confirm?: boolean;
  title: string;
  /** 標題右邊的淡色小字。hideTitle 為 true 時不顯示。 */
  titleAside?: ReactNode;
  /** 內容本身已經看得出是什麼時不顯示標題，只唸給讀螢幕軟體。 */
  hideTitle?: boolean;
  onClose: () => void;
  children?: ReactNode;
  actions?: ReactNode;
  /** 貼在視窗上緣外側的裝飾。 */
  ornament?: ReactNode;
}

/**
 * 底部滑出確認視窗（桌面維持置中比例），取代瀏覽器內建 alert 與 confirm。
 */
export function Modal({
  open,
  confirm = false,
  title,
  titleAside,
  hideTitle = false,
  onClose,
  children,
  actions,
  ornament,
}: ModalProps) {
  const titleId = useId();
  const scrimRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const isTooSoon = useDoubleTapGuard(open && confirm);

  // onClose 每次重畫都是新的；放進相依會讓下面的 focus 重跑，搶走輸入框焦點
  const handleKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Escape" && !event.defaultPrevented) {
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

  // 畫出來之前就要決定位置，不然會看到它跳一下
  useLayoutEffect(() => {
    if (open && confirm && scrimRef.current && sheetRef.current && actionsRef.current) {
      scrimRef.current.dataset.place = findSafePlace(sheetRef.current, actionsRef.current);
    }
  }, [open, confirm]);

  if (!open) {
    return null;
  }

  // 頁面外框有進場動畫，放在裡面的話 fixed 只會蓋住外框
  return createPortal(
    <div
      ref={scrimRef}
      className="modal-scrim fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-[2px]"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isTooSoon(event)) {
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
        {!hideTitle && titleAside ? (
          <div className="flex items-center justify-between gap-3">
            <h3
              id={titleId}
              className="text-[20px] font-semibold leading-[1.3] text-[var(--text)]"
            >
              {title}
            </h3>
            <span className="shrink-0 text-[13px] text-[var(--muted)]">{titleAside}</span>
          </div>
        ) : (
          <h3
            id={titleId}
            className={
              hideTitle
                ? "sr-only"
                : "text-[20px] font-semibold leading-[1.3] text-[var(--text)]"
            }
          >
            {title}
          </h3>
        )}
        {children ? (
          <div className={`${hideTitle ? "" : "mt-3"} text-[15px] text-[var(--muted)]`}>{children}</div>
        ) : null}
        {actions ? <div ref={actionsRef} className="mt-6 flex gap-2.5">{actions}</div> : null}
      </div>
    </div>,
    document.body,
  );
}
