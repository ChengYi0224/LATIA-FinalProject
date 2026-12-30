import { describe, expect, it } from "vitest";
import {
  calculateTrip,
  isTripRefund,
  type TripItemInput,
  type TripPaymentInput,
} from "@/lib/trip/calculate";

function item(
  id: string,
  price: number,
  payerMemberId: string,
  weights: Record<string, number>,
): TripItemInput {
  return {
    id,
    price,
    payerMemberId,
    shares: Object.entries(weights).map(([memberId, weight]) => ({ memberId, weight })),
  };
}

function payment(
  id: string,
  fromMemberId: string,
  toMemberId: string,
  amount: number,
): TripPaymentInput {
  return { id, fromMemberId, toMemberId, amount };
}

describe("calculateTrip", () => {
  it("每筆各自有人先付，算出最後誰給誰", () => {
    const result = calculateTrip(
      ["a", "b", "c"],
      [
        item("hotel", 3000, "a", { a: 1, b: 1, c: 1 }),
        item("train", 1500, "b", { a: 1, b: 1, c: 1 }),
      ],
    );
    expect(result.total).toBe(4500);
    expect(result.memberTotals).toEqual({
      a: { paid: 3000, share: 1500, sent: 0, received: 0, balance: 1500 },
      b: { paid: 1500, share: 1500, sent: 0, received: 0, balance: 0 },
      c: { paid: 0, share: 1500, sent: 0, received: 0, balance: -1500 },
    });
    expect(result.transfers).toEqual([{ fromMemberId: "c", toMemberId: "a", amount: 1500 }]);
  });

  it("除不盡時負擔加起來等於總額，差的 1 元給被捨去最多的人", () => {
    const even = calculateTrip(["a", "b", "c"], [item("x", 100, "c", { a: 1, b: 1, c: 1 })]);
    expect(Object.values(even.memberTotals).map((m) => m.share)).toEqual([34, 33, 33]);
    expect(even.itemShares.x).toEqual({ a: 33.33, b: 33.33, c: 33.33 });

    // 10 元分 5:1，實際是 8.33 和 1.67
    const ratio = calculateTrip(["a", "b"], [item("y", 10, "a", { a: 5, b: 1 })]);
    expect(ratio.memberTotals.a.share).toBe(8);
    expect(ratio.memberTotals.b.share).toBe(2);
  });

  it("好幾筆的小數先加總再變整數，不會每筆都差 1 元", () => {
    const items = Array.from({ length: 3 }, (_, i) =>
      item(`i${i}`, 100, "a", { a: 1, b: 1, c: 1 }),
    );
    const result = calculateTrip(["a", "b", "c"], items);
    expect(Object.values(result.memberTotals).map((m) => m.share)).toEqual([100, 100, 100]);
  });

  it("隨機花費下，轉帳完每個人都結清", () => {
    let seed = 7;
    const rand = (max: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % max;
    };
    const ids = ["a", "b", "c", "d", "e", "f", "g"];
    for (let round = 0; round < 200; round += 1) {
      const items = Array.from({ length: 1 + rand(12) }, (_, i) =>
        item(
          String(i),
          rand(100001),
          ids[rand(ids.length)],
          Object.fromEntries(ids.map((id, k) => [id, k === i % 7 ? 1 : rand(5)])),
        ),
      );
      const { total, memberTotals, transfers } = calculateTrip(ids, items);
      expect(ids.reduce((sum, id) => sum + memberTotals[id].share, 0)).toBe(total);
      const left = Object.fromEntries(ids.map((id) => [id, memberTotals[id].balance]));
      for (const { fromMemberId, toMemberId, amount } of transfers) {
        expect(amount).toBeGreaterThan(0);
        left[fromMemberId] += amount;
        left[toMemberId] -= amount;
      }
      expect(Object.values(left).every((value) => value === 0)).toBe(true);
      expect(transfers.length).toBeLessThan(ids.length);
    }
  });

  it("還沒有花費時全部是 0，沒有人要轉帳", () => {
    const result = calculateTrip(["a", "b"], []);
    expect(result).toMatchObject({ total: 0, transfers: [] });
    expect(result.memberTotals.a).toEqual({
      paid: 0,
      share: 0,
      sent: 0,
      received: 0,
      balance: 0,
    });
  });

  it("付款紀錄會從結算扣掉，不改變花費總額與負擔", () => {
    const result = calculateTrip(
      ["a", "b", "c"],
      [item("hotel", 3000, "a", { a: 1, b: 1, c: 1 })],
      { payments: [payment("p1", "b", "a", 600), payment("p2", "c", "a", 1000)] },
    );
    expect(result.total).toBe(3000);
    expect(result.memberTotals).toEqual({
      a: { paid: 3000, share: 1000, sent: 0, received: 1600, balance: 400 },
      b: { paid: 0, share: 1000, sent: 600, received: 0, balance: -400 },
      c: { paid: 0, share: 1000, sent: 1000, received: 0, balance: 0 },
    });
    expect(result.transfers).toEqual([{ fromMemberId: "b", toMemberId: "a", amount: 400 }]);
  });

  it("付得比該付的多時，結算反過來變成對方要還他", () => {
    const result = calculateTrip(
      ["a", "b"],
      [item("dinner", 1000, "a", { a: 1, b: 1 })],
      { payments: [payment("p1", "b", "a", 800)] },
    );
    expect(result.memberTotals).toEqual({
      a: { paid: 1000, share: 500, sent: 0, received: 800, balance: -300 },
      b: { paid: 0, share: 500, sent: 800, received: 0, balance: 300 },
    });
    expect(result.transfers).toEqual([{ fromMemberId: "a", toMemberId: "b", amount: 300 }]);
  });

  it("出發前先收公費（還沒有花費），結算顯示反過來的差額", () => {
    const result = calculateTrip(
      ["a", "b"],
      [],
      { payments: [payment("p1", "b", "a", 2000)] },
    );
    expect(result.total).toBe(0);
    expect(result.transfers).toEqual([{ fromMemberId: "a", toMemberId: "b", amount: 2000 }]);
  });

  it("付款紀錄有不合法的成員或金額時拋錯", () => {
    expect(() => calculateTrip(["a", "b"], [], { payments: [payment("p1", "ghost", "a", 100)] })).toThrow();
    expect(() => calculateTrip(["a", "b"], [], { payments: [payment("p1", "a", "a", 100)] })).toThrow();
    expect(() => calculateTrip(["a", "b"], [], { payments: [payment("p1", "a", "b", 0)] })).toThrow();
    expect(() => calculateTrip(["a", "b"], [], { payments: [payment("p1", "a", "b", 1.5)] })).toThrow();
  });

  it("先付的人不在名單裡時不算", () => {
    expect(() => calculateTrip(["a"], [item("x", 1, "ghost", { a: 1 })])).toThrow();
  });

  it("途中加入的人排在最後，舊花費為 0，不會搶走原本的差額 1 元", () => {
    const result = calculateTrip(
      ["a", "b", "c", "late"],
      [item("old", 100, "c", { a: 1, b: 1, c: 1, late: 0 })],
    );
    expect(result.memberTotals.a.share).toBe(34);
    expect(result.memberTotals.b.share).toBe(33);
    expect(result.memberTotals.c.share).toBe(33);
    expect(result.memberTotals.late).toEqual({
      paid: 0,
      share: 0,
      sent: 0,
      received: 0,
      balance: 0,
    });
    expect(result.transfers.some((t) => t.fromMemberId === "late" || t.toMemberId === "late")).toBe(
      false,
    );
  });

  it("停用的人之後仍可分攤或付款，先前和後來的花費都會一起結算", () => {
    const result = calculateTrip(
      ["a", "b", "paused"],
      [
        item("before", 600, "a", { a: 1, b: 1, paused: 1 }),
        item("after", 300, "paused", { a: 1, b: 1, paused: 1 }),
      ],
    );
    expect(result.total).toBe(900);
    expect(result.memberTotals.paused).toEqual({
      paid: 300,
      share: 300,
      sent: 0,
      received: 0,
      balance: 0,
    });
    expect(result.transfers).toEqual([{ fromMemberId: "b", toMemberId: "a", amount: 300 }]);
  });
});

describe("還給付款的人", () => {
  const net = { method: "net" } as const;
  const direct = { method: "direct" } as const;
  const checkRefunds = (
    ids: string[],
    items: TripItemInput[],
    payments: TripPaymentInput[],
    method: "net" | "direct",
  ) => {
    const result = calculateTrip(ids, items, { method, payments });
    const itemsOnlyDirect = calculateTrip(ids, items, direct);
    const itemsOnlyNet = method === "net" ? calculateTrip(ids, items, net) : itemsOnlyDirect;
    const itemsOnly = {
      direct: itemsOnlyDirect.transfers,
      netTotals: itemsOnlyNet.memberTotals,
    };
    return {
      transfers: result.transfers,
      refunds: result.transfers.map((transfer) => isTripRefund(itemsOnly, method, transfer)),
    };
  };

  it("不透過第三個人抵銷", () => {
    const items = [item("lunch", 300, "b", { a: 1 }), item("ticket", 300, "c", { b: 1 })];
    expect(calculateTrip(["a", "b", "c"], items, net).transfers).toEqual([
      { fromMemberId: "a", toMemberId: "c", amount: 300 },
    ]);
    expect(calculateTrip(["a", "b", "c"], items, direct).transfers).toEqual([
      { fromMemberId: "a", toMemberId: "b", amount: 300 },
      { fromMemberId: "b", toMemberId: "c", amount: 300 },
    ]);
  });

  it("兩個人互相幫對方先付，只還差額", () => {
    const items = [item("d1", 100, "a", { b: 1 }), item("d2", 60, "b", { a: 1 })];
    expect(calculateTrip(["a", "b"], items, direct).transfers).toEqual([
      { fromMemberId: "b", toMemberId: "a", amount: 40 },
    ]);
  });

  it("付過款再換，多付的要退回", () => {
    const items = [
      item("lunch", 300, "b", { a: 1 }),
      item("ticket", 300, "c", { b: 1 }),
      item("entry", 150, "c", { a: 1 }),
    ];
    const payments = [payment("p1", "a", "c", 200)];
    const before = calculateTrip(["a", "b", "c"], items, { ...net, payments });
    expect(before.transfers).toEqual([{ fromMemberId: "a", toMemberId: "c", amount: 250 }]);
    const { transfers, refunds } = checkRefunds(["a", "b", "c"], items, payments, "direct");
    expect(transfers).toEqual([
      { fromMemberId: "a", toMemberId: "b", amount: 300 },
      { fromMemberId: "b", toMemberId: "c", amount: 300 },
      { fromMemberId: "c", toMemberId: "a", amount: 50 },
    ]);
    expect(refunds).toEqual([false, false, true]);
  });

  it("結清之後又欠新的錢，不算退回", () => {
    const items = [item("dinner", 600, "b", { a: 1, b: 1 }), item("hotel", 1000, "a", { a: 1, b: 1 })];
    const payments = [payment("p1", "a", "b", 300)];
    const before = calculateTrip(["a", "b"], items, { ...net, payments });
    expect(before.transfers).toEqual([{ fromMemberId: "b", toMemberId: "a", amount: 500 }]);
    expect(checkRefunds(["a", "b"], items, payments, "direct").refunds).toEqual([false]);
  });

  it("互相抵銷改給第三人後，換成還給付款的人不把新的欠款標成退回", () => {
    const items = [
      item("dinner", 600, "b", { a: 1, b: 1 }),
      item("hotel", 1000, "a", { a: 1, b: 1 }),
      item("ticket", 500, "c", { a: 1 }),
    ];
    const payments = [payment("p1", "a", "b", 300)];
    const before = calculateTrip(["a", "b", "c"], items, { ...net, payments });
    expect(before.transfers).toEqual([{ fromMemberId: "b", toMemberId: "c", amount: 500 }]);
    const { transfers, refunds } = checkRefunds(["a", "b", "c"], items, payments, "direct");
    expect(transfers).toEqual([
      { fromMemberId: "b", toMemberId: "a", amount: 500 },
      { fromMemberId: "a", toMemberId: "c", amount: 500 },
    ]);
    expect(refunds).toEqual([false, false]);
  });

  it("互相抵銷同方向合併後，換成還給付款的人仍標出退回", () => {
    const items = [
      item("i1", 100, "a", { b: 1 }),
      item("i2", 100, "b", { c: 1 }),
    ];
    const payments = [payment("p1", "a", "c", 100)];
    const before = calculateTrip(["a", "b", "c"], items, { ...net, payments });
    expect(before.transfers).toEqual([{ fromMemberId: "c", toMemberId: "a", amount: 200 }]);
    const { transfers, refunds } = checkRefunds(["a", "b", "c"], items, payments, "direct");
    expect(transfers).toEqual([
      { fromMemberId: "b", toMemberId: "a", amount: 100 },
      { fromMemberId: "c", toMemberId: "a", amount: 100 },
      { fromMemberId: "c", toMemberId: "b", amount: 100 },
    ]);
    expect(refunds).toEqual([false, true, false]);
  });

  it("換回互相抵銷時，只有本來不用付給對方且只看花費沒欠錢才標退回", () => {
    // 付過頭，反過來要退
    expect(
      checkRefunds(
        ["a", "b"],
        [item("dinner", 1000, "a", { a: 1, b: 1 })],
        [payment("p1", "b", "a", 800)],
        "net",
      ),
    ).toEqual({
      transfers: [{ fromMemberId: "a", toMemberId: "b", amount: 300 }],
      refunds: [true],
    });
    // 出發前先收公費，沒有花費
    expect(checkRefunds(["a", "b"], [], [payment("p1", "b", "a", 2000)], "net")).toEqual({
      transfers: [{ fromMemberId: "a", toMemberId: "b", amount: 2000 }],
      refunds: [true],
    });
    // 乙只看花費淨額 +100，但甲先付 300，切回互相抵銷要退 200
    expect(
      checkRefunds(
        ["a", "b"],
        [
          item("dinner", 600, "b", { a: 1, b: 1 }),
          item("hotel", 400, "a", { a: 1, b: 1 }),
        ],
        [payment("p1", "a", "b", 300)],
        "net",
      ),
    ).toEqual({
      transfers: [{ fromMemberId: "b", toMemberId: "a", amount: 200 }],
      refunds: [true],
    });
    // 乙只看花費淨額為 0，但原本就欠丙 300，甲付乙 300 結清後不算退回
    expect(
      checkRefunds(
        ["a", "b", "c"],
        [item("lunch", 300, "b", { a: 1 }), item("snack", 300, "c", { b: 1 })],
        [payment("p1", "a", "b", 300)],
        "net",
      ),
    ).toEqual({
      transfers: [{ fromMemberId: "b", toMemberId: "c", amount: 300 }],
      refunds: [false],
    });
    // 甲只看花費淨額 +200，但原本就欠丙 100，丙先付甲 300 後那筆 100 不算退回
    expect(
      checkRefunds(
        ["a", "b", "c"],
        [item("i1", 100, "c", { a: 1 }), item("i2", 300, "a", { b: 1 })],
        [payment("p1", "c", "a", 300)],
        "net",
      ),
    ).toEqual({
      transfers: [
        { fromMemberId: "b", toMemberId: "c", amount: 300 },
        { fromMemberId: "a", toMemberId: "c", amount: 100 },
      ],
      refunds: [false, false],
    });
  });

  it("每天都除不盡，多出來的 1 元輪流付", () => {
    const items = Array.from({ length: 6 }, (_, i) => item(`i${i}`, 100, "c", { a: 1, b: 1, c: 1 }));
    const { memberTotals, transfers } = calculateTrip(["a", "b", "c"], items, direct);
    expect(Object.values(memberTotals).map(({ share }) => share)).toEqual([200, 200, 200]);
    expect(transfers).toEqual([
      { fromMemberId: "a", toMemberId: "c", amount: 200 },
      { fromMemberId: "b", toMemberId: "c", amount: 200 },
    ]);
  });

  it("隨機花費和付款下都能結清，負擔和實際差不到 2 元，不會叫沒關係的人付錢", () => {
    let seed = 73;
    const rand = (max: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % max;
    };
    let worst = 0;
    for (let round = 0; round < 400; round += 1) {
      const ids = Array.from({ length: 2 + rand(9) }, (_, i) => `m${i}`);
      const related = new Set<string>();
      const relate = (a: string, b: string) => related.add([a, b].sort().join());
      const items = Array.from({ length: 1 + rand(30) }, (_, i) => {
        const weights = Object.fromEntries(ids.map((id) => [id, rand(4)]));
        weights[ids[rand(ids.length)]] += 1;
        const payerId = ids[rand(ids.length)];
        ids.filter((id) => weights[id] > 0).forEach((id) => relate(id, payerId));
        return item(`i${i}`, rand(3) === 0 ? rand(6) : rand(5000), payerId, weights);
      });
      const payments = Array.from({ length: rand(4) }, (_, i) => {
        const from = rand(ids.length);
        const to = (from + 1 + rand(ids.length - 1)) % ids.length;
        relate(ids[from], ids[to]);
        return payment(`p${i}`, ids[from], ids[to], 1 + rand(500));
      });

      const result = calculateTrip(ids, items, { ...direct, payments });
      expect(ids.reduce((sum, id) => sum + result.memberTotals[id].share, 0)).toBe(result.total);
      const left = new Map(ids.map((id) => [id, result.memberTotals[id].balance]));
      for (const { fromMemberId, toMemberId, amount } of result.transfers) {
        expect(amount).toBeGreaterThan(0);
        expect(related.has([fromMemberId, toMemberId].sort().join())).toBe(true);
        left.set(fromMemberId, left.get(fromMemberId)! + amount);
        left.set(toMemberId, left.get(toMemberId)! - amount);
      }
      expect([...left.values()].every((value) => value === 0)).toBe(true);

      for (const id of ids) {
        const exact = items.reduce((sum, entry) => {
          const all = entry.shares.reduce((acc, share) => acc + share.weight, 0);
          const mine = entry.shares.find((share) => share.memberId === id)?.weight ?? 0;
          return sum + (entry.price * mine) / all;
        }, 0);
        worst = Math.max(worst, Math.abs(result.memberTotals[id].share - exact));
      }
    }
    expect(worst).toBeLessThan(2);
  });
});
