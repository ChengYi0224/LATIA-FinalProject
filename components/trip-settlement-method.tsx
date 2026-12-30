"use client";

import { useEffect, useRef, useState } from "react";
import {
  updateTripSettlementMethod,
  type PublicTripDto,
  type TripSettlementMethod,
} from "@/components/client/api";
import { Modal } from "@/components/modal";
import { PopoverGroup, PopoverItem } from "@/components/popover";
import { useToast } from "@/components/toast";
import { TripTransfers } from "@/components/trip-view";
import { calculateTrip, isTripRefund, type TripItemInput } from "@/lib/trip/calculate";

const METHOD_LABELS: Record<TripSettlementMethod, string> = {
  net: "互相抵銷",
  direct: "還給付款的人",
};
const METHODS: ReadonlyArray<TripSettlementMethod> = ["net", "direct"];

function toTripItemInputs(trip: PublicTripDto): TripItemInput[] {
  return trip.items.map(({ id, price, payerMemberId, weights }) => ({
    id,
    price,
    payerMemberId,
    shares: Object.entries(weights).map(([memberId, weight]) => ({ memberId, weight })),
  }));
}

interface TripSettlementMethodItemsProps {
  code: string;
  trip: PublicTripDto;
  ownerKey: string;
  closeMenu: () => void;
  /** 已經有人付過款，要先確認才能換。 */
  onConfirm: (method: TripSettlementMethod) => void;
  onRefresh: () => Promise<void>;
}

/** 結算頁「⋯」裡的「結算方式」，只給開房的人。 */
export function TripSettlementMethodItems({
  code,
  trip,
  ownerKey,
  closeMenu,
  onConfirm,
  onRefresh,
}: TripSettlementMethodItemsProps) {
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const openRef = useRef(true);

  useEffect(() => {
    openRef.current = true;
    return () => {
      openRef.current = false;
    };
  }, []);

  const handlePick = async (method: TripSettlementMethod) => {
    if (method === trip.settlementMethod) {
      closeMenu();
      return;
    }
    if (trip.payments.length > 0) {
      closeMenu();
      onConfirm(method);
      return;
    }
    // 選單留到存完，等的時候才不會又選一次
    setBusy(true);
    const res = await updateTripSettlementMethod(code, ownerKey, method);
    await onRefresh();
    // 等的時候關掉選單去做別的事，就不要跳出確認視窗蓋掉
    const stillOpen = openRef.current;
    if (stillOpen) {
      closeMenu();
    }
    if (!res.ok && res.error === "payments_exist" && stillOpen) {
      onConfirm(method);
      return;
    }
    showToast(res.ok ? "已切換" : res.message);
  };

  return (
    <PopoverGroup label="結算方式">
      {METHODS.map((method) => (
        <PopoverItem
          key={method}
          checked={trip.settlementMethod === method}
          disabled={busy}
          onClick={() => void handlePick(method)}
        >
          {METHOD_LABELS[method]}
        </PopoverItem>
      ))}
    </PopoverGroup>
  );
}

interface TripSettlementMethodModalProps {
  code: string;
  trip: PublicTripDto;
  method: TripSettlementMethod;
  ownerKey: string;
  onBusyChange: (busy: boolean) => void;
  onClose: () => void;
  onRefresh: () => Promise<void>;
}

/** 有人付過款之後再換，先列出換了會變成誰付給誰。 */
export function TripSettlementMethodModal({
  code,
  trip,
  method,
  ownerKey,
  onBusyChange,
  onClose,
  onRefresh,
}: TripSettlementMethodModalProps) {
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);

  // trip 一直是最新的，視窗開著時有人記帳，列出來的也會跟著變
  const memberIds = trip.members.map((member) => member.id);
  const items = toTripItemInputs(trip);
  const preview: PublicTripDto = {
    ...trip,
    transfers: calculateTrip(memberIds, items, { method, payments: trip.payments }).transfers,
  };
  const itemsOnlyDirect = calculateTrip(memberIds, items, { method: "direct" });
  const itemsOnlyNet =
    method === "net" ? calculateTrip(memberIds, items, { method: "net" }) : itemsOnlyDirect;
  const itemsOnly = {
    direct: itemsOnlyDirect.transfers,
    netTotals: itemsOnlyNet.memberTotals,
  };

  const handleConfirm = async () => {
    setBusy(true);
    onBusyChange(true);
    const res = await updateTripSettlementMethod(code, ownerKey, method, preview.transfers);
    await onRefresh();
    setBusy(false);
    onBusyChange(false);
    if (!res.ok && res.error === "conflict") {
      showToast("內容已變更，請重新確認");
      return;
    }
    showToast(res.ok ? "已切換" : res.message);
    onClose();
  };

  return (
    <Modal
      open
      confirm
      title="結算方式確認"
      onClose={() => {
        if (!busy) {
          onClose();
        }
      }}
      actions={
        <>
          <button type="button" disabled={busy} onClick={onClose} className="btn-base flex-1">
            取消
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleConfirm()}
            className="btn-base btn-primary flex-1"
          >
            {busy ? "切換中" : "切換"}
          </button>
        </>
      }
    >
      <p className="mb-3">已有人付款，切換後如下</p>
      {/* 只列誰付給誰，不帶自己的收款帳號和付款按鈕；筆數多時限制高度並可捲動 */}
      <div className="-mx-4.5 max-h-[45dvh] overflow-y-auto overscroll-contain px-4.5">
        <TripTransfers
          trip={preview}
          memberId=""
          isRefund={(transfer) => isTripRefund(itemsOnly, method, transfer)}
        />
      </div>
    </Modal>
  );
}
