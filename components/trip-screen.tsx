"use client";

import type { ReactNode } from "react";
import { BackButton } from "@/components/back-button";
import { Banner } from "@/components/banner";
import { BottomBar } from "@/components/bottom-bar";
import type {
  PublicRoomDto,
  PublicTripDto,
  PublicTripItemDto,
  PublicTripMemberDto,
  PublicTripPaymentDto,
  TripPaymentPayload,
  TripSettlementMethod,
  UpdateTripMemberPayload,
} from "@/components/client/api";
import { useModalHistory } from "@/components/client/use-modal-history";
import { CopyLinkItem } from "@/components/copy-link-item";
import { EggCat } from "@/components/egg-cat";
import { ChevronDownIcon, MoreIcon } from "@/components/icons";
import { PageTitle } from "@/components/page-title";
import { Popover, PopoverItem } from "@/components/popover";
import { TripAccountModal } from "@/components/trip-account-modal";
import { TripAiLinkModal } from "@/components/trip-ai-link-modal";
import { TripItemModal } from "@/components/trip-item-modal";
import { TripMembersScreen } from "@/components/trip-members-screen";
import { TripPaymentModal } from "@/components/trip-payment-modal";
import {
  TripSettlementMethodItems,
  TripSettlementMethodModal,
} from "@/components/trip-settlement-method";
import {
  TripItemsTable,
  TripMembersTable,
  TripPaymentsTable,
  TripTransfers,
} from "@/components/trip-view";

function TripHeader({ name, onBack, menu }: { name: string; onBack: () => void; menu: (close: () => void) => ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <BackButton onClick={onBack} />
      <div className="flex min-w-0 items-center gap-1">
        <span className="min-w-0 truncate text-[14px] text-[var(--muted)]">{name}</span>
        <Popover trigger={<MoreIcon />} triggerAriaLabel="更多">{menu}</Popover>
      </div>
    </div>
  );
}

/** 打開的視窗。存打開當下的內容，花費在別處被刪掉時視窗才不會自己關掉。item、payment 為 null 是新增。 */
type TripModal =
  | { kind: "item"; item: PublicTripItemDto | null }
  | { kind: "payment"; payment: PublicTripPaymentDto | null; initial?: TripPaymentPayload }
  | { kind: "account" }
  /** 換成 method 之前的確認。 */
  | { kind: "settlementMethod"; method: TripSettlementMethod }
  | { kind: "aiLink" };

interface TripScreenProps {
  room: PublicRoomDto;
  trip: PublicTripDto;
  member: PublicTripMemberDto;
  ownerKey: string | null;
  /** 正在看全部人的結算。 */
  settling: boolean;
  /** 正在管理名單。 */
  managingMembers: boolean;
  onOpenSettle: () => void;
  onOpenMembers: () => void;
  onBack: () => void;
  /** 花費、付款紀錄、收款帳號或名單有變動之後，重新讀取房間。 */
  onRefresh: () => Promise<void>;
  onEditMember: (memberId: string, patch: UpdateTripMemberPayload) => void;
}

/** 旅行房間。開房的人和朋友用同一頁，大家都能記花費、付款紀錄和改名單。 */
export function TripScreen({
  room,
  trip,
  member,
  ownerKey,
  settling,
  managingMembers,
  onOpenSettle,
  onOpenMembers,
  onBack,
  onRefresh,
  onEditMember,
}: TripScreenProps) {
  const modal = useModalHistory<TripModal>();
  const closed = room.status === "closed";
  const hasSettlement = trip.items.length > 0 || trip.payments.length > 0;
  const actor = { memberId: member.id, ownerKey };
  const modalProps = {
    code: room.code,
    onBusyChange: modal.setBusy,
    onClose: modal.close,
    onRefresh,
  };

  if (managingMembers) {
    return (
      <TripMembersScreen
        code={room.code}
        trip={trip}
        closed={closed}
        onBack={onBack}
        onRefresh={onRefresh}
        onEditMember={onEditMember}
      />
    );
  }

  if (settling) {
    return (
      <div key="settle" className="relative flex flex-1 flex-col page-enter">
        <EggCat kind="peek" />
        <TripHeader
          name={member.name}
          onBack={onBack}
          menu={(closeMenu) => (
            <>
              <PopoverItem
                onClick={() => {
                  closeMenu();
                  modal.open({ kind: "account" });
                }}
              >
                收款帳號
              </PopoverItem>
              {!closed && trip.isOwner && ownerKey ? (
                <TripSettlementMethodItems
                  code={room.code}
                  trip={trip}
                  ownerKey={ownerKey}
                  closeMenu={closeMenu}
                  onConfirm={(method) => modal.open({ kind: "settlementMethod", method })}
                  onRefresh={onRefresh}
                />
              ) : null}
            </>
          )}
        />
        <PageTitle>結算</PageTitle>
        {closed ? (
          <Banner tone="neutral" className="stagger-item mb-5">
            房間已關閉
          </Banner>
        ) : null}
        <div className="stagger-item space-y-7 pb-10" style={{ ["--i" as string]: 1 }}>
          <TripTransfers
            trip={trip}
            memberId={member.id}
            onPay={
              closed
                ? undefined
                : (transfer) => modal.open({ kind: "payment", payment: null, initial: transfer })
            }
          />
          <TripPaymentsTable
            trip={trip}
            memberId={member.id}
            closed={closed}
            onAdd={() => modal.open({ kind: "payment", payment: null })}
            onSelect={(payment) => modal.open({ kind: "payment", payment })}
          />
          <TripMembersTable trip={trip} />
        </div>

        {modal.content?.kind === "payment" ? (
          <TripPaymentModal
            {...modalProps}
            trip={trip}
            actor={actor}
            payment={modal.content.payment}
            initial={modal.content.initial}
          />
        ) : null}
        {modal.content?.kind === "settlementMethod" && ownerKey ? (
          <TripSettlementMethodModal
            {...modalProps}
            trip={trip}
            method={modal.content.method}
            ownerKey={ownerKey}
          />
        ) : null}
        {modal.content?.kind === "account" ? (
          <TripAccountModal {...modalProps} trip={trip} actor={actor} closed={closed} />
        ) : null}
      </div>
    );
  }

  return (
    <div key="items" className="relative flex flex-1 flex-col page-enter">
      <EggCat kind="peek" />
      <TripHeader
        name={member.name}
        onBack={onBack}
        menu={(closeMenu) => (
          <>
            <CopyLinkItem code={room.code} closeMenu={closeMenu} />
            {hasSettlement ? null : (
              <PopoverItem
                onClick={() => {
                  closeMenu();
                  onOpenSettle();
                }}
              >
                結算
              </PopoverItem>
            )}
            <PopoverItem
              onClick={() => {
                closeMenu();
                onOpenMembers();
              }}
            >
              名單
            </PopoverItem>
            <PopoverItem
              onClick={() => {
                closeMenu();
                modal.open({ kind: "aiLink" });
              }}
            >
              AI 連結
            </PopoverItem>
          </>
        )}
      />

      <PageTitle>{room.name}</PageTitle>

      {closed ? (
        <Banner tone="neutral" className="stagger-item mb-5">
          房間已關閉
        </Banner>
      ) : null}

      <div className="stagger-item space-y-7 pb-10" style={{ ["--i" as string]: 1 }}>
        {hasSettlement ? (
          <section>
            <button
              type="button"
              onClick={onOpenSettle}
              className="-mx-2 -mt-2 inline-flex items-center gap-0.5 rounded-[8px] px-2 py-2 transition-colors hover:bg-[var(--surface)]"
            >
              <span className="text-[13px] text-[var(--muted)]">結算</span>
              <ChevronDownIcon className="h-3.5 w-3.5 -rotate-90 text-[var(--muted)]" />
            </button>
            <TripTransfers trip={trip} memberId={member.id} onlyMine />
          </section>
        ) : null}
        <TripItemsTable
          trip={trip}
          member={member}
          onSelectItem={closed ? undefined : (item) => modal.open({ kind: "item", item })}
        />
      </div>

      {closed ? null : (
        <>
          <div className="flex-1" />
          <BottomBar>
            <button
              type="button"
              onClick={() => modal.open({ kind: "item", item: null })}
              className="btn-base btn-primary w-full"
            >
              新增花費
            </button>
          </BottomBar>
        </>
      )}

      {modal.content?.kind === "item" ? (
        <TripItemModal
          {...modalProps}
          trip={trip}
          editorId={member.id}
          item={modal.content.item}
        />
      ) : null}
      {modal.content?.kind === "aiLink" ? (
        <TripAiLinkModal
          code={room.code}
          trip={trip}
          member={member}
          closed={closed}
          ownerKey={trip.isOwner ? ownerKey : null}
          onBusyChange={modal.setBusy}
          onClose={modal.close}
        />
      ) : null}
    </div>
  );
}
