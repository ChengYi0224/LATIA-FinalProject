import { roundHalfUp } from "@/lib/bill/calculate";

/** 旅行花費可以選的外幣，順序就是畫面上的順序。 */
export const FOREIGN_CURRENCIES = ["JPY", "USD", "EUR", "KRW", "CNY", "HKD", "THB"] as const;
export const TRIP_CURRENCIES = ["TWD", ...FOREIGN_CURRENCIES] as const;
export type ForeignCurrency = (typeof FOREIGN_CURRENCIES)[number];
export type TripCurrency = (typeof TRIP_CURRENCIES)[number];

export const ORIGINAL_AMOUNT_MAX = 100_000_000;
export const ORIGINAL_AMOUNT_DECIMALS = 2;
export const EXCHANGE_RATE_MAX = 1000;
export const EXCHANGE_RATE_DECIMALS = 6;

export function hasAtMostDecimals(value: number, decimals: number): boolean {
  return Number(value.toFixed(decimals)) === value;
}

/** 換算成台幣整數元，四捨五入。先放大成整數再算，不受小數誤差影響。 */
export function convertToTwd(originalAmount: number, exchangeRate: number): number {
  const amount = BigInt(Math.round(originalAmount * 10 ** ORIGINAL_AMOUNT_DECIMALS));
  const rate = BigInt(Math.round(exchangeRate * 10 ** EXCHANGE_RATE_DECIMALS));
  return roundHalfUp(
    amount * rate,
    BigInt(10 ** (ORIGINAL_AMOUNT_DECIMALS + EXCHANGE_RATE_DECIMALS)),
  );
}
