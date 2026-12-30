import { describe, expect, it } from "vitest";
import { parseDecimal } from "@/components/trip-item-modal";
import {
  convertToTwd,
  EXCHANGE_RATE_DECIMALS,
  EXCHANGE_RATE_MAX,
  hasAtMostDecimals,
  ORIGINAL_AMOUNT_DECIMALS,
  ORIGINAL_AMOUNT_MAX,
} from "@/lib/trip/currency";

describe("旅行外幣換算", () => {
  it.each([
    [1500, 0.215, 323], // 322.5 進位
    [1200, 0.212, 254], // 254.4 捨去
    [100, 0.29, 29],
    [12.5, 32.15, 402],
    [100_000, 0.001285, 129], // 128.5 進位
    [1_000_000, 0.000001, 1],
    [100_000_000, 0.0005, 50_000],
    [0, 0.215, 0],
  ])("%d × %d 四捨五入成 %d 元", (amount, rate, expected) => {
    expect(convertToTwd(amount, rate)).toBe(expected);
  });

  it("檢查小數位數", () => {
    for (const [value, decimals] of [[12.55, 2], [99_999_999.99, 2], [0.000012, 6], [100, 0]]) {
      expect(hasAtMostDecimals(value, decimals)).toBe(true);
    }
    for (const [value, decimals] of [[12.555, 2], [0.0000125, 6], [1e-7, 6], [NaN, 2]]) {
      expect(hasAtMostDecimals(value, decimals)).toBe(false);
    }
  });

  it("匯率打 .215、價格打 .5 都能解析", () => {
    expect(parseDecimal(".215", EXCHANGE_RATE_MAX, EXCHANGE_RATE_DECIMALS)).toBe(0.215);
    expect(parseDecimal(".5", ORIGINAL_AMOUNT_MAX, ORIGINAL_AMOUNT_DECIMALS)).toBe(0.5);
    expect(parseDecimal(".", EXCHANGE_RATE_MAX, EXCHANGE_RATE_DECIMALS)).toBeNull();
    expect(parseDecimal(".1234567", EXCHANGE_RATE_MAX, EXCHANGE_RATE_DECIMALS)).toBeNull();
    expect(parseDecimal("-.215", EXCHANGE_RATE_MAX, EXCHANGE_RATE_DECIMALS)).toBeNull();
  });
});
