"use client";

import { useState, type FocusEvent, type KeyboardEvent } from "react";
import {
  validateBillItemInput,
  validateBillMemberInput,
  type BillItemDraft,
  type BillMemberDraft,
} from "@/components/client/bill-form";
import { MEMBER_NAME_MAX_LENGTH } from "@/lib/validation/room";

/** 離開整列才算改完，在同一列的兩個欄位之間移動不算。 */
function isLeavingRow(event: FocusEvent<HTMLElement>): boolean {
  return !event.currentTarget.contains(event.relatedTarget);
}

function blurOnEnter(event: KeyboardEvent<HTMLInputElement>): void {
  // 中文輸入法選字時按的 Enter 不算
  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
    event.preventDefault();
    event.currentTarget.blur();
  }
}

function RowError({ message }: { message: string }) {
  return (
    <p className="pb-2 text-[13px] text-[var(--bad)]" role="alert">
      {message}
    </p>
  );
}

interface BillItemEditorProps {
  item: BillItemDraft;
  onSave: (patch: { name: string; price: number }) => void;
}

/** 直接在品項那一列改名稱和價格。離開那一列才套用，填錯留在原地顯示原因。 */
export function BillItemEditor({ item, onSave }: BillItemEditorProps) {
  const [name, setName] = useState(item.name);
  const [price, setPrice] = useState(String(item.price));
  const check = validateBillItemInput(name, price, 0);

  return (
    <div
      onBlur={(event) => {
        if (isLeavingRow(event) && check.ok) {
          onSave({ name: check.name, price: check.price });
        }
      }}
    >
      <div className="flex min-h-[50px] items-center gap-2 py-1">
        <input
          type="text"
          autoFocus
          value={name}
          aria-label={`${item.name} 的名稱`}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={blurOnEnter}
          className="input-field min-w-0 flex-1"
        />
        <div className="w-24 shrink-0">
          <input
            type="text"
            inputMode="numeric"
            value={price}
            aria-label={`${item.name} 的價格`}
            onChange={(event) => setPrice(event.target.value)}
            onKeyDown={blurOnEnter}
            className="input-field text-right"
          />
        </div>
      </div>
      {check.ok ? null : <RowError message={check.message} />}
    </div>
  );
}

interface BillMemberEditorProps {
  member: BillMemberDraft;
  others: BillMemberDraft[];
  onSave: (name: string) => void;
}

/** 直接在名單那一列改名字。 */
export function BillMemberEditor({ member, others, onSave }: BillMemberEditorProps) {
  const [name, setName] = useState(member.name);
  const check = validateBillMemberInput(name, others);

  return (
    <div
      onBlur={() => {
        if (check.ok) {
          onSave(check.name);
        }
      }}
    >
      <div className="flex min-h-[52px] items-center py-1">
        <input
          type="text"
          autoFocus
          value={name}
          maxLength={MEMBER_NAME_MAX_LENGTH + 4}
          aria-label={`${member.name} 的名字`}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={blurOnEnter}
          className="input-field min-w-0 flex-1"
        />
      </div>
      {check.ok ? null : <RowError message={check.message} />}
    </div>
  );
}
