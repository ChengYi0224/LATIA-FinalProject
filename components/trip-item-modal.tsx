"use client";

import { useState } from "react";
import { AmountInput } from "@/components/amount-input";
import {
  deleteTripItem,
  saveTripItem,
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
import { List, ListRow } from "@/components/list";
import { SplitCell } from "@/components/split-cell";
import {
  getEditorName,
  PANEL,
  RowValue,
  SCROLL_LIST,
  TripMemberRow,
  TripRecordModal,
  useTripRecord,
} from "@/components/trip-record-modal";
import { getMemberTag, sortTripMembers } from "@/components/trip-view";
import { ITEM_NAME_MAX_LENGTH, ITEM_PRICE_MAX } from "@/lib/validation/room";

interface TripItemModalProps {
  code: string;
  trip: PublicTripDto;
  /** 正在用這台裝置的人。新增時預設是他付款，存的時候記成最後編輯的人。 */
  editorId: string;
  /** null 是新增。 */
  item: PublicTripItemDto | null;
  onBusyChange: (busy: boolean) => void;
  onClose: () => void;
  onRefresh: () => Promise<void>;
}

type Section = "payer" | "split";

function toDraft(trip: PublicTripDto, item: PublicTripItemDto | null): BillItemDraft {
  const draft = createBillItemDraft(
    item?.id ?? "new",
    item?.name ?? "",
    item?.price ?? 0,
    trip.members,
  );
  if (item) {
    return { ...draft, splitMode: item.splitMode, weights: item.weights };
  }
  // 新增花費時，停用的人預設不勾，但還是可以選
  const weights = Object.fromEntries(
    trip.members.map((member) => [member.id, member.isActive ? 1 : 0]),
  );
  return { ...draft, weights };
}

/** 還不能存的價格回 null。太大的數字也是，拿去算分攤會出錯。 */
function parsePrice(text: string): number | null {
  return /^\d+$/.test(text) && Number(text) <= ITEM_PRICE_MAX ? Number(text) : null;
}

/** 新增或編輯一筆旅行花費。打開時才掛上，內容不受背景更新影響。 */
export function TripItemModal({
  code,
  trip,
  editorId,
  item,
  onBusyChange,
  onClose,
  onRefresh,
}: TripItemModalProps) {
  /** 表單照哪一份內容打開。儲存時發現別人改過，就換成最新的那份。 */
  const [current, setCurrent] = useState(item);
  const [name, setName] = useState(item?.name ?? "");
  const [priceText, setPriceText] = useState(item ? String(item.price) : "");
  const [payerId, setPayerId] = useState(item?.payerMemberId ?? editorId);
  const [split, setSplit] = useState(() => toDraft(trip, item));
  const [section, setSection] = useState<Section | null>(null);

  const { members } = trip;
  const input = validateBillItemInput(name, priceText, 0);
  const price = parsePrice(priceText);
  const isRatio = split.splitMode === "ratio";
  const sharing = members.filter(({ id }) => (split.weights[id] ?? 0) > 0);
  const shares =
    price === null ? null : calculateBillDraftItemShares({ ...split, price }, members, null);
  const amounts = shares && formatColumn(sharing.map(({ id }) => shares[id] ?? 0));

  const toggleSection = (next: Section) => setSection((prev) => (prev === next ? null : next));

  const record = useTripRecord({
    code,
    ownerKey: null,
    isNew: current === null,
    unsureMessage: "連線中斷，花費可能已儲存，請先確認清單",
    showLatest: (latestTrip) => {
      const latest = latestTrip.items.find((entry) => entry.id === current?.id);
      if (!latest) {
        return "花費已刪除";
      }
      setCurrent(latest);
      setName(latest.name);
      setPriceText(String(latest.price));
      setPayerId(latest.payerMemberId);
      setSplit(toDraft(latestTrip, latest));
    },
    onBusyChange,
    onClose,
    onRefresh,
  });
  const { setError, run } = record;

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

  const splitText = `${isRatio ? "按比例" : "平分"} ${sharing.length} 人`;

  return (
    <TripRecordModal
      record={record}
      title="花費"
      header={
        <>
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
          <AmountInput
            value={priceText}
            placeholder="價格"
            ariaLabel="價格"
            onChange={(next) => {
              setPriceText(next);
              setError(null);
            }}
          />
        </>
      }
      editorName={getEditorName(trip, current)}
      onSave={handleSave}
      onClose={onClose}
      remove={
        current
          ? {
              title: "刪除花費確認",
              row: (
                <ListRow name={current.name} values={[formatAmount(current.price)]} strong />
              ),
              action: () => deleteTripItem(code, current),
            }
          : undefined
      }
    >
      <TripMemberRow
        label="付款人"
        members={members}
        selected={members.find(({ id }) => id === payerId)}
        open={section === "payer"}
        onToggle={() => toggleSection("payer")}
        onPick={(id) => {
          setPayerId(id);
          setSection(null);
          setError(null);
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
                {sortTripMembers(members).map(({ id, name: memberName, isActive }) => {
                  const count = split.weights[id] ?? 0;
                  return (
                    <SplitCell
                      key={id}
                      label={memberName}
                      tag={getMemberTag({ isActive })}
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
    </TripRecordModal>
  );
}
