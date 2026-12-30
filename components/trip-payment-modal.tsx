"use client";

import { useState } from "react";
import { AmountInput } from "@/components/amount-input";
import { formatAmount } from "@/components/bill-view";
import {
  deleteTripPayment,
  saveTripPayment,
  type PublicTripDto,
  type PublicTripPaymentDto,
  type TripActor,
  type TripPaymentPayload,
} from "@/components/client/api";
import { ListRow } from "@/components/list";
import {
  getEditorName,
  TripMemberRow,
  TripRecordModal,
  useTripRecord,
} from "@/components/trip-record-modal";
import { sortTripMembers, TripPair } from "@/components/trip-view";
import { TRIP_PAYMENT_AMOUNT_MAX, TRIP_PAYMENT_AMOUNT_MIN } from "@/lib/validation/room";

interface TripPaymentModalProps {
  code: string;
  trip: PublicTripDto;
  actor: TripActor;
  /** null 是新增。 */
  payment: PublicTripPaymentDto | null;
  /** 從車票按「付款」進來時，帶入對象和差額。 */
  initial?: TripPaymentPayload;
  onBusyChange: (busy: boolean) => void;
  onClose: () => void;
  onRefresh: () => Promise<void>;
}

function parseAmount(text: string): number | null {
  const amount = /^\d+$/.test(text) ? Number(text) : 0;
  return amount >= TRIP_PAYMENT_AMOUNT_MIN && amount <= TRIP_PAYMENT_AMOUNT_MAX ? amount : null;
}

/** 新增或編輯一筆付款紀錄。打開時才掛上，內容不受背景更新影響。 */
export function TripPaymentModal({
  code,
  trip,
  actor,
  payment,
  initial,
  onBusyChange,
  onClose,
  onRefresh,
}: TripPaymentModalProps) {
  const { members, isOwner } = trip;
  const otherThan = (id: string) =>
    sortTripMembers(members).find((member) => member.id !== id)?.id ?? id;
  const start = payment ?? initial;

  /** 表單照哪一份內容打開。儲存時發現別人改過，就換成最新的那份。 */
  const [current, setCurrent] = useState(payment);
  const [fromId, setFromId] = useState(start?.fromMemberId ?? actor.memberId);
  const [toId, setToId] = useState(start?.toMemberId ?? otherThan(actor.memberId));
  const [amountText, setAmountText] = useState(start ? String(start.amount) : "");
  const [section, setSection] = useState<"from" | "to" | null>(null);

  const record = useTripRecord({
    code,
    ownerKey: actor.ownerKey,
    isNew: current === null,
    unsureMessage: "連線中斷，付款可能已儲存，請先確認清單",
    showLatest: ({ payments }) => {
      const latest = payments.find((entry) => entry.id === current?.id);
      if (!latest) {
        return "付款紀錄已刪除";
      }
      setCurrent(latest);
      setFromId(latest.fromMemberId);
      setToId(latest.toMemberId);
      setAmountText(String(latest.amount));
    },
    onBusyChange,
    onClose,
    onRefresh,
  });
  const { setError, run } = record;

  const toggle = (next: "from" | "to") => setSection((prev) => (prev === next ? null : next));

  const handleSave = () => {
    const amount = parseAmount(amountText);
    if (amount === null) {
      setError(`${TRIP_PAYMENT_AMOUNT_MIN} 到 ${TRIP_PAYMENT_AMOUNT_MAX} 的整數`);
      return;
    }
    void run("save", () =>
      saveTripPayment(code, current, { fromMemberId: fromId, toMemberId: toId, amount }, actor),
    );
  };

  const title = current ? "付款紀錄" : "付款";

  return (
    <TripRecordModal
      record={record}
      title={title}
      header={
        <>
          <span className="text-[22px] font-semibold text-[var(--text)]">{title}</span>
          <AmountInput
            value={amountText}
            placeholder="金額"
            ariaLabel="金額"
            onChange={(next) => {
              setAmountText(next);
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
              title: "刪除付款確認",
              row: (
                <ListRow
                  name={<TripPair trip={trip} pair={current} />}
                  values={[formatAmount(current.amount)]}
                  strong
                />
              ),
              action: () => deleteTripPayment(code, current, actor),
            }
          : undefined
      }
    >
      {/* 一般成員只能記自己付的，存過之後對象就不能換。房主都能換 */}
      <TripMemberRow
        label="付款人"
        members={members}
        selected={members.find((member) => member.id === fromId)}
        open={section === "from"}
        onToggle={isOwner ? () => toggle("from") : undefined}
        onPick={(id) => {
          setFromId(id);
          if (toId === id) {
            setToId(otherThan(id));
          }
          setSection(null);
          setError(null);
        }}
      />
      <TripMemberRow
        label="收款人"
        members={isOwner ? members : members.filter((member) => member.id !== fromId)}
        selected={members.find((member) => member.id === toId)}
        open={section === "to"}
        onToggle={isOwner || current === null ? () => toggle("to") : undefined}
        onPick={(id) => {
          setToId(id);
          if (fromId === id) {
            setFromId(otherThan(id));
          }
          setSection(null);
          setError(null);
        }}
      />
    </TripRecordModal>
  );
}
