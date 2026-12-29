import { describe, expect, it } from "vitest";
import type { PublicBillDto } from "@/components/client/api";
import {
  canClaimItems,
  countUnclaimed,
  findSettledClaimers,
  getClaimAmount,
  getClaimRange,
} from "@/components/client/claims";

function makeBill(options: { paid?: string[]; beer?: string[] } = {}): PublicBillDto {
  const ids = ["a", "b", "c"];
  const item = (id: string, price: number, claimable: boolean, takers: string[]) => ({
    id,
    name: id,
    price,
    splitMode: "equal" as const,
    shares: {},
    weights: Object.fromEntries(ids.map((m) => [m, takers.includes(m) ? 1 : 0])),
    claimable,
    quantity: 1,
  });
  return {
    members: ids.map((id) => ({
      id,
      name: id,
      isPayer: id === "a",
      roundUp: false,
      canRoundUp: false,
      paidAt: options.paid?.includes(id) ? "2026-12-29T00:00:00Z" : null,
      amount: 0,
    })),
    items: [
      item("鍋底", 300, false, ids),
      item("啤酒", 100, true, options.beer ?? []),
      item("可樂", 40, true, []),
    ],
    payerMemberId: "a",
    serviceFeePct: 0,
    payment: null,
    subtotal: 440,
    serviceFee: 0,
    total: 440,
  };
}

describe("認領品項的畫面規則", () => {
  it("房間關閉、已收到款項、沒有要認領的品項時不能認領", () => {
    const bill = makeBill({ paid: ["b"] });
    const [payer, paid, other] = bill.members;
    expect(canClaimItems(bill, other, true)).toBe(true);
    expect(canClaimItems(bill, payer, true)).toBe(true);
    expect(canClaimItems(bill, other, false)).toBe(false);
    expect(canClaimItems(bill, paid, true)).toBe(false);
    expect(canClaimItems({ ...bill, items: bill.items.slice(0, 1) }, other, true)).toBe(false);
  });

  it("找出認領了品項、而且已收到款項的人", () => {
    const bill = makeBill({ paid: ["b"], beer: ["b"] });
    expect(findSettledClaimers(bill, bill.items[1]).map((m) => m.id)).toEqual(["b"]);
    expect(findSettledClaimers(bill, bill.items[2])).toEqual([]);
  });

  it("各自幾個：剩幾個、要付多少", () => {
    const bill = makeBill();
    const beer = { ...bill.items[1], price: 240, quantity: 6, weights: { a: 0, b: 2, c: 0 } };
    expect(countUnclaimed(beer)).toBe(4);
    expect(getClaimAmount(beer, "c", 1)).toBe(40);
    expect(getClaimAmount(beer, "c", 6)).toBe(180);
    expect(getClaimAmount({ ...beer, quantity: 1 }, "c", 1)).toBe(80);
    expect(countUnclaimed({ ...beer, claimable: false })).toBe(0);
  });

  it("有人付款後，別人只能選還沒有人認領的", () => {
    const bill = makeBill({ paid: ["b"] });
    const range = (quantity: number, weights: Record<string, number>, who = "c") =>
      getClaimRange(bill, { ...bill.items[1], quantity, weights }, who);
    expect(range(6, { a: 0, b: 2, c: 1 })).toEqual({ min: 0, max: 4 });
    expect(range(6, { a: 0, b: 6, c: 0 })).toEqual({ min: 0, max: 0 });
    expect(range(1, { a: 0, b: 1, c: 1 })).toEqual({ min: 1, max: 1 });
    expect(range(1, { a: 0, b: 0, c: 1 })).toEqual({ min: 0, max: 99 });
  });

  it("付款人認領的品項不會鎖住", () => {
    const bill = makeBill({ paid: ["a"], beer: ["a"] });
    expect(findSettledClaimers(bill, bill.items[1])).toEqual([]);
  });
});
