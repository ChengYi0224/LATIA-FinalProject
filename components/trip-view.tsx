"use client";

import type {
  PublicTripDto,
  PublicTripItemDto,
  PublicTripMemberDto,
} from "@/components/client/api";
import { formatAmount, formatColumn } from "@/components/bill-view";
import { EmptyState } from "@/components/empty-state";
import { List, ListRow } from "@/components/list";

export function getTripMemberName(trip: PublicTripDto, memberId: string | null): string {
  return trip.members.find((member) => member.id === memberId)?.name ?? "";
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
      {trip.items.map((item, index) => (
        <ListRow
          key={item.id}
          name={item.name}
          tag={`${getTripMemberName(trip, item.payerMemberId)} 付款`}
          values={[formatAmount(item.price), shares[index]]}
          strong
          onClick={onSelectItem ? () => onSelectItem(item) : undefined}
        />
      ))}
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
      {trip.members.map((member) => (
        <ListRow
          key={member.id}
          name={member.name}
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
}

/** 照目前的花費，誰要付給誰多少。一筆是一張車票。 */
export function TripTransfers({ trip, memberId, onlyMine = false }: TripTransfersProps) {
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
      {transfers.map((transfer) => (
        <ListRow
          key={`${transfer.fromMemberId}-${transfer.toMemberId}`}
          // 紙往兩邊多出來，票上的字才會和上面的清單對齊
          className="ticket-row -mx-4.5 px-4.5 font-bold"
          name={
            <>
              {getTripMemberName(trip, transfer.fromMemberId)}
              <span aria-label="付款給" role="img" className="mx-2 font-normal text-[var(--text)]/70">
                →
              </span>
              {getTripMemberName(trip, transfer.toMemberId)}
            </>
          }
          values={[formatAmount(transfer.amount)]}
          strong
        />
      ))}
    </List>
  );
}
