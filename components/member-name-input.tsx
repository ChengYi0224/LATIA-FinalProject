"use client";

import { useState } from "react";
import { validateBillMemberInput, type BillMemberDraft } from "@/components/client/bill-form";
import { MEMBER_NAME_MAX_LENGTH } from "@/lib/validation/room";

interface MemberNameInputProps {
  value: string;
  onChange: (value: string) => void;
  onAdd: () => void;
  disabled?: boolean;
}

/** 名單輸入列下方的錯誤文字。 */
export function MemberNameError({ message }: { message?: string | null }) {
  if (!message) {
    return null;
  }
  return (
    <p className="mt-2 text-[13px] text-[var(--bad)]" role="alert">
      {message}
    </p>
  );
}

interface UseMemberNameInputOptions {
  members: ReadonlyArray<BillMemberDraft>;
  /** 檢查通過後呼叫。要清空輸入框時呼叫第二個參數 clear。 */
  onAdd: (name: string, clear: () => void) => void | Promise<void>;
  disabled?: boolean;
}

/** 名單最後一列的輸入內容、檢查和錯誤文字，三個名單頁共用。 */
export function useMemberNameInput({
  members,
  onAdd,
  disabled = false,
}: UseMemberNameInputOptions) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  const validate = (): string | null => {
    const check = validateBillMemberInput(value, members);
    if (!check.ok) {
      setError(check.message);
      return null;
    }
    setError(null);
    return check.name;
  };

  const clear = () => {
    setValue("");
    setError(null);
  };

  const handleAdd = () => {
    if (disabled) {
      return;
    }
    const name = validate();
    if (!name) {
      return;
    }
    void onAdd(name, clear);
  };

  return {
    inputProps: {
      value,
      disabled,
      onChange: (next: string) => {
        setValue(next);
        setError(null);
      },
      onAdd: handleAdd,
    },
    value,
    error,
    setError,
    validate,
    clear,
  };
}

/** 名單最後一列，打名字加人。中文輸入法選字時按 Enter 不會送出。 */
export function MemberNameInput({
  value,
  onChange,
  onAdd,
  disabled = false,
}: MemberNameInputProps) {
  const [composing, setComposing] = useState(false);

  return (
    <div className="flex min-h-[52px] items-center gap-2">
      <input
        type="text"
        data-col="name"
        value={value}
        disabled={disabled}
        maxLength={MEMBER_NAME_MAX_LENGTH + 4}
        onChange={(event) => onChange(event.target.value)}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            // 在表單裡按 Enter 也不能送出整張表單
            event.preventDefault();
            if (!composing && !disabled) {
              onAdd();
            }
          }
        }}
        placeholder="名字"
        aria-label="新增名字"
        className="h-[52px] min-w-0 flex-1 bg-transparent px-0 text-[15px] text-[var(--text)] outline-none placeholder:text-[var(--faint)] disabled:opacity-50"
      />
      <button
        type="button"
        disabled={disabled}
        onClick={onAdd}
        className="-mr-2.5 shrink-0 rounded-[8px] px-2.5 py-1.5 text-[14px] font-medium text-[var(--muted)] transition-colors hover:bg-[var(--control)] hover:text-[var(--text)] disabled:opacity-40"
      >
        新增
      </button>
    </div>
  );
}
