"use client";

import { useState } from "react";
import { MEMBER_NAME_MAX_LENGTH } from "@/lib/validation/room";

interface MemberNameInputProps {
  value: string;
  onChange: (value: string) => void;
  onAdd: () => void;
}

/** 名單最後一列，打名字加人。中文輸入法選字時按 Enter 不會送出。 */
export function MemberNameInput({ value, onChange, onAdd }: MemberNameInputProps) {
  const [composing, setComposing] = useState(false);

  return (
    <div className="flex min-h-[52px] items-center gap-2">
      <input
        type="text"
        data-col="name"
        value={value}
        maxLength={MEMBER_NAME_MAX_LENGTH + 4}
        onChange={(event) => onChange(event.target.value)}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            // 在表單裡按 Enter 也不能送出整張表單
            event.preventDefault();
            if (!composing) {
              onAdd();
            }
          }
        }}
        placeholder="名字"
        aria-label="新增名字"
        className="h-[52px] min-w-0 flex-1 bg-transparent px-0 text-[15px] text-[var(--text)] outline-none placeholder:text-[var(--faint)]"
      />
      <button
        type="button"
        onClick={onAdd}
        className="-mr-2.5 shrink-0 rounded-[8px] px-2.5 py-1.5 text-[14px] font-medium text-[var(--muted)] transition-colors hover:bg-[var(--control)] hover:text-[var(--text)]"
      >
        新增
      </button>
    </div>
  );
}
