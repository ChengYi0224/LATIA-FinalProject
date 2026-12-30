"use client";

import type {
  PublicTripDto,
  PublicTripItemDto,
  PublicTripMemberDto,
  PublicTripPaymentDto,
} from "@/components/client/api";
import { BillPaymentInfo, formatAmount, formatColumn } from "@/components/bill-view";
import { EmptyState } from "@/components/empty-state";
import { List, ListRow } from "@/components/list";
import { TextButton } from "@/components/text-button";

export function getTripMemberName(trip: PublicTripDto, memberId: string | null): string {
  return trip.members.find((member) => member.id === memberId)?.name ?? "";
}

interface TripPairProps {
  trip: PublicTripDto;
  pair: { fromMemberId: string; toMemberId: string };
}

/** 「小美 → 阿義」：誰付給誰。 */
export function TripPair({ trip, pair }: TripPairProps) {
  return (
    <>
      {getTripMemberName(trip, pair.fromMemberId)}
      <span aria-label="付款給" role="img" className="mx-2 font-normal opacity-60">
        →
      </span>
      {getTripMemberName(trip, pair.toMemberId)}
    </>
  );
}

/** 名字很長會換行，兩邊的缺口跟著虛線走。 */
function alignNotch(footer: HTMLDivElement | null) {
  const ticket = footer?.closest<HTMLElement>(".ticket-row");
  if (!footer || !ticket) {
    return;
  }
  const observer = new ResizeObserver(() => {
    const top = footer.getBoundingClientRect().top - ticket.getBoundingClientRect().top;
    ticket.style.setProperty("--notch-y", `${top}px`);
  });
  observer.observe(ticket);
  return () => {
    observer.disconnect();
    ticket.style.removeProperty("--notch-y");
  };
}

/** 「JPY 1,500」：外幣的原本金額。台幣沒有。 */
export function getOriginalAmountText(item: PublicTripItemDto): string | undefined {
  return item.originalAmount === null
    ? undefined
    : `${item.currency} ${formatAmount(item.originalAmount)}`;
}

/** 名字旁邊的小字。 */
export function getMemberTag(member: { isActive: boolean }): string | undefined {
  return member.isActive ? undefined : "已停用";
}

/** 啟用的照原本順序排在前面，已停用的照原本順序排在後面。不改原始陣列。 */
export function sortTripMembers<T extends { isActive: boolean }>(
  members: ReadonlyArray<T>,
): T[] {
  return [
    ...members.filter((member) => member.isActive),
    ...members.filter((member) => !member.isActive),
  ];
}

interface TripItemsTableProps {
  trip: PublicTripDto;
  member: PublicTripMemberDto;
  /** 點一筆花費就能改。房間關閉後不傳。 */
  onSelectItem?: (item: PublicTripItemDto) => void;
}

/** 旅行花費清單與合計，最右邊是自己的負擔。 */
export function TripItemsTable({ trip, member, onSelectItem }: TripItemsTableProps) {
  if (trip.items.length === 0) {
    return <EmptyState title="沒有花費" />;
  }
  const shares = formatColumn(trip.items.map((item) => item.shares[member.id] ?? 0));

  return (
    <List label="花費" head={["花費", "總價", "負擔"]}>
      {trip.items.map((item, index) => {
        const payer = `${getTripMemberName(trip, item.payerMemberId)} 付款`;
        const original = getOriginalAmountText(item);
        return (
          <ListRow
            key={item.id}
            name={item.name}
            tag={
              original ? (
                <>
                  {`${payer}　`}
                  <span className="whitespace-nowrap">{original}</span>
                </>
              ) : (
                payer
              )
            }
            values={[formatAmount(item.price), shares[index]]}
            strong
            onClick={onSelectItem ? () => onSelectItem(item) : undefined}
          />
        );
      })}
      <ListRow
        name="合計"
        tone="total"
        values={[formatAmount(trip.total), formatAmount(member.share)]}
        strong
      />
    </List>
  );
}

/** 每個人付了多少、要負擔多少。 */
export function TripMembersTable({ trip }: { trip: PublicTripDto }) {
  return (
    <List label="名單" head={["名單", "付款", "負擔"]}>
      {sortTripMembers(trip.members).map((member) => (
        <ListRow
          key={member.id}
          name={member.name}
          tag={getMemberTag(member)}
          dim={!member.isActive}
          values={[formatAmount(member.paid), formatAmount(member.share)]}
        />
      ))}
    </List>
  );
}

interface TripTransfersProps {
  trip: PublicTripDto;
  memberId: string;
  /** 只列和這個人有關的。不加時列出全部，和他有關的排前面。 */
  onlyMine?: boolean;
  /** 記一筆付款。結算頁才傳，房間關閉後不傳。 */
  onPay?: (transfer: PublicTripDto["transfers"][number]) => void;
  /** 換結算方式的確認才傳，要退錢的標「退回」。 */
  isRefund?: (transfer: PublicTripDto["transfers"][number]) => boolean;
}

/** 照目前花費減掉付款紀錄後，還差誰要付給誰多少。一筆是一張車票。 */
export function TripTransfers({
  trip,
  memberId,
  onlyMine = false,
  onPay,
  isRefund,
}: TripTransfersProps) {
  const isMine = (transfer: PublicTripDto["transfers"][number]) =>
    transfer.fromMemberId === memberId || transfer.toMemberId === memberId;
  const mine = trip.transfers.filter(isMine);
  const transfers = onlyMine
    ? mine
    : [...mine, ...trip.transfers.filter((transfer) => !isMine(transfer))];

  if (transfers.length === 0) {
    return <p className="text-[15px] text-[var(--muted)]">已結清</p>;
  }

  return (
    <List label="結算" values={1} separate>
      {transfers.map((transfer) => {
        // 花費頁的車票只看金額，結算頁才展開帳號
        const isMyDebt = !onlyMine && transfer.fromMemberId === memberId;
        const recipient = isMyDebt
          ? trip.members.find((entry) => entry.id === transfer.toMemberId)
          : undefined;
        const payment = recipient?.payment ?? null;
        const canPay = onPay !== undefined && isMyDebt;
        const canOwnerPay = onPay !== undefined && !isMyDebt && trip.isOwner;
        const hasFooter = isMyDebt && (payment !== null || canPay);

        return (
          <ListRow
            key={`${transfer.fromMemberId}-${transfer.toMemberId}`}
            // 紙往兩邊多出來，票上的字才會和上面的清單對齊
            className={`ticket-row -mx-4.5 px-4.5 font-bold ${hasFooter ? "ticket-row--split" : ""}`}
            name={<TripPair trip={trip} pair={transfer} />}
            tag={isRefund?.(transfer) ? "退回" : undefined}
            tagTone="bad"
            values={[formatAmount(transfer.amount)]}
            strong
            onClick={canOwnerPay ? () => onPay(transfer) : undefined}
            footer={
              hasFooter ? (
                <div
                  ref={alignNotch}
                  className="space-y-2.5 border-t-[1.5px] border-dashed border-white/20 pt-2.5 pb-3 font-normal"
                >
                  {payment ? <BillPaymentInfo payment={payment} hideTitle /> : null}
                  {canPay ? (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => onPay(transfer)}
                        className="btn-base btn-primary btn-sm"
                      >
                        付款
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : undefined
            }
          />
        );
      })}
    </List>
  );
}

interface TripPaymentsTableProps {
  trip: PublicTripDto;
  memberId: string;
  closed: boolean;
  onAdd: () => void;
  onSelect: (payment: PublicTripPaymentDto) => void;
}

/** 結算頁的付款紀錄清單。 */
export function TripPaymentsTable({
  trip,
  memberId,
  closed,
  onAdd,
  onSelect,
}: TripPaymentsTableProps) {
  return (
    <section aria-label="付款紀錄">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <h2 className="text-[13px] text-[var(--faint)]">付款紀錄</h2>
        {closed ? null : (
          <TextButton onClick={onAdd} className="action-link-accent">
            新增
          </TextButton>
        )}
      </div>
      {trip.payments.length === 0 ? (
        <EmptyState title="沒有付款紀錄" />
      ) : (
        <List label="付款紀錄" values={1}>
          {trip.payments.map((payment) => {
            const canEdit =
              !closed &&
              (trip.isOwner ||
                payment.fromMemberId === memberId ||
                payment.toMemberId === memberId);
            return (
              <ListRow
                key={payment.id}
                name={<TripPair trip={trip} pair={payment} />}
                values={[formatAmount(payment.amount)]}
                strong
                onClick={canEdit ? () => onSelect(payment) : undefined}
              />
            );
          })}
        </List>
      )}
    </section>
  );
}
