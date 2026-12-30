"use client";

import {
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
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

/** Enter 套用，Escape 放棄。中文輸入法選字時按的不算。 */
function handleRowKey(event: KeyboardEvent<HTMLInputElement>, onCancel: () => void): void {
  if (event.nativeEvent.isComposing) {
    return;
  }
  if (event.key === "Enter") {
    event.preventDefault();
    event.currentTarget.blur();
  } else if (event.key === "Escape") {
    onCancel();
  }
}

interface RowEditOptions {
  valid: boolean;
  changed: boolean;
  save: () => void;
  onCancel: () => void;
}

/**
 * 離開那一列才套用，填錯留在原地，沒改過就當放棄。
 * 整列被收掉時收不到離開的事件，例如按手機返回鍵，所以收掉時也套用一次。
 */
function useRowEdit({ valid, changed, save, onCancel }: RowEditOptions) {
  const doneRef = useRef(false);
  const saveOnce = () => {
    if (!doneRef.current && valid && changed) {
      doneRef.current = true;
      save();
    }
  };
  const saveOnceRef = useRef(saveOnce);

  useEffect(() => {
    saveOnceRef.current = saveOnce;
  });
  useEffect(() => () => saveOnceRef.current(), []);

  const cancel = () => {
    doneRef.current = true;
    onCancel();
  };
  const leave = () => {
    if (!changed) {
      cancel();
      return;
    }
    saveOnce();
  };
  return { leave, cancel };
}

/** 正在改的那一列，按下一步時用來找到它。 */
export function getEditorId(id: string): string {
  return `edit-${id}`;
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
  onCancel: () => void;
}

/** 直接在品項那一列改名稱和價格。離開那一列才套用，填錯留在原地顯示原因。 */
export function BillItemEditor({ item, onSave, onCancel }: BillItemEditorProps) {
  const [name, setName] = useState(item.name);
  const [price, setPrice] = useState(String(item.price));
  const check = validateBillItemInput(name, price, 0);
  const { leave, cancel } = useRowEdit({
    valid: check.ok,
    changed: name !== item.name || price !== String(item.price),
    save: () => {
      if (check.ok) {
        onSave({ name: check.name, price: check.price });
      }
    },
    onCancel,
  });

  return (
    <div
      id={getEditorId(item.id)}
      onBlur={(event) => {
        if (isLeavingRow(event)) {
          leave();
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
          onKeyDown={(event) => handleRowKey(event, cancel)}
          className="input-field min-w-0 flex-1"
        />
        <div className="w-24 shrink-0">
          <input
            type="text"
            inputMode="numeric"
            value={price}
            aria-label={`${item.name} 的價格`}
            onChange={(event) => setPrice(event.target.value)}
            onKeyDown={(event) => handleRowKey(event, cancel)}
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
  onCancel: () => void;
  /** 改名字的時候才出現的其他操作，例如停用。 */
  action?: ReactNode;
}

/** 直接在名單那一列改名字。 */
export function BillMemberEditor({
  member,
  others,
  onSave,
  onCancel,
  action,
}: BillMemberEditorProps) {
  const [name, setName] = useState(member.name);
  /** 打開時的名字。改到一半可能有別人改過，沒動過的不能蓋回去。 */
  const [openedName] = useState(member.name);
  const check = validateBillMemberInput(name, others);
  const { leave, cancel } = useRowEdit({
    valid: check.ok,
    changed: name !== openedName,
    save: () => {
      if (check.ok) {
        onSave(check.name);
      }
    },
    onCancel,
  });

  return (
    <div
      id={getEditorId(member.id)}
      onBlur={(event) => {
        if (isLeavingRow(event)) {
          leave();
        }
      }}
    >
      <div className="flex min-h-[52px] items-center gap-3 py-1">
        <input
          type="text"
          autoFocus
          value={name}
          maxLength={MEMBER_NAME_MAX_LENGTH + 4}
          aria-label={`${member.name} 的名字`}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => handleRowKey(event, cancel)}
          className="input-field min-w-0 flex-1"
        />
        {action ? (
          // 按下去時游標留在輸入框，不然會先當成離開這一列，按鈕就不見了
          <div onMouseDown={(event) => event.preventDefault()}>{action}</div>
        ) : null}
      </div>
      {check.ok ? null : <RowError message={check.message} />}
    </div>
  );
}
