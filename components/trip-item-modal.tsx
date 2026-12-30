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
import { getMemberTag, getOriginalAmountText, sortTripMembers } from "@/components/trip-view";
import {
  convertToTwd,
  EXCHANGE_RATE_DECIMALS,
  EXCHANGE_RATE_MAX,
  hasAtMostDecimals,
  ORIGINAL_AMOUNT_DECIMALS,
  ORIGINAL_AMOUNT_MAX,
  TRIP_CURRENCIES,
  type TripCurrency,
} from "@/lib/trip/currency";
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

type Section = "currency" | "payer" | "split";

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

/** 還不能存的外幣金額或匯率回 null。 */
export function parseDecimal(text: string, max: number, decimals: number): number | null {
  const value = /^(\d+(\.\d+)?|\.\d+)$/.test(text.trim()) ? Number(text) : NaN;
  return value <= max && hasAtMostDecimals(value, decimals) ? value : null;
}

/** 價格欄的文字。外幣是原本的金額。 */
function toPriceText(item: PublicTripItemDto | null): string {
  return item ? String(item.originalAmount ?? item.price) : "";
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
  const [currency, setCurrency] = useState<TripCurrency>(item?.currency ?? "TWD");
  const [priceText, setPriceText] = useState(() => toPriceText(item));
  const [rateText, setRateText] = useState(String(item?.exchangeRate ?? ""));
  const [payerId, setPayerId] = useState(item?.payerMemberId ?? editorId);
  const [split, setSplit] = useState(() => toDraft(trip, item));
  const [section, setSection] = useState<Section | null>(null);

  const { members } = trip;
  const input = validateBillItemInput(name, priceText, 0);
  const isForeign = currency !== "TWD";
  const originalAmount = parseDecimal(priceText, ORIGINAL_AMOUNT_MAX, ORIGINAL_AMOUNT_DECIMALS);
  const exchangeRate = parseDecimal(rateText, EXCHANGE_RATE_MAX, EXCHANGE_RATE_DECIMALS) || null;
  /** 外幣換算成台幣。金額或匯率還不能存時是 null。 */
  const converted =
    originalAmount === null || exchangeRate === null
      ? null
      : convertToTwd(originalAmount, exchangeRate);
  const price = isForeign
    ? converted !== null && converted <= ITEM_PRICE_MAX
      ? converted
      : null
    : parsePrice(priceText);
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
      setCurrency(latest.currency);
      setPriceText(toPriceText(latest));
      setRateText(String(latest.exchangeRate ?? ""));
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
    if (isForeign) {
      if (originalAmount === null) {
        setError(`價格是 0 到 ${formatAmount(ORIGINAL_AMOUNT_MAX)}，最多 ${ORIGINAL_AMOUNT_DECIMALS} 位小數`);
        return;
      }
      if (exchangeRate === null) {
        setSection("currency");
        setError(
          rateText.trim()
            ? `匯率大於 0，最多 ${formatAmount(EXCHANGE_RATE_MAX)}，${EXCHANGE_RATE_DECIMALS} 位小數`
            : "填匯率",
        );
        return;
      }
      if (price === null) {
        setSection("currency");
        setError(`換算後超過台幣 ${formatAmount(ITEM_PRICE_MAX)}`);
        return;
      }
    } else if (!input.ok) {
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
        name: name.trim(),
        ...(currency === "TWD" || originalAmount === null || exchangeRate === null
          ? { price: price ?? 0 }
          : { currency, originalAmount, exchangeRate }),
        payerId,
        editorId,
        splitMode: split.splitMode,
        weights: split.weights,
      }),
    );
  };

  const currencyText = isForeign && exchangeRate !== null ? `${currency} × ${exchangeRate}` : currency;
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
            decimal={isForeign}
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
                <ListRow
                  name={current.name}
                  tag={getOriginalAmountText(current)}
                  values={[formatAmount(current.price)]}
                  strong
                />
              ),
              action: () => deleteTripItem(code, current),
            }
          : undefined
      }
    >
      <ListRow
        name="幣別"
        tone="muted"
        ariaLabel={`幣別 ${currencyText}`}
        trail={<RowValue text={currencyText} open={section === "currency"} />}
        expand={{
          open: section === "currency",
          onToggle: () => toggleSection("currency"),
          hideArrow: true,
          children: (
            <div className={`${PANEL} space-y-3 pt-3 pb-3.5`}>
              <div role="radiogroup" aria-label="幣別" className="grid grid-cols-4 gap-2">
                {TRIP_CURRENCIES.map((option) => (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={option === currency}
                    onClick={() => {
                      if (option !== currency) {
                        setCurrency(option);
                        // 不同幣別的匯率差很多，不沿用
                        setRateText("");
                        setError(null);
                      }
                    }}
                    className="ticket-chip"
                  >
                    {option}
                  </button>
                ))}
              </div>
              {isForeign ? (
                <label className="flex items-center gap-3 text-[14px] text-[var(--muted)]">
                  <span className="flex-1">匯率</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={rateText}
                    onChange={(event) => {
                      setRateText(event.target.value);
                      setError(null);
                    }}
                    aria-label="匯率"
                    className="ticket-rate"
                  />
                  <span className="min-w-[84px] text-right text-[15px] whitespace-nowrap text-[var(--text)] tabular-nums">
                    台幣 {converted === null ? "—" : formatAmount(converted)}
                  </span>
                </label>
              ) : null}
            </div>
          ),
        }}
      />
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
