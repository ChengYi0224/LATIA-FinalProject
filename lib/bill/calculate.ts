export interface BillItemInput {
  id: string;
  price: number;
  shares: ReadonlyArray<{ memberId: string; weight: number }>;
}

export interface CalculateBillInput {
  memberIds: ReadonlyArray<string>;
  payerMemberId: string | null;
  items: ReadonlyArray<BillItemInput>;
  serviceFeePct: number;
}

export interface BillItemCalculation {
  itemId: string;
  price: number;
  totalWeight: number;
  shares: Record<string, number>;
}

export interface BillCalculationResult {
  subtotal: number;
  serviceFee: number;
  total: number;
  memberTotals: Record<string, number>;
  items: BillItemCalculation[];
}

interface Fraction {
  num: bigint;
  den: bigint;
}

const ZERO = BigInt(0);
const ONE = BigInt(1);
const TWO = BigInt(2);
const FEE_SCALE = BigInt(10000);

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function gcd(a: bigint, b: bigint): bigint {
  let x = a < ZERO ? -a : a;
  let y = b < ZERO ? -b : b;
  while (y !== ZERO) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === ZERO ? ONE : x;
}

function addFractions(a: Fraction, b: Fraction): Fraction {
  const num = a.num * b.den + b.num * a.den;
  const den = a.den * b.den;
  const divisor = gcd(num, den);
  return { num: num / divisor, den: den / divisor };
}

/** 以 BigInt 精確執行四捨五入到整數元（非負值採 .5 進位）。 */
function roundHalfUp(num: bigint, den: bigint): number {
  if (den <= ZERO) {
    throw new Error("Denominator must be positive");
  }
  if (num >= ZERO) {
    return normalizeZero(Number((num * TWO + den) / (TWO * den)));
  }
  return normalizeZero(-Number(((-num) * TWO + den) / (TWO * den)));
}

/**
 * 計算每個人在每個品項與總帳單（含服務費與付款人差額）的應付整數金額。
 * 付款人吸收四捨五入差額，極端小額多人分帳時可能為負數。
 */
export function calculateBill(input: CalculateBillInput): BillCalculationResult {
  const { memberIds, payerMemberId, items, serviceFeePct } = input;

  if (
    !Number.isFinite(serviceFeePct) ||
    serviceFeePct < 0 ||
    serviceFeePct > 100 ||
    Math.abs(serviceFeePct * 100 - Math.round(serviceFeePct * 100)) >= 1e-9
  ) {
    throw new Error("serviceFeePct must be between 0 and 100 with at most 2 decimals");
  }

  const memberSet = new Set<string>();
  for (const id of memberIds) {
    if (memberSet.has(id)) {
      throw new Error(`Duplicate memberId: ${id}`);
    }
    memberSet.add(id);
  }

  const memberSubtotals = new Map<string, Fraction>();
  for (const id of memberIds) {
    memberSubtotals.set(id, { num: ZERO, den: ONE });
  }

  let subtotalBig = ZERO;
  const calculatedItems: BillItemCalculation[] = [];

  for (const item of items) {
    if (!Number.isSafeInteger(item.price) || item.price < 0) {
      throw new Error(`Invalid item price for ${item.id}`);
    }

    const weightByMember = new Map<string, number>();
    let totalWeight = 0;

    for (const share of item.shares) {
      if (!memberSet.has(share.memberId)) {
        throw new Error(`Unknown memberId in item ${item.id}: ${share.memberId}`);
      }
      if (!Number.isSafeInteger(share.weight) || share.weight < 0) {
        throw new Error(`Invalid share weight in item ${item.id}`);
      }
      if (weightByMember.has(share.memberId)) {
        throw new Error(
          `Duplicate memberId in item ${item.id}: ${share.memberId}`,
        );
      }
      weightByMember.set(share.memberId, share.weight);
      totalWeight += share.weight;
    }

    if (totalWeight <= 0) {
      throw new Error(`Item ${item.id} must have at least one positive share`);
    }

    const itemPriceBig = BigInt(item.price);
    subtotalBig += itemPriceBig;
    const totalWeightBig = BigInt(totalWeight);
    const itemShares: Record<string, number> = {};

    for (const memberId of memberIds) {
      const weight = weightByMember.get(memberId) ?? 0;
      if (weight === 0) {
        itemShares[memberId] = 0;
        continue;
      }
      const shareNum = itemPriceBig * BigInt(weight);
      itemShares[memberId] = roundHalfUp(shareNum, totalWeightBig);

      const prev = memberSubtotals.get(memberId)!;
      memberSubtotals.set(
        memberId,
        addFractions(prev, { num: shareNum, den: totalWeightBig }),
      );
    }

    calculatedItems.push({
      itemId: item.id,
      price: item.price,
      totalWeight,
      shares: itemShares,
    });
  }

  const subtotal = Number(subtotalBig);
  if (!Number.isSafeInteger(subtotal)) {
    throw new Error("Bill subtotal exceeds safe integer range");
  }

  const feeBps = BigInt(Math.round(serviceFeePct * 100));
  const feeMultiplierNum = FEE_SCALE + feeBps;
  const total = roundHalfUp(subtotalBig * feeMultiplierNum, FEE_SCALE);
  if (!Number.isSafeInteger(total)) {
    throw new Error("Bill total exceeds safe integer range");
  }
  const serviceFee = total - subtotal;

  const hasPayerInRoom = payerMemberId !== null && memberSet.has(payerMemberId);
  const memberTotals: Record<string, number> = {};
  let nonPayerSum = 0;

  for (const memberId of memberIds) {
    if (hasPayerInRoom && memberId === payerMemberId) {
      continue;
    }
    const raw = memberSubtotals.get(memberId)!;
    const rounded = roundHalfUp(raw.num * feeMultiplierNum, raw.den * FEE_SCALE);
    memberTotals[memberId] = rounded;
    nonPayerSum += rounded;
  }

  if (hasPayerInRoom && payerMemberId !== null) {
    memberTotals[payerMemberId] = normalizeZero(total - nonPayerSum);
  }

  return {
    subtotal,
    serviceFee,
    total,
    memberTotals,
    items: calculatedItems,
  };
}
