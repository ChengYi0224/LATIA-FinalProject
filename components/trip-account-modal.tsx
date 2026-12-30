"use client";

import { useState } from "react";
import { BillPaymentInfo } from "@/components/bill-view";
import {
  saveTripMemberAccount,
  type PublicTripDto,
  type PublicTripMemberDto,
  type TripActor,
} from "@/components/client/api";
import {
  EMPTY_PAYMENT_ERRORS,
  validatePaymentFields,
  type PaymentInfo,
} from "@/components/client/bill-form";
import { readSavedPayments, savePayment } from "@/components/client/storage";
import { List } from "@/components/list";
import { Modal } from "@/components/modal";
import { PaymentFields } from "@/components/payment-fields";
import { TripMemberRow, useTripRecord } from "@/components/trip-record-modal";

interface TripAccountModalProps {
  code: string;
  trip: PublicTripDto;
  actor: TripActor;
  closed: boolean;
  onBusyChange: (busy: boolean) => void;
  onClose: () => void;
  onRefresh: () => Promise<void>;
}

const EMPTY_PAYMENT: PaymentInfo = { bankCode: "", account: "" };

function samePayment(a: PaymentInfo | null, b: PaymentInfo | null): boolean {
  return a === b || (a !== null && b !== null && a.bankCode === b.bankCode && a.account === b.account);
}

/** 填收款帳號。一般成員填自己的，房主可以換成別人代填；房間關閉後只能看和複製。 */
export function TripAccountModal({
  code,
  trip,
  actor,
  closed,
  onBusyChange,
  onClose,
  onRefresh,
}: TripAccountModalProps) {
  // 填到一半房間才被關閉時維持可編輯，送出才會顯示「房間已關閉」
  const [readOnly] = useState(closed);
  // 填自己的才帶入這台裝置上次用過的
  const getPrefilled = (entry: PublicTripMemberDto): PaymentInfo | null =>
    !entry.payment && entry.id === actor.memberId ? (readSavedPayments()[0] ?? null) : null;

  const initial = trip.members.find((entry) => entry.id === actor.memberId) ?? trip.members[0];
  const [target, setTarget] = useState(initial);
  const [picking, setPicking] = useState(false);
  /** 表單照哪一份帳號打開。儲存時發現別人改過，就換成最新的那份。 */
  const [opened, setOpened] = useState(initial.payment);
  const [initialDraft] = useState(() => {
    const auto = getPrefilled(initial);
    return { auto, draft: initial.payment ?? auto ?? EMPTY_PAYMENT };
  });
  const [prefilled, setPrefilled] = useState<PaymentInfo | null>(initialDraft.auto);
  const [draft, setDraft] = useState<PaymentInfo>(initialDraft.draft);
  const [errors, setErrors] = useState<Partial<PaymentInfo>>({});

  const record = useTripRecord({
    code,
    ownerKey: actor.ownerKey,
    isNew: false,
    showLatest: (latestTrip) => {
      const latest = latestTrip.members.find((entry) => entry.id === target.id);
      setOpened(latest?.payment ?? null);
      setPrefilled(null);
      setDraft(latest?.payment ?? EMPTY_PAYMENT);
    },
    onBusyChange,
    onClose,
    onRefresh,
  });
  const busy = record.busy !== null;

  const handlePick = (memberId: string) => {
    const next = trip.members.find((entry) => entry.id === memberId);
    setPicking(false);
    if (busy || !next || next.id === target.id) {
      return;
    }
    const auto = getPrefilled(next);
    setTarget(next);
    setOpened(next.payment);
    setPrefilled(auto);
    setDraft(next.payment ?? auto ?? EMPTY_PAYMENT);
    setErrors({});
    record.setError(null);
  };

  const submit = (next: PaymentInfo | null) => {
    setErrors({});
    void record.run("save", () => saveTripMemberAccount(code, target.id, next, opened, actor), {
      toast: next ? "已儲存" : "已清除",
      // 代填別人的不會變成自己的預設帳號
      onSaved: () => {
        if (next && target.id === actor.memberId) {
          savePayment(next);
        }
      },
      isAlreadySaved: (latestTrip) =>
        samePayment(
          latestTrip.members.find((entry) => entry.id === target.id)?.payment ?? null,
          next,
        ),
    });
  };

  const handleSave = () => {
    const checked = validatePaymentFields(true, draft.bankCode, draft.account);
    if (!checked.ok) {
      setErrors(checked.errors);
    } else if (checked.payment || opened) {
      // 兩格都清空等於清除
      submit(checked.payment);
    } else {
      setErrors(EMPTY_PAYMENT_ERRORS);
    }
  };

  const showUnsaved = !readOnly && !opened && prefilled !== null && samePayment(draft, prefilled);

  return (
    <Modal
      open
      title="收款帳號"
      titleAside={showUnsaved ? "未儲存" : undefined}
      onClose={() => {
        if (!busy) {
          onClose();
        }
      }}
      actions={
        readOnly ? (
          <button type="button" onClick={onClose} className="btn-base flex-1">
            關閉
          </button>
        ) : (
          <>
            {opened ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => submit(null)}
                className="btn-base btn-danger w-[104px]"
              >
                清除
              </button>
            ) : (
              <button type="button" disabled={busy} onClick={onClose} className="btn-base flex-1">
                取消
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={handleSave}
              className="btn-base btn-primary flex-1"
            >
              {busy ? "儲存中" : "儲存"}
            </button>
          </>
        )
      }
    >
      {trip.isOwner ? (
        <List trail dense className="mb-4">
          <TripMemberRow
            label="收款人"
            members={trip.members}
            selected={target}
            open={picking}
            onToggle={() => setPicking((prev) => !prev)}
            onPick={handlePick}
          />
        </List>
      ) : null}
      {readOnly ? (
        target.payment ? (
          <BillPaymentInfo payment={target.payment} hideTitle />
        ) : (
          <p className="text-[14px] text-[var(--muted)]">未填</p>
        )
      ) : (
        <>
          <PaymentFields
            value={draft}
            errors={errors}
            onChange={(patch) => {
              setDraft((prev) => ({ ...prev, ...patch }));
              setErrors({});
              record.setError(null);
            }}
          />
          {record.error ? (
            <p className="mt-2 text-[13px] text-[var(--bad)]" role="alert">
              {record.error}
            </p>
          ) : null}
        </>
      )}
    </Modal>
  );
}
