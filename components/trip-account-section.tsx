"use client";

import { useState } from "react";
import { BillPaymentInfo } from "@/components/bill-view";
import {
  fetchRoom,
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
import { Collapsible } from "@/components/collapsible";
import { List, ListRow } from "@/components/list";
import { Modal } from "@/components/modal";
import { PaymentFields } from "@/components/payment-fields";
import { useToast } from "@/components/toast";

interface AccountFormOptions {
  code: string;
  /** 帳號是誰的。 */
  target: PublicTripMemberDto;
  actor: TripActor;
  onBusyChange?: (busy: boolean) => void;
  onDone: () => void;
  onRefresh: () => Promise<void>;
}

/** 填收款帳號的表單。本人和房主代填共用，只有按鈕的位置不同。 */
function useAccountForm({
  code,
  target,
  actor,
  onBusyChange,
  onDone,
  onRefresh,
}: AccountFormOptions) {
  const { showToast } = useToast();
  const isMine = target.id === actor.memberId;
  /** 表單照哪一份帳號打開。儲存時發現別人改過，就換成最新的那份。 */
  const [opened, setOpened] = useState(target.payment);
  const [draft, setDraft] = useState<PaymentInfo>(
    () =>
      target.payment ??
      // 填自己的才帶入這台裝置上次用過的
      (isMine ? readSavedPayments()[0] : undefined) ?? { bankCode: "", account: "" },
  );
  const [errors, setErrors] = useState<Partial<PaymentInfo>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const showLatest = async (): Promise<string> => {
    const res = await fetchRoom(code, null, actor.ownerKey);
    if (!res.ok) {
      return res.message;
    }
    const latest = res.data.trip?.members.find((member) => member.id === target.id);
    setOpened(latest?.payment ?? null);
    setDraft(latest?.payment ?? { bankCode: "", account: "" });
    return "內容已變更，請重新確認";
  };

  const submit = async (next: PaymentInfo | null) => {
    if (busy) {
      return;
    }
    setBusy(true);
    onBusyChange?.(true);
    setErrors({});
    setSubmitError(null);
    const res = await saveTripMemberAccount(code, target.id, next, opened, actor);
    if (res.ok) {
      // 代填別人的不會變成自己的預設帳號
      if (next && isMine) {
        savePayment(next);
      }
      await onRefresh();
      showToast(next ? "已儲存" : "已清除");
    } else {
      setSubmitError(res.error === "conflict" ? await showLatest() : res.message);
    }
    setBusy(false);
    onBusyChange?.(false);
    if (res.ok) {
      onDone();
    } else {
      void onRefresh();
    }
  };

  const save = () => {
    const checked = validatePaymentFields(true, draft.bankCode, draft.account);
    if (!checked.ok) {
      setErrors(checked.errors);
    } else if (checked.payment || opened) {
      // 兩格都清空等於清除
      void submit(checked.payment);
    } else {
      setErrors(EMPTY_PAYMENT_ERRORS);
    }
  };

  const fields = (
    <>
      <PaymentFields
        value={draft}
        errors={errors}
        onChange={(patch) => {
          setDraft((prev) => ({ ...prev, ...patch }));
          setErrors({});
          setSubmitError(null);
        }}
      />
      {submitError ? (
        <p className="mt-2 text-[13px] text-[var(--bad)]" role="alert">
          {submitError}
        </p>
      ) : null}
    </>
  );

  return { fields, busy, hasSaved: opened !== null, save, clear: () => void submit(null) };
}

/** 展開後直接填自己的帳號。 */
function MyAccountForm(options: AccountFormOptions) {
  const { fields, busy, hasSaved, save, clear } = useAccountForm(options);
  return (
    <div className="pb-3">
      {fields}
      <div className="mt-3 flex justify-end gap-2.5">
        {hasSaved ? (
          <button
            type="button"
            disabled={busy}
            onClick={clear}
            className="btn-base btn-danger btn-sm"
          >
            清除
          </button>
        ) : null}
        <button type="button" disabled={busy} onClick={save} className="btn-base btn-primary btn-sm">
          {busy ? "儲存中" : "儲存"}
        </button>
      </div>
    </div>
  );
}

/** 房主代填一個人的帳號。 */
export function TripAccountModal({
  onClose,
  ...options
}: Omit<AccountFormOptions, "onDone"> & { onClose: () => void }) {
  const { fields, busy, hasSaved, save, clear } = useAccountForm({ ...options, onDone: onClose });
  return (
    <Modal
      open
      title="收款帳號"
      onClose={() => {
        if (!busy) {
          onClose();
        }
      }}
      actions={
        <>
          {hasSaved ? (
            <button
              type="button"
              disabled={busy}
              onClick={clear}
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
            onClick={save}
            className="btn-base btn-primary flex-1"
          >
            {busy ? "儲存中" : "儲存"}
          </button>
        </>
      }
    >
      <p className="mb-3 text-[14px] text-[var(--text)]">{options.target.name}</p>
      {fields}
    </Modal>
  );
}

interface TripAccountSectionProps {
  code: string;
  trip: PublicTripDto;
  member: PublicTripMemberDto;
  actor: TripActor;
  closed: boolean;
  /** 房主點一個人代填。 */
  onSelectMember: (member: PublicTripMemberDto) => void;
  onRefresh: () => Promise<void>;
}

/** 結算頁的收款帳號，預設收起。一般成員填自己的，房主看得到全部的人。 */
export function TripAccountSection({
  code,
  trip,
  member,
  actor,
  closed,
  onSelectMember,
  onRefresh,
}: TripAccountSectionProps) {
  const [open, setOpen] = useState(false);
  /** 每次展開都重新帶入當下的帳號。 */
  const [round, setRound] = useState(0);

  // 已關閉、自己沒填，也不是房主時，沒有東西可看
  if (closed && !trip.isOwner && !member.payment) {
    return null;
  }

  return (
    <section aria-label="收款帳號" className="border-t border-b border-[var(--line)]">
      <Collapsible
        label="收款帳號"
        summary={member.payment?.bankCode ?? "未填"}
        prominent
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) {
            setRound((prev) => prev + 1);
          }
        }}
      >
        {trip.isOwner ? (
          <div className="pb-2">
            <List label="成員收款帳號" trail dense>
              {trip.members.map((entry) => (
                <ListRow
                  key={entry.id}
                  name={entry.name}
                  tag={entry.id === member.id ? "我" : undefined}
                  trail={
                    <span
                      data-col="value-0"
                      className="text-right text-[14px] text-[var(--muted)] wrap-anywhere"
                    >
                      {entry.payment ? `${entry.payment.bankCode} ${entry.payment.account}` : "未填"}
                    </span>
                  }
                  onClick={closed ? undefined : () => onSelectMember(entry)}
                />
              ))}
            </List>
          </div>
        ) : closed ? (
          <div className="pb-3">
            <BillPaymentInfo payment={member.payment} hideTitle />
          </div>
        ) : (
          <MyAccountForm
            key={round}
            code={code}
            target={member}
            actor={actor}
            onDone={() => setOpen(false)}
            onRefresh={onRefresh}
          />
        )}
      </Collapsible>
    </section>
  );
}
