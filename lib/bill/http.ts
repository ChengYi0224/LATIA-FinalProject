import { calculateBill } from "@/lib/bill/calculate";
import type { BillDataRecord } from "@/lib/db/bill";
import type { SplitMode } from "@/lib/db/types";

export interface PublicBillMemberDto {
  id: string;
  name: string;
  isPayer: boolean;
  roundUp: boolean;
  canRoundUp: boolean;
  paidAt: string | null;
  amount: number;
}

export interface PublicBillItemDto {
  id: string;
  name: string;
  price: number;
  splitMode: SplitMode;
  shares: Record<string, number>;
  weights: Record<string, number>;
  claimable: boolean;
  quantity: number;
}

export interface PublicBillDto {
  members: PublicBillMemberDto[];
  items: PublicBillItemDto[];
  payerMemberId: string | null;
  serviceFeePct: number;
  payment: { bankCode: string; account: string } | null;
  subtotal: number;
  serviceFee: number;
  total: number;
}

/** 將資料層帳單資料轉換為含個人負擔與合計的公開 DTO。 */
export function buildPublicBillDto(bill: BillDataRecord): PublicBillDto {
  const sharesByItem = new Map<string, Array<{ memberId: string; weight: number }>>();
  for (const share of bill.shares) {
    const list = sharesByItem.get(share.itemId);
    if (list) {
      list.push({ memberId: share.memberId, weight: share.weight });
    } else {
      sharesByItem.set(share.itemId, [
        { memberId: share.memberId, weight: share.weight },
      ]);
    }
  }

  const memberIds = bill.members.map((member) => member.id);
  const roundUpMemberIds = bill.members
    .filter((member) => member.roundUp)
    .map((member) => member.id);
  const calc = calculateBill({
    memberIds,
    payerMemberId: bill.payerMemberId,
    serviceFeePct: bill.serviceFeePct,
    roundUpMemberIds,
    items: bill.items.map((item) => ({
      id: item.id,
      price: item.price,
      shares: sharesByItem.get(item.id) ?? [],
      claimable: item.claimable,
      quantity: item.quantity,
    })),
  });

  const calcByItem = new Map(calc.items.map((item) => [item.itemId, item]));
  const roundUpEligibleSet = new Set(calc.roundUpEligibleMemberIds);

  const members: PublicBillMemberDto[] = bill.members.map((member) => ({
    id: member.id,
    name: member.name,
    isPayer: bill.payerMemberId !== null && member.id === bill.payerMemberId,
    roundUp: member.roundUp,
    canRoundUp: roundUpEligibleSet.has(member.id),
    paidAt: member.paidAt,
    amount: calc.memberTotals[member.id] ?? 0,
  }));

  const items: PublicBillItemDto[] = bill.items.map((item) => {
    const itemShares = sharesByItem.get(item.id) ?? [];
    const weightMap = new Map(itemShares.map((s) => [s.memberId, s.weight]));
    const weights: Record<string, number> = {};
    for (const memberId of memberIds) {
      weights[memberId] = weightMap.get(memberId) ?? 0;
    }

    return {
      id: item.id,
      name: item.name,
      price: item.price,
      splitMode: item.splitMode,
      shares: calcByItem.get(item.id)?.shares ?? {},
      weights,
      claimable: item.claimable,
      quantity: item.quantity,
    };
  });

  const payment =
    bill.paymentBankCode !== null && bill.paymentAccount !== null
      ? { bankCode: bill.paymentBankCode, account: bill.paymentAccount }
      : null;

  return {
    members,
    items,
    payerMemberId: bill.payerMemberId,
    serviceFeePct: bill.serviceFeePct,
    payment,
    subtotal: calc.subtotal,
    serviceFee: calc.serviceFee,
    total: calc.total,
  };
}
