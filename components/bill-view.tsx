"use client";

import type {
  PublicBillDto,
  PublicBillMemberDto,
} from "@/components/client/api";
import { Collapsible } from "@/components/collapsible";
import { Copyable } from "@/components/copyable";
import { EmptyState } from "@/components/empty-state";

export function formatAmount(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 && abs >= 0.005 ? "-" : "";
  const fixed = abs.toFixed(2).replace(/\.?0+$/, "");
  const [intPart, decPart] = fixed.split(".");
  const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return decPart ? `${sign}${formattedInt}.${decPart}` : `${sign}${formattedInt}`;
}

interface BillItemsTableProps {
  bill: PublicBillDto;
  /** 傳入選中的成員時顯示三欄（品項、總價、負擔）；未傳入則顯示兩欄（品項、總價）。 */
  selectedMember?: PublicBillMemberDto | null;
  /** 房主頁可點開每個品項查看各成員的實際份額（最多兩位小數）。 */
  expandableShares?: boolean;
  className?: string;
}

/**
 * 帳單品項明細與合計表格，供付錢的人與房主共用。
 */
export function BillItemsTable({
  bill,
  selectedMember = null,
  expandableShares = false,
  className = "",
}: BillItemsTableProps) {
  if (bill.items.length === 0) {
    return <EmptyState title="沒有品項" className={className} />;
  }

  const showShareColumn = selectedMember !== null;
  const gridCols = showShareColumn
    ? "grid-cols-[1fr_72px_72px]"
    : "grid-cols-[1fr_76px]";
  const myItemsSum = selectedMember
    ? bill.items.reduce(
        (sum, item) => sum + (item.shares[selectedMember.id] ?? 0),
        0,
      )
    : 0;
  const myFeeDiff = selectedMember ? selectedMember.amount - myItemsSum : 0;

  return (
    <section className={className} aria-label="帳單明細">
      <div
        className={`grid ${gridCols} items-center gap-2 border-b border-[var(--line)] pb-2 text-[12px] text-[var(--faint)]`}
      >
        <span>品項</span>
        <span className="text-right">總價</span>
        {showShareColumn ? <span className="text-right">負擔</span> : null}
      </div>

      <div className="divide-y divide-[var(--line)]">
        {bill.items.map((item) =>
          expandableShares && !showShareColumn ? (
            <Collapsible
              key={item.id}
              label={item.name}
              summary={formatAmount(item.price)}
              variant="chevron"
              className="py-1"
            >
              <div className="divide-y divide-[var(--line)]/60 pb-2">
                {bill.members.map((member) => {
                  const share = item.shares[member.id] ?? 0;
                  return (
                    <div
                      key={member.id}
                      className="flex min-h-[38px] items-center justify-between gap-2 py-1 text-[13px]"
                    >
                      <span className="min-w-0 truncate text-[var(--muted)]">
                        {member.name}
                        {member.isPayer ? (
                          <span className="ml-1.5 text-[12px] text-[var(--faint)]">
                            付款
                          </span>
                        ) : null}
                      </span>
                      <span className="shrink-0 tabular-nums text-[var(--text)]">
                        {formatAmount(share)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </Collapsible>
          ) : (
            <div
              key={item.id}
              className={`grid ${gridCols} min-h-[50px] items-center gap-2 py-2 text-[15px]`}
            >
              <span className="min-w-0 text-[var(--text)] wrap-anywhere">
                {item.name}
              </span>
              <span className="text-right tabular-nums text-[var(--muted)]">
                {formatAmount(item.price)}
              </span>
              {showShareColumn && selectedMember ? (
                <span className="text-right tabular-nums text-[var(--text)]">
                  {formatAmount(item.shares[selectedMember.id] ?? 0)}
                </span>
              ) : null}
            </div>
          ),
        )}

        {bill.serviceFeePct > 0 ? (
          <div
            className={`grid ${gridCols} min-h-[46px] items-center gap-2 py-2 text-[14px] text-[var(--muted)]`}
          >
            <span>服務費 {bill.serviceFeePct}%</span>
            <span className="text-right">{formatAmount(bill.serviceFee)}</span>
            {showShareColumn ? (
              <span className="text-right">{formatAmount(myFeeDiff)}</span>
            ) : null}
          </div>
        ) : null}

        <div
          className={`grid ${gridCols} min-h-[52px] items-center gap-2 py-2 text-[16px] font-bold`}
        >
          <span className="text-[var(--text)]">合計</span>
          <span className="text-right text-[var(--muted)]">
            {formatAmount(bill.total)}
          </span>
          {showShareColumn && selectedMember ? (
            <span className="text-right text-[var(--text)]">
              {formatAmount(selectedMember.amount)}
            </span>
          ) : null}
        </div>
      </div>
    </section>
  );
}

interface BillPaymentInfoProps {
  payment: { bankCode: string; account: string } | null;
  className?: string;
}

/**
 * 付款資訊複製區塊：銀行代碼與帳號分開複製。
 */
export function BillPaymentInfo({
  payment,
  className = "",
}: BillPaymentInfoProps) {
  if (!payment) {
    return null;
  }

  return (
    <section className={className} aria-label="付款資訊">
      <h2 className="mb-2 text-[13px] text-[var(--faint)]">付款資訊</h2>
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
