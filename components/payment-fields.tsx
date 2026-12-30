"use client";

import { useEffect, useRef, useState } from "react";
import type { PaymentInfo } from "@/components/client/bill-form";
import { readSavedPayments, removeSavedPayment } from "@/components/client/storage";
import { CloseIcon } from "@/components/icons";
import { useDoubleTapGuard } from "@/components/modal";

interface PaymentFieldsProps {
  value: PaymentInfo;
  errors?: Partial<PaymentInfo>;
  onChange: (patch: Partial<PaymentInfo>) => void;
}

/** 銀行代碼和帳號。點帳號會列出這台裝置用過的，可以選，也可以逐筆刪除。 */
export function PaymentFields({ value, errors, onChange }: PaymentFieldsProps) {
  const [saved, setSaved] = useState<PaymentInfo[]>([]);
  const [listOpen, setListOpen] = useState(false);
  const accountRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const showingList = listOpen && saved.length > 0;
  const isTooSoon = useDoubleTapGuard(showingList, saved.length);

  const openList = () => {
    setSaved(readSavedPayments());
    setListOpen(true);
  };

  // 清單的按鈕會跟著消失，游標先放回帳號欄。focus 會打開清單，所以最後才關
  const closeList = () => {
    accountRef.current?.focus();
    setListOpen(false);
  };

  const handleRemove = (item: PaymentInfo) => {
    accountRef.current?.focus();
    setSaved(removeSavedPayment(item));
    // 欄位裡就是這一筆的話一起清掉，否則建立房間後又會記回來
    if (item.bankCode === value.bankCode.trim() && item.account === value.account.trim()) {
      onChange({ bankCode: "", account: "" });
    }
  };

  useEffect(() => {
    if (!showingList) {
      return;
    }
    listRef.current?.scrollIntoView({ block: "nearest" });
    // 按外面時先等 click 完成再收起，避免視窗高度變動讓目標按鈕移位
    let startedOutside = false;
    const inside = (target: EventTarget | null) =>
      target instanceof Node && (target === accountRef.current || listRef.current?.contains(target));
    const onPointerDown = (event: PointerEvent) => {
      startedOutside = !inside(event.target);
    };
    const onClick = (event: MouseEvent) => {
      if (startedOutside && !inside(event.target)) {
        setListOpen(false);
      }
      startedOutside = false;
    };
    const onPointerCancel = () => {
      startedOutside = false;
    };
    const onFocusIn = (event: FocusEvent) => {
      if (!startedOutside && !inside(event.target)) {
        setListOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        startedOutside = false;
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("click", onClick);
    document.addEventListener("pointercancel", onPointerCancel);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("click", onClick);
      document.removeEventListener("pointercancel", onPointerCancel);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [showingList]);

  return (
    <div
      className="grid grid-cols-[100px_1fr] gap-2.5 pb-2"
      onKeyDown={(event) => {
        if (event.key === "Escape" && showingList) {
          event.preventDefault();
          event.stopPropagation();
          closeList();
        }
      }}
    >
      <div>
        <label
          htmlFor="payment-bank-code"
          className="mb-1 block text-[12px] text-[var(--faint)]"
        >
          銀行代碼
        </label>
        <input
          id="payment-bank-code"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          maxLength={3}
          value={value.bankCode}
          onChange={(event) => onChange({ bankCode: event.target.value })}
          placeholder="822"
          aria-invalid={errors?.bankCode ? true : undefined}
          className="input-field h-11"
        />
        {errors?.bankCode ? (
          <p className="mt-1 text-[12px] text-[var(--bad)]" role="alert">
            {errors.bankCode}
          </p>
        ) : null}
      </div>

      <div className="min-w-0">
        <label
          htmlFor="payment-account"
          className="mb-1 block text-[12px] text-[var(--faint)]"
        >
          帳號
        </label>
        <input
          ref={accountRef}
          id="payment-account"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          maxLength={20}
          value={value.account}
          onFocus={openList}
          onClick={openList}
          onChange={(event) => {
            setListOpen(false);
            onChange({ account: event.target.value });
          }}
          placeholder="0123456789"
          aria-invalid={errors?.account ? true : undefined}
          className="input-field h-11"
        />
        {errors?.account ? (
          <p className="mt-1 text-[12px] text-[var(--bad)]" role="alert">
            {errors.account}
          </p>
        ) : null}
      </div>

      {showingList ? (
        <ul
          ref={listRef}
          aria-label="用過的帳號"
          // 按清單時游標留在帳號欄，手機鍵盤才不會收起來又跳出來
          onMouseDown={(event) => event.preventDefault()}
          className="popover-panel scroll-mb-28 col-span-full origin-top! divide-y divide-[var(--line)] overflow-hidden rounded-[14px] border border-[var(--line-bright)] bg-[var(--control)] shadow-[0_14px_38px_rgba(0,0,0,0.5)]"
        >
          {saved.map((item) => (
            <li key={`${item.bankCode}-${item.account}`} className="flex items-center pr-2">
              <button
                type="button"
                onClick={(event) => {
                  if (isTooSoon(event)) {
                    return;
                  }
                  onChange(item);
                  closeList();
                }}
                className="flex h-12 min-w-0 flex-1 items-center gap-3 px-4 text-left transition-colors hover:bg-[var(--control-hover)]"
              >
                <span className="text-[14px] text-[var(--muted)]">{item.bankCode}</span>
                <span className="min-w-0 truncate text-[15px]">{item.account}</span>
              </button>
              <button
                type="button"
                onClick={(event) => {
                  if (isTooSoon(event)) {
                    return;
                  }
                  handleRemove(item);
                }}
                aria-label={`移除 ${item.bankCode} ${item.account}`}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-[var(--control-hover)]"
              >
                <CloseIcon className="h-4 w-4 text-[var(--faint)]" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
