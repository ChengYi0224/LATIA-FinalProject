import { addFractions, calculateBill, type Fraction } from "@/lib/bill/calculate";
import type { TripSettlementMethod } from "@/lib/db/types";

export interface TripItemInput {
  id: string;
  price: number;
  payerMemberId: string;
  shares: ReadonlyArray<{ memberId: string; weight: number }>;
}

export interface TripPaymentInput {
  id: string;
  fromMemberId: string;
  toMemberId: string;
  amount: number;
}

export interface CalculateTripOptions {
  /** 結算方式，預設互相抵銷（net）。 */
  method?: TripSettlementMethod;
  /** 已經付過的錢，會從結算扣掉。 */
  payments?: ReadonlyArray<TripPaymentInput>;
}

export interface TripMemberTotal {
  /** 先幫大家墊的花費總額。 */
  paid: number;
  /** 自己要負擔的花費，整數元。 */
  share: number;
  /** 已經付給別人的付款紀錄總額。 */
  sent: number;
  /** 已經收到別人付的付款紀錄總額。 */
  received: number;
  /** paid - share + sent - received。正的是別人要給他，負的是他要給別人。 */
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

function compareFractions(a: Fraction, b: Fraction): number {
  const diff = a.num * b.den - b.num * a.den;
  return diff > ZERO ? 1 : diff < ZERO ? -1 : 0;
}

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
  remainders.sort((a, b) =>
    compareFractions({ num: b.rest, den: b.den }, { num: a.rest, den: a.den }),
  );
  for (const { memberId } of remainders.slice(0, total - sum)) {
    rounded.set(memberId, rounded.get(memberId)! + 1);
  }
  return rounded;
}

/**
 * 把每一筆花費切成整數元，才知道誰欠付款人多少。
 * 每筆先捨去小數，差的幾元給到這一筆為止被少算最多的人，才不會每次都是同一個人多付。
 */
function splitItems(
  memberIds: ReadonlyArray<string>,
  items: ReadonlyArray<TripItemInput>,
): Array<Map<string, number>> {
  /** 到目前為止，每個人該負擔的減掉已經算給他的。 */
  const behind = new Map<string, Fraction>(memberIds.map((id) => [id, { num: ZERO, den: ONE }]));

  return items.map((item) => {
    const den = BigInt(item.shares.reduce((sum, { weight }) => sum + weight, 0));
    const split = new Map<string, number>();
    let left = item.price;
    for (const { memberId, weight } of item.shares) {
      if (weight === 0) {
        continue;
      }
      const num = BigInt(item.price) * BigInt(weight);
      const whole = num / den;
      split.set(memberId, Number(whole));
      left -= Number(whole);
      behind.set(memberId, addFractions(behind.get(memberId)!, { num: num % den, den }));
    }

    const order = memberIds
      .filter((memberId) => split.has(memberId))
      .sort((a, b) => compareFractions(behind.get(b)!, behind.get(a)!));
    for (const memberId of order.slice(0, left)) {
      split.set(memberId, split.get(memberId)! + 1);
      behind.set(memberId, addFractions(behind.get(memberId)!, { num: -ONE, den: ONE }));
    }
    return split;
  });
}

/** 還給付款的人：只看兩個人之間的，不透過第三個人抵銷。 */
function settleDirect(
  memberIds: ReadonlyArray<string>,
  items: ReadonlyArray<TripItemInput>,
  splits: ReadonlyArray<ReadonlyMap<string, number>>,
  payments: ReadonlyArray<TripPaymentInput>,
): TripTransfer[] {
  const owed = new Map<string, number>();
  const key = (fromId: string, toId: string) => `${fromId}>${toId}`;
  const add = (fromId: string, toId: string, amount: number) =>
    owed.set(key(fromId, toId), (owed.get(key(fromId, toId)) ?? 0) + amount);

  items.forEach((item, index) => {
    for (const [memberId, amount] of splits[index]) {
      add(memberId, item.payerMemberId, amount);
    }
  });
  for (const { fromMemberId, toMemberId, amount } of payments) {
    add(toMemberId, fromMemberId, amount);
  }

  const transfers: TripTransfer[] = [];
  memberIds.forEach((a, index) => {
    for (const b of memberIds.slice(index + 1)) {
      const amount = (owed.get(key(a, b)) ?? 0) - (owed.get(key(b, a)) ?? 0);
      if (amount > 0) {
        transfers.push({ fromMemberId: a, toMemberId: b, amount });
      } else if (amount < 0) {
        transfers.push({ fromMemberId: b, toMemberId: a, amount: -amount });
      }
    }
  });
  return transfers.sort((a, b) => b.amount - a.amount);
}

/** 互相抵銷：欠最多的人先還給該收最多的人，轉帳次數最多是人數減 1。 */
function settleNet(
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

/**
 * 換結算方式之後，這筆是不是退回（只看花費時不用付這筆錢，是因為之前的付款才要還）：
 * - 換成「還給付款的人」：不算付款紀錄、同一種方式算出來沒有這一對。
 * - 換回「互相抵銷」：付的人只看花費時沒有欠錢，而且不算付款紀錄的「還給付款的人」也沒有這一對。
 */
export function isTripRefund(
  itemsOnly: {
    direct: ReadonlyArray<TripTransfer>;
    netTotals: Readonly<Record<string, TripMemberTotal>>;
  },
  method: TripSettlementMethod,
  { fromMemberId, toMemberId }: TripTransfer,
): boolean {
  const owedWithoutPayments = itemsOnly.direct.some(
    (transfer) => transfer.fromMemberId === fromMemberId && transfer.toMemberId === toMemberId,
  );
  if (owedWithoutPayments) {
    return false;
  }
  return method === "direct" || itemsOnly.netTotals[fromMemberId].balance >= 0;
}

/** 算旅行房間每個人墊了多少、要負擔多少、已付已收多少，以及最後還差誰給誰多少。 */
export function calculateTrip(
  memberIds: ReadonlyArray<string>,
  items: ReadonlyArray<TripItemInput>,
  { method = "net", payments = [] }: CalculateTripOptions = {},
): TripCalculationResult {
  const bill = calculateBill({ memberIds, payerMemberId: null, items, serviceFeePct: 0 });

  const paid = new Map(memberIds.map((id) => [id, 0]));
  const sent = new Map(memberIds.map((id) => [id, 0]));
  const received = new Map(memberIds.map((id) => [id, 0]));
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

  for (const payment of payments) {
    const prevSent = sent.get(payment.fromMemberId);
    const prevReceived = received.get(payment.toMemberId);
    if (prevSent === undefined || prevReceived === undefined) {
      throw new Error(`Unknown member in payment ${payment.id}`);
    }
    if (payment.fromMemberId === payment.toMemberId) {
      throw new Error(`Payment ${payment.id} must be between different members`);
    }
    if (!Number.isSafeInteger(payment.amount) || payment.amount <= 0) {
      throw new Error(`Invalid payment amount in payment ${payment.id}`);
    }
    sent.set(payment.fromMemberId, prevSent + payment.amount);
    received.set(payment.toMemberId, prevReceived + payment.amount);
  }

  const splits = method === "direct" ? splitItems(memberIds, items) : null;
  const shares = splits
    ? new Map(
        memberIds.map((id) => [id, splits.reduce((sum, split) => sum + (split.get(id) ?? 0), 0)]),
      )
    : roundShares(memberIds, exact, bill.total);
  const memberTotals: Record<string, TripMemberTotal> = {};
  for (const id of memberIds) {
    const memberPaid = paid.get(id)!;
    const memberShare = shares.get(id)!;
    const memberSent = sent.get(id)!;
    const memberReceived = received.get(id)!;
    memberTotals[id] = {
      paid: memberPaid,
      share: memberShare,
      sent: memberSent,
      received: memberReceived,
      balance: memberPaid - memberShare + memberSent - memberReceived,
    };
  }

  return {
    total: bill.total,
    memberTotals,
    itemShares: Object.fromEntries(bill.items.map((item) => [item.itemId, item.shares])),
    transfers: splits
      ? settleDirect(memberIds, items, splits, payments)
      : settleNet(memberIds, memberTotals),
  };
}
