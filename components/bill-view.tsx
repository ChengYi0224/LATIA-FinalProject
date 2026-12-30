"use client";

import { useState } from "react";
import type {
  PublicBillDto,
  PublicBillItemDto,
  PublicBillMemberDto,
} from "@/components/client/api";
import { countUnclaimed } from "@/components/client/claims";
import { Copyable } from "@/components/copyable";
import { EmptyState } from "@/components/empty-state";
import { List, ListRow } from "@/components/list";
import { PaidRow } from "@/components/paid-row";

export function formatAmount(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 && abs >= 0.005 ? "-" : "";
  const fixed = abs.toFixed(2).replace(/\.?0+$/, "");
  const [intPart, decPart] = fixed.split(".");
  const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return decPart ? `${sign}${formattedInt}.${decPart}` : `${sign}${formattedInt}`;
}

/** 同一欄的金額。有小數時，整欄用一樣多的小數位，小數點才會對齊。 */
export function formatColumn(values: ReadonlyArray<number>): string[] {
  const texts = values.map(formatAmount);
  const digits = Math.max(...texts.map((text) => text.split(".")[1]?.length ?? 0), 0);
  return texts.map((text) => {
    const [int, dec = ""] = text.split(".");
    return digits > 0 ? `${int}.${dec.padEnd(digits, "0")}` : int;
  });
}

/** 還有多少沒有人認領，或大家認領的超過數量。全部都沒有人認領時不寫個數。 */
function getClaimLabel(item: PublicBillItemDto): string {
  const left = countUnclaimed(item);
  if (left === 0) {
    const claimed = Object.values(item.weights).reduce((sum, count) => sum + count, 0);
    return item.claimable && claimed > item.quantity ? `共認領 ${claimed} 個` : "";
  }
  return left === item.quantity ? "未認領" : `${left} 個未認領`;
}

interface BillItemsTableProps {
  bill: PublicBillDto;
  /** 傳入選中的成員時多一欄他的負擔。 */
  selectedMember?: PublicBillMemberDto | null;
  /** 房主頁可點開每個品項，看各成員的份額。 */
  expandableShares?: boolean;
  /** 還能認領時傳入。讓大家認領的品項整列可以點，點了回到「我的品項」。 */
  onClaim?: () => void;
}

/** 帳單品項明細與合計，供付錢的人與房主共用。 */
export function BillItemsTable({
  bill,
  selectedMember = null,
  expandableShares = false,
  onClaim,
}: BillItemsTableProps) {
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({});
  if (bill.items.length === 0) {
    return <EmptyState title="沒有品項" />;
  }

  const member = selectedMember;
  const memberShares = member ? bill.items.map((item) => item.shares[member.id] ?? 0) : [];
  const feeShare = member
    ? member.amount - memberShares.reduce((sum, share) => sum + share, 0)
    : 0;
  // 服務費和品項在同一欄，小數位要一樣
  const shareTexts = formatColumn(
    bill.serviceFeePct > 0 ? [...memberShares, feeShare] : memberShares,
  );

  return (
    <List label="帳單明細" head={member ? ["品項", "總價", "負擔"] : ["品項", "總價"]}>
      {bill.items.map((item, index) => {
        const canClaim = item.claimable && onClaim !== undefined;
        const mine = member && item.claimable ? (item.weights[member.id] ?? 0) : 0;
        const claimLabel = getClaimLabel(item) || (canClaim && mine === 0 ? "認領" : "");
        // 還能點進去改的才用強調色
        const active = canClaim ? "text-[var(--accent)]" : "";
        const mineLabel =
          mine === 0 ? "" : item.quantity === 1 && mine === 1 ? "已認領" : `認領 ${mine} 個`;
        const memberTexts = formatColumn(
          bill.members.map((entry) => item.shares[entry.id] ?? 0),
        );
        return (
          <ListRow
            key={item.id}
            name={item.name}
            tag={
              mineLabel || claimLabel ? (
                <>
                  {mineLabel ? <span className={`whitespace-nowrap ${active}`}>{mineLabel}</span> : null}
                  {claimLabel ? (
                    <span className={`whitespace-nowrap ${mineLabel ? "ml-2" : active}`}>{claimLabel}</span>
                  ) : null}
                </>
              ) : undefined
            }
            values={[formatAmount(item.price), shareTexts[index]]}
            strong={member !== null}
            onClick={canClaim ? onClaim : undefined}
            ariaLabel={canClaim ? `${item.name} 認領` : undefined}
            expand={
              expandableShares && !member
                ? {
                    open: Boolean(openIds[item.id]),
                    onToggle: () =>
                      setOpenIds((prev) => ({ ...prev, [item.id]: !prev[item.id] })),
                    children: (
                      <List values={1} dense>
                        {bill.members.map((entry, entryIndex) => (
                          <ListRow
                            key={entry.id}
                            name={entry.name}
                            tag={[
                              entry.isPayer ? "付款" : "",
                              item.claimable && item.weights[entry.id] > 0
                                ? `${item.weights[entry.id]} 個`
                                : "",
                            ]
                              .filter(Boolean)
                              .join("　")}
                            values={[memberTexts[entryIndex]]}
                          />
                        ))}
                      </List>
                    ),
                  }
                : undefined
            }
          />
        );
      })}
      {bill.serviceFeePct > 0 ? (
        <ListRow
          name={`服務費 ${bill.serviceFeePct}%`}
          tone="muted"
          values={[formatAmount(bill.serviceFee), shareTexts[bill.items.length]]}
        />
      ) : null}
      <ListRow
        name="合計"
        tone="total"
        values={[formatAmount(bill.total), member ? formatAmount(member.amount) : null]}
        strong={member !== null}
      />
    </List>
  );
}

interface BillMembersTableProps {
  bill: PublicBillDto;
  onTogglePaid: (member: PublicBillMemberDto, nextPaid: boolean) => void;
}

/** 房主頁的名單，勾誰付過錢。 */
export function BillMembersTable({ bill, onTogglePaid }: BillMembersTableProps) {
  const amounts = formatColumn(bill.members.map((member) => member.amount));
  return (
    <List label="名單負擔" head={["名單", "負擔"]} lead>
      {bill.members.map((member, index) =>
        member.isPayer ? (
          <ListRow key={member.id} name={member.name} tag="付款" values={[amounts[index]]} />
        ) : (
          <PaidRow
            key={member.id}
            name={member.name}
            paid={member.paidAt !== null}
            label="已收到"
            values={[amounts[index]]}
            onToggle={() => onTogglePaid(member, member.paidAt === null)}
          />
        ),
      )}
    </List>
  );
}

interface BillPaymentInfoProps {
  payment: { bankCode: string; account: string } | null;
  hideTitle?: boolean;
  className?: string;
}

/**
 * 付款資訊複製區塊：銀行代碼與帳號分開複製。
 */
export function BillPaymentInfo({
  payment,
  hideTitle = false,
  className = "",
}: BillPaymentInfoProps) {
  if (!payment) {
    return null;
  }

  return (
    <section className={className} aria-label="付款資訊">
      {hideTitle ? null : <h2 className="mb-2 text-[13px] text-[var(--faint)]">付款資訊</h2>}
      <div className="grid grid-cols-[100px_1fr] gap-2">
        <Copyable
          value={payment.bankCode}
          label={payment.bankCode}
          ariaLabel="複製銀行代碼"
          mono
        />
        <Copyable
          value={payment.account}
          label={payment.account}
          ariaLabel="複製帳號"
          mono
        />
      </div>
    </section>
  );
}
