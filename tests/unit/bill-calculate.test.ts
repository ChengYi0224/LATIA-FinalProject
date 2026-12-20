import { describe, expect, it } from "vitest";
import { calculateBill } from "@/lib/bill/calculate";

describe("分帳計算", () => {
  it("平分 300 元三人各 100 元", () => {
    const result = calculateBill({
      memberIds: ["a", "b", "c"],
      payerMemberId: "a",
      serviceFeePct: 0,
      items: [
        {
          id: "item-1",
          price: 300,
          shares: [
            { memberId: "a", weight: 1 },
            { memberId: "b", weight: 1 },
            { memberId: "c", weight: 1 },
          ],
        },
      ],
    });

    expect(result.subtotal).toBe(300);
    expect(result.serviceFee).toBe(0);
    expect(result.total).toBe(300);
    expect(result.memberTotals).toEqual({ a: 100, b: 100, c: 100 });
    expect(result.items[0].shares).toEqual({ a: 100, b: 100, c: 100 });
  });

  it("按比例 180 元 4:1:1 得到 120、30、30", () => {
    const result = calculateBill({
      memberIds: ["a", "b", "c"],
      payerMemberId: "a",
      serviceFeePct: 0,
      items: [
        {
          id: "drinks",
          price: 180,
          shares: [
            { memberId: "a", weight: 4 },
            { memberId: "b", weight: 1 },
            { memberId: "c", weight: 1 },
          ],
        },
      ],
    });

    expect(result.total).toBe(180);
    expect(result.memberTotals).toEqual({ a: 120, b: 30, c: 30 });
    expect(result.items[0].shares).toEqual({ a: 120, b: 30, c: 30 });
  });

  it("四捨五入後由付款人吸收差額，總和等於帳單總額", () => {
    const result = calculateBill({
      memberIds: ["a", "b", "c"],
      payerMemberId: "a",
      serviceFeePct: 0,
      items: [
        {
          id: "hotpot",
          price: 100,
          shares: [
            { memberId: "a", weight: 1 },
            { memberId: "b", weight: 1 },
            { memberId: "c", weight: 1 },
          ],
        },
      ],
    });

    expect(result.memberTotals).toEqual({ a: 34, b: 33, c: 33 });
    expect(
      result.memberTotals.a + result.memberTotals.b + result.memberTotals.c,
    ).toBe(result.total);
  });

  it("加上服務費後按比例計算且付款人吸收四捨五入差額", () => {
    const result = calculateBill({
      memberIds: ["a", "b", "c"],
      payerMemberId: "b",
      serviceFeePct: 10,
      items: [
        {
          id: "meal",
          price: 100,
          shares: [
            { memberId: "a", weight: 1 },
            { memberId: "b", weight: 1 },
            { memberId: "c", weight: 1 },
          ],
        },
      ],
    });

    expect(result.subtotal).toBe(100);
    expect(result.serviceFee).toBe(10);
    expect(result.total).toBe(110);
    // 非付款人各 round(110 / 3) = 37，付款人 b 吸收差額 = 110 - 74 = 36
    expect(result.memberTotals).toEqual({ a: 37, b: 36, c: 37 });
    expect(
      result.memberTotals.a + result.memberTotals.b + result.memberTotals.c,
    ).toBe(110);
  });

  it("多品項先加總個人小計再乘服務費並四捨五入，避免浮點誤差", () => {
    const result = calculateBill({
      memberIds: ["a", "b"],
      payerMemberId: "a",
      serviceFeePct: 15,
      items: [
        {
          id: "i1",
          price: 10,
          shares: [
            { memberId: "a", weight: 1 },
            { memberId: "b", weight: 1 },
          ],
        },
        {
          id: "i2",
          price: 10,
          shares: [
            { memberId: "a", weight: 1 },
            { memberId: "b", weight: 1 },
          ],
        },
      ],
    });

    // b 小計 = 10，含 15% = 11.5 -> roundHalfUp = 12
    // 總額 = 20 * 1.15 = 23，付款人 a = 23 - 12 = 11
    expect(result.total).toBe(23);
    expect(result.memberTotals).toEqual({ a: 11, b: 12 });
  });

  it("處理零價格、零份數與未出現在品項份數中的成員", () => {
    const result = calculateBill({
      memberIds: ["a", "b", "c"],
      payerMemberId: "a",
      serviceFeePct: 0,
      items: [
        {
          id: "free",
          price: 0,
          shares: [{ memberId: "b", weight: 1 }],
        },
        {
          id: "snack",
          price: 200,
          shares: [
            { memberId: "a", weight: 0 },
            { memberId: "b", weight: 1 },
          ],
        },
      ],
    });

    expect(result.total).toBe(200);
    expect(result.memberTotals).toEqual({ a: 0, b: 200, c: 0 });
    expect(result.items[0].shares).toEqual({ a: 0, b: 0, c: 0 });
    expect(result.items[1].shares).toEqual({ a: 0, b: 200, c: 0 });
  });

  it("無品項時所有金額為 0", () => {
    const result = calculateBill({
      memberIds: ["a", "b"],
      payerMemberId: "a",
      serviceFeePct: 10,
      items: [],
    });

    expect(result).toEqual({
      subtotal: 0,
      serviceFee: 0,
      total: 0,
      memberTotals: { a: 0, b: 0 },
      items: [],
    });
  });

  it("無付款人時每個人直接四捨五入", () => {
    const result = calculateBill({
      memberIds: ["a", "b", "c"],
      payerMemberId: null,
      serviceFeePct: 0,
      items: [
        {
          id: "item-1",
          price: 100,
          shares: [
            { memberId: "a", weight: 1 },
            { memberId: "b", weight: 1 },
            { memberId: "c", weight: 1 },
          ],
        },
      ],
    });

    expect(result.memberTotals).toEqual({ a: 33, b: 33, c: 33 });
  });

  it("品項所有份數都是 0 或資料不合法時拋出錯誤", () => {
    expect(() =>
      calculateBill({
        memberIds: ["a", "b"],
        payerMemberId: "a",
        serviceFeePct: 0,
        items: [
          {
            id: "zero",
            price: 100,
            shares: [
              { memberId: "a", weight: 0 },
              { memberId: "b", weight: 0 },
            ],
          },
        ],
      }),
    ).toThrow(/positive share/);

    expect(() =>
      calculateBill({
        memberIds: ["a", "b"],
        payerMemberId: "a",
        serviceFeePct: 101,
        items: [],
      }),
    ).toThrow(/serviceFeePct/);

    expect(() =>
      calculateBill({
        memberIds: ["a", "b"],
        payerMemberId: "a",
        serviceFeePct: 0,
        items: [{ id: "bad", price: 12.5, shares: [{ memberId: "a", weight: 1 }] }],
      }),
    ).toThrow(/price/);

    expect(() =>
      calculateBill({
        memberIds: ["a", "b"],
        payerMemberId: "a",
        serviceFeePct: 0,
        items: [{ id: "bad", price: 100, shares: [{ memberId: "a", weight: 1.5 }] }],
      }),
    ).toThrow(/weight/);

    expect(() =>
      calculateBill({
        memberIds: ["a", "b"],
        payerMemberId: "a",
        serviceFeePct: 10.125,
        items: [],
      }),
    ).toThrow(/serviceFeePct/);

    expect(() =>
      calculateBill({
        memberIds: ["a", "b"],
        payerMemberId: "a",
        serviceFeePct: 0,
        items: [{ id: "huge", price: 1e20, shares: [{ memberId: "a", weight: 1 }] }],
      }),
    ).toThrow(/price/);
  });

  it("極端小額多人分帳時付款人吸收差額後總和仍等於總額", () => {
    const memberIds = Array.from({ length: 10 }, (_, i) => `m${i}`);
    const result = calculateBill({
      memberIds,
      payerMemberId: "m0",
      serviceFeePct: 0,
      items: [
        {
          id: "tiny",
          price: 5,
          shares: memberIds.map((memberId) => ({ memberId, weight: 1 })),
        },
      ],
    });
    expect(result.memberTotals.m0).toBe(-4);
    const sum = Object.values(result.memberTotals).reduce((a, b) => a + b, 0);
    expect(sum).toBe(5);
  });
});
