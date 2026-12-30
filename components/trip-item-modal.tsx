"use client";

import { useLayoutEffect, useRef, useState } from "react";
import {
  deleteTripItem,
  fetchRoom,
  saveTripItem,
  type ApiResult,
  type PublicTripDto,
  type PublicTripItemDto,
} from "@/components/client/api";
import {
  calculateBillDraftItemShares,
  createBillItemDraft,
  toggleBillItemMode,
  validateBillItemInput,
  type BillItemDraft,
} from "@/components/client/bill-form";
import { clampCount } from "@/components/client/bill-split";
import { formatAmount, formatColumn } from "@/components/bill-view";
import { SplitModeButton } from "@/components/icon-toggle";
import { ChevronDownIcon } from "@/components/icons";
import { List, ListRow } from "@/components/list";
import { Modal } from "@/components/modal";
import { RadioDot } from "@/components/radio-dot";
import { SplitCell } from "@/components/split-cell";
import { useToast } from "@/components/toast";
import { getTripMemberName } from "@/components/trip-view";
import { ITEM_NAME_MAX_LENGTH, ITEM_PRICE_MAX } from "@/lib/validation/room";

interface TripItemModalProps {
  code: string;
  trip: PublicTripDto;
  /** 正在用這台裝置的人。新增時預設是他付款，存的時候記成最後編輯的人。 */
  editorId: string;
  /** null 是新增。 */
  item: PublicTripItemDto | null;
  onClose: () => void;
  onRefresh: () => Promise<void>;
}

type Section = "payer" | "split";

/** 展開的名單。勾選框的點擊範圍比圖示大，左右要留空間，不然會變成可以左右捲。 */
const SCROLL_LIST =
  "-mx-2.5 max-h-[34dvh] divide-y-0! overflow-y-auto overscroll-contain px-2.5";
/** 展開的名單和上面那一列之間的線，貼齊那一列的下緣。 */
const PANEL = "-mt-2 border-t border-[var(--line)] pt-1";

function toDraft(trip: PublicTripDto, item: PublicTripItemDto | null): BillItemDraft {
  const draft = createBillItemDraft(
    item?.id ?? "new",
    item?.name ?? "",
    item?.price ?? 0,
    trip.members,
  );
  return item ? { ...draft, splitMode: item.splitMode, weights: item.weights } : draft;
}

/** 「小華 ⌄」：這一列目前的內容，和展開的箭頭。 */
function RowValue({ text, open }: { text: string; open?: boolean }) {
  return (
    <span className="flex items-center gap-3">
      <span data-col="value-0" className="text-right text-[15px] text-[var(--text)] wrap-anywhere">
        {text}
      </span>
      <span className="flex w-[22px] shrink-0 justify-end">
        {open === undefined ? null : (
          <ChevronDownIcon
            className={`h-4 w-4 text-[var(--muted)] transition-transform duration-200 ${
              open ? "rotate-180" : ""
            }`}
          />
        )}
      </span>
    </span>
  );
}

/** 還不能存的價格回 null。太大的數字也是，拿去算分攤會出錯。 */
function parsePrice(text: string): number | null {
  return /^\d+$/.test(text) && Number(text) <= ITEM_PRICE_MAX ? Number(text) : null;
}

/** 價格欄，邊打邊加千分位的逗號。value 不含逗號。 */
function PriceInput({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  /** 游標右邊有幾個字，不算逗號。加了逗號之後照這個放回去，游標才不會跳到最後。 */
  const afterCaretRef = useRef<number | null>(null);
  // 用文字加逗號，打到超過上限時也一樣，不會忽然變一種樣子
  const text = /^\d+$/.test(value) ? value.replace(/\B(?=(\d{3})+$)/g, ",") : value;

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
      inputMode="numeric"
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
      placeholder="價格"
      aria-label="價格"
      className="ticket-input text-right"
    />
  );
}

/** 新增或編輯一筆旅行花費。打開時才掛上，內容不受背景更新影響。 */
export function TripItemModal({
  code,
  trip,
  editorId,
  item,
  onClose,
  onRefresh,
}: TripItemModalProps) {
  const { showToast } = useToast();
  /** 表單照哪一份內容打開。儲存時發現別人改過，就換成最新的那份。 */
  const [current, setCurrent] = useState(item);
  const [name, setName] = useState(item?.name ?? "");
  const [priceText, setPriceText] = useState(item ? String(item.price) : "");
  const [payerId, setPayerId] = useState(item?.payerMemberId ?? editorId);
  const [split, setSplit] = useState(() => toDraft(trip, item));
  const [section, setSection] = useState<Section | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const { members } = trip;
  const input = validateBillItemInput(name, priceText, 0);
  const price = parsePrice(priceText);
  const isRatio = split.splitMode === "ratio";
  const sharing = members.filter(({ id }) => (split.weights[id] ?? 0) > 0);
  const shares =
    price === null ? null : calculateBillDraftItemShares({ ...split, price }, members, null);
  const amounts = shares && formatColumn(sharing.map(({ id }) => shares[id] ?? 0));

  const toggleSection = (next: Section) => setSection((prev) => (prev === next ? null : next));

  /** 別人剛改過這筆，換成最新的內容，請他重新改。回傳要顯示的提示。 */
  const showLatest = async (): Promise<string> => {
    const res = await fetchRoom(code);
    if (!res.ok) {
      return res.message;
    }
    const latest = res.data.trip?.items.find((entry) => entry.id === current?.id);
    if (!latest) {
      return "花費已刪除";
    }
    setCurrent(latest);
    setName(latest.name);
    setPriceText(String(latest.price));
    setPayerId(latest.payerMemberId);
    setSplit(toDraft(trip, latest));
    return "內容已變更，請重新確認";
  };

  const run = async (kind: "save" | "delete", action: () => Promise<ApiResult<unknown>>) => {
    if (busy) {
      return;
    }
    setBusy(kind);
    setError(null);
    const res = await action();
    if (res.ok) {
      await onRefresh();
      showToast(kind === "save" ? "已儲存" : "已刪除");
      onClose();
      return;
    }
    if (res.error === "conflict") {
      setError(await showLatest());
    } else if (!current && (res.error === "network_error" || res.error === "internal_error")) {
      // 可能已經存進去，只是沒收到結果，直接再存會多一筆
      setError("連線中斷，花費可能已儲存，請先確認清單");
    } else {
      setError(res.message);
    }
    setBusy(null);
    setConfirmingDelete(false);
    void onRefresh();
  };

  const handleSave = () => {
    if (!name.trim()) {
      setError("填花費名稱");
      return;
    }
    if (!input.ok) {
      setError(input.message);
      return;
    }
    if (sharing.length === 0) {
      setSection("split");
      setError("至少要有一個人");
      return;
    }
    void run("save", () =>
      saveTripItem(code, current, {
        name: input.name,
        price: input.price,
        payerId,
        editorId,
        splitMode: split.splitMode,
        weights: split.weights,
      }),
    );
  };

  if (current && confirmingDelete) {
    return (
      <Modal
        key="delete"
        open
        confirm
        title="刪除花費確認"
        onClose={() => {
          if (!busy) {
            setConfirmingDelete(false);
          }
        }}
        actions={
          <>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => setConfirmingDelete(false)}
              className="btn-base flex-1"
            >
              取消
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void run("delete", () => deleteTripItem(code, current))}
              className="btn-base btn-danger flex-1"
            >
              {busy === "delete" ? "刪除中" : "刪除"}
            </button>
          </>
        }
      >
        <List values={1} dense>
          <ListRow name={current.name} values={[formatAmount(current.price)]} strong />
        </List>
        <p className="mt-2">刪除後無法復原</p>
      </Modal>
    );
  }

  const splitText = `${isRatio ? "按比例" : "平分"} ${sharing.length} 人`;

  return (
    <Modal
      key="edit"
      open
      title="花費"
      hideTitle
      onClose={() => {
        if (!busy) {
          onClose();
        }
      }}
      actions={
        <>
          {current ? (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => {
                setError(null);
                setConfirmingDelete(true);
              }}
              className="btn-base btn-danger w-[104px]"
            >
              刪除
            </button>
          ) : (
            <button
              type="button"
              disabled={busy !== null}
              onClick={onClose}
              className="btn-base flex-1"
            >
              取消
            </button>
          )}
          <button
            type="button"
            disabled={busy !== null}
            onClick={handleSave}
            className="btn-base btn-primary flex-1"
          >
            {busy === "save" ? "儲存中" : "儲存"}
          </button>
        </>
      }
    >
      <div className="ticket-sheet">
        <header>
          <input
            type="text"
            value={name}
            maxLength={ITEM_NAME_MAX_LENGTH}
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
            }}
            placeholder="花費"
            aria-label="花費名稱"
            className="ticket-input"
          />
          <PriceInput
            value={priceText}
            onChange={(next) => {
              setPriceText(next);
              setError(null);
            }}
          />
        </header>

        <List trail dense>
          <ListRow
            name="付款人"
            tone="muted"
            ariaLabel={`付款人 ${getTripMemberName(trip, payerId)}`}
            trail={<RowValue text={getTripMemberName(trip, payerId)} open={section === "payer"} />}
            expand={{
              open: section === "payer",
              onToggle: () => toggleSection("payer"),
              hideArrow: true,
              children: (
                <div className={PANEL}>
                  <List
                    trail
                    dense
                    role="radiogroup"
                    label="付款人"
                    className={SCROLL_LIST}
                  >
                    {members.map(({ id, name: memberName }) => (
                      <ListRow
                        key={id}
                        name={memberName}
                        role="radio"
                        checked={payerId === id}
                        trail={
                          <span className="flex w-[22px] justify-end">
                            <RadioDot checked={payerId === id} />
                          </span>
                        }
                        onClick={() => {
                          setPayerId(id);
                          setSection(null);
                          setError(null);
                        }}
                      />
                    ))}
                  </List>
                </div>
              ),
            }}
          />
          <ListRow
            name="分攤"
            tone="muted"
            ariaLabel={`分攤 ${splitText}`}
            // 切換鈕自己可以點，不能放在整列的按鈕裡，所以右邊另外做成可以點的
            actions={
              <>
                {section === "split" ? (
                  <SplitModeButton
                    isRatio={isRatio}
                    onClick={() => setSplit(toggleBillItemMode(split))}
                  />
                ) : null}
                <button
                  type="button"
                  tabIndex={-1}
                  aria-hidden="true"
                  onClick={() => toggleSection("split")}
                  className="py-2 pl-2"
                >
                  <RowValue text={splitText} open={section === "split"} />
                </button>
              </>
            }
            expand={{
              open: section === "split",
              onToggle: () => toggleSection("split"),
              hideArrow: true,
              children: (
                <div className={PANEL}>
                  <List
                    values={1}
                    trail
                    dense
                    label="分攤"
                    className={SCROLL_LIST}
                  >
                    {members.map(({ id, name: memberName }) => {
                      const count = split.weights[id] ?? 0;
                      return (
                        <SplitCell
                          key={id}
                          label={memberName}
                          amount={
                            count > 0
                              ? amounts?.[sharing.findIndex((entry) => entry.id === id)]
                              : undefined
                          }
                          dim={count === 0}
                          ariaLabel={`分攤 ${memberName}`}
                          count={count}
                          counted={isRatio}
                          onChange={(next) => {
                            setSplit((prev) => ({
                              ...prev,
                              weights: { ...prev.weights, [id]: clampCount(next) },
                            }));
                            setError(null);
                          }}
                        />
                      );
                    })}
                  </List>
                </div>
              ),
            }}
          />
          {current?.editorMemberId ? (
            <ListRow
              name="最後編輯"
              tone="muted"
              trail={<RowValue text={getTripMemberName(trip, current.editorMemberId)} />}
            />
          ) : null}
        </List>
      </div>
      {error ? (
        <p className="mt-3 text-[13px] text-[var(--bad)]" role="alert">
          {error}
        </p>
      ) : null}
    </Modal>
  );
}
