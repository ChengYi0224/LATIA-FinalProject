import { describe, expect, it } from "vitest";
import { formatColumn } from "@/components/bill-view";

describe("同一欄金額的小數位", () => {
  it("都是整數時不加小數", () => {
    expect(formatColumn([1360, 440, 0])).toEqual(["1,360", "440", "0"]);
  });

  it("有小數時，整欄用一樣多的小數位", () => {
    expect(formatColumn([1360, 787.5, 354.29])).toEqual(["1,360.00", "787.50", "354.29"]);
    expect(formatColumn([299.5, 299.5])).toEqual(["299.5", "299.5"]);
  });

  it("負數和空的欄位", () => {
    expect(formatColumn([-0.5, 1000])).toEqual(["-0.5", "1,000.0"]);
    expect(formatColumn([])).toEqual([]);
  });
});
