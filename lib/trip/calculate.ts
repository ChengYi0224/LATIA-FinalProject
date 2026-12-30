import { addFractions, calculateBill, type Fraction } from "@/lib/bill/calculate";

export interface TripItemInput {
  id: string;
  price: number;
  payerMemberId: string;
  shares: ReadonlyArray<{ memberId: string; weight: number }>;
}

export interface TripMemberTotal {
  /** 先幫大家墊了多少。 */
  paid: number;
  /** 自己要負擔多少，整數元。 */
  share: number;
  /** paid - share。正的是別人要給他，負的是他要給別人。 */
  balance: number;
}

export interface TripTransfer {
  fromMemberId: string;
  toMemberId: string;
  amount: number;
}

export interface TripCalculationResult {
  total: number;
  memberTotals: Record<string, TripMemberTotal>;
  /** 每筆花費每個人的實際份額，到小數點後兩位。 */
  itemShares: Record<string, Record<string, number>>;
  transfers: TripTransfer[];
}

const ZERO = BigInt(0);
const ONE = BigInt(1);

/**
 * 把每個人的實際負擔變成整數元，加起來剛好等於總額：
 * 先全部捨去小數，差的幾元從被捨去最多的人開始各加 1 元，一樣多就照名單順序。
 */
function roundShares(
  memberIds: ReadonlyArray<string>,
  exact: ReadonlyMap<string, Fraction>,
  total: number,
): Map<string, number> {
  const rounded = new Map<string, number>();
  const remainders: Array<{ memberId: string; rest: bigint; den: bigint }> = [];
  let sum = 0;
  for (const memberId of memberIds) {
    const { num, den } = exact.get(memberId)!;
    const floor = Number(num / den);
    rounded.set(memberId, floor);
    remainders.push({ memberId, rest: num % den, den });
    sum += floor;
  }
  // sort 是穩定排序，一樣多的會維持名單順序
  remainders.sort((a, b) => {
    const diff = b.rest * a.den - a.rest * b.den;
    return diff > ZERO ? 1 : diff < ZERO ? -1 : 0;
  });
  for (const { memberId } of remainders.slice(0, total - sum)) {
    rounded.set(memberId, rounded.get(memberId)! + 1);
  }
  return rounded;
}

/** 欠最多的人先還給該收最多的人，轉帳次數最多是人數減 1。 */
function settle(
  memberIds: ReadonlyArray<string>,
  totals: Readonly<Record<string, TripMemberTotal>>,
): TripTransfer[] {
  const pick = (sign: 1 | -1) =>
    memberIds
      .map((memberId) => ({ memberId, left: totals[memberId].balance * sign }))
      .filter((entry) => entry.left > 0)
      .sort((a, b) => b.left - a.left);
  const creditors = pick(1);
  const debtors = pick(-1);

  const transfers: TripTransfer[] = [];
  let c = 0;
  for (const debtor of debtors) {
    while (debtor.left > 0) {
      const creditor = creditors[c];
      const amount = Math.min(debtor.left, creditor.left);
      transfers.push({
        fromMemberId: debtor.memberId,
        toMemberId: creditor.memberId,
        amount,
      });
      debtor.left -= amount;
      creditor.left -= amount;
      if (creditor.left === 0) {
        c += 1;
      }
    }
  }
  return transfers;
}

/** 算旅行房間每個人墊了多少、要負擔多少，以及最後誰給誰多少。 */
export function calculateTrip(
  memberIds: ReadonlyArray<string>,
  items: ReadonlyArray<TripItemInput>,
): TripCalculationResult {
  const bill = calculateBill({ memberIds, payerMemberId: null, items, serviceFeePct: 0 });

  const paid = new Map(memberIds.map((id) => [id, 0]));
  const exact = new Map<string, Fraction>(
    memberIds.map((id) => [id, { num: ZERO, den: ONE }]),
  );
  items.forEach((item, index) => {
    const prevPaid = paid.get(item.payerMemberId);
    if (prevPaid === undefined) {
      throw new Error(`Unknown payer in item ${item.id}`);
    }
    paid.set(item.payerMemberId, prevPaid + item.price);
    const den = BigInt(bill.items[index].totalWeight);
    for (const { memberId, weight } of item.shares) {
      exact.set(
        memberId,
        addFractions(exact.get(memberId)!, {
          num: BigInt(item.price) * BigInt(weight),
          den,
        }),
      );
    }
  });

  const shares = roundShares(memberIds, exact, bill.total);
  const memberTotals: Record<string, TripMemberTotal> = {};
  for (const id of memberIds) {
    memberTotals[id] = {
      paid: paid.get(id)!,
      share: shares.get(id)!,
      balance: paid.get(id)! - shares.get(id)!,
    };
  }

  return {
    total: bill.total,
    memberTotals,
    itemShares: Object.fromEntries(bill.items.map((item) => [item.itemId, item.shares])),
    transfers: settle(memberIds, memberTotals),
  };
}
