"use client";

import { useLayoutEffect, useRef } from "react";

interface AmountInputProps {
  /** 不含千分位逗號的數字字串。 */
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  ariaLabel: string;
  /** 可以打小數。 */
  decimal?: boolean;
  className?: string;
}

/** 金額輸入框，邊打邊加千分位逗號，並維持游標在原本的數字旁。 */
export function AmountInput({
  value,
  onChange,
  placeholder,
  ariaLabel,
  decimal = false,
  className = "ticket-input text-right",
}: AmountInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  /** 游標右邊有幾個字，不算逗號。加了逗號之後照這個放回去，游標才不會跳到最後。 */
  const afterCaretRef = useRef<number | null>(null);
  // 用文字加逗號，打到超過上限時也一樣，不會忽然變一種樣子
  const [whole, ...rest] = decimal ? value.split(/(?=\.)/) : [value];
  const text = /^\d+$/.test(whole)
    ? [whole.replace(/\B(?=(\d{3})+$)/g, ","), ...rest].join("")
    : value;

  useLayoutEffect(() => {
    if (afterCaretRef.current === null) {
      return;
    }
    let caret = text.length;
    for (let left = afterCaretRef.current; left > 0 && caret > 0; caret -= 1) {
      if (text[caret - 1] !== ",") {
        left -= 1;
      }
    }
    // 停在逗號左邊，不然按倒退只會刪到逗號，數字不會變
    if (text[caret - 1] === ",") {
      caret -= 1;
    }
    afterCaretRef.current = null;
    inputRef.current?.setSelectionRange(caret, caret);
  });

  return (
    <input
      ref={inputRef}
      type="text"
      inputMode={decimal ? "decimal" : "numeric"}
      value={text}
      onChange={(event) => {
        const { value: typed, selectionStart } = event.target;
        const caret = selectionStart ?? typed.length;
        let before = typed.slice(0, caret).replace(/[,\s]/g, "");
        let after = typed.slice(caret).replace(/[,\s]/g, "");
        // 只刪到逗號時，改成刪逗號旁邊的那個數字
        if (before + after === value) {
          const { inputType } = event.nativeEvent as InputEvent;
          if (inputType === "deleteContentBackward") {
            before = before.slice(0, -1);
          } else if (inputType === "deleteContentForward") {
            after = after.slice(1);
          }
        }
        afterCaretRef.current = after.length;
        onChange(before + after);
      }}
      placeholder={placeholder}
      aria-label={ariaLabel}
      className={className}
    />
  );
}
