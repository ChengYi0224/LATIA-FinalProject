import { describe, expect, it } from "vitest";
import {
  calculateRequiredVotes,
  createRoomBodySchema,
  updateMemberPaidBodySchema,
} from "@/lib/validation/room";

const TEMPLATE_ID = "20000000-0000-0000-0000-000000000001";

describe("建房與付款勾選驗證規則", () => {
  it("百分比門檻採無條件進位，避免浮點誤差", () => {
    expect(calculateRequiredVotes(6, 60)).toBe(4);
    expect(calculateRequiredVotes(10, 30)).toBe(3);
    expect(calculateRequiredVotes(3, 50)).toBe(2);
    expect(calculateRequiredVotes(5, 1)).toBe(1);
    expect(calculateRequiredVotes(5, 100)).toBe(5);
  });

  it("匿名投票房間通過合法輸入並拒絕名單、品項與帳單欄位", () => {
    const valid = createRoomBodySchema.safeParse({
      type: "signal",
      name: "  週五聚餐  ",
      expectedTotal: 6,
      questions: [
        { templateId: TEMPLATE_ID, thresholdPct: 60 },
        { text: "該走了嗎", requiredVotes: 4 },
      ],
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.name).toBe("週五聚餐");
    }

    const withMembers = createRoomBodySchema.safeParse({
      type: "signal",
      name: "聚餐",
      expectedTotal: 5,
      members: [{ name: "小明" }],
      questions: [{ text: "該散了嗎", requiredVotes: 3 }],
    });
    expect(withMembers.success).toBe(false);

    const withItems = createRoomBodySchema.safeParse({
      type: "signal",
      name: "聚餐",
      expectedTotal: 5,
      items: [],
      questions: [{ text: "該散了嗎", requiredVotes: 3 }],
    });
    expect(withItems.success).toBe(false);

    const withPayment = createRoomBodySchema.safeParse({
      type: "signal",
      name: "聚餐",
      expectedTotal: 5,
      payment: { bankCode: "812", account: "1234567890" },
      questions: [{ text: "該散了嗎", requiredVotes: 3 }],
    });
    expect(withPayment.success).toBe(false);
  });

  it("擋下空白房名、不合法預計人數、過長或空白自訂題目、超範圍門檻", () => {
    expect(
      createRoomBodySchema.safeParse({
        type: "signal",
        name: "   ",
        expectedTotal: 5,
        questions: [{ text: "該散了嗎", requiredVotes: 3 }],
      }).success,
    ).toBe(false);

    expect(
      createRoomBodySchema.safeParse({
        type: "signal",
        name: "太少人",
        expectedTotal: 2,
        questions: [{ text: "該散了嗎", requiredVotes: 1 }],
      }).success,
    ).toBe(false);

    expect(
      createRoomBodySchema.safeParse({
        type: "signal",
        name: "太多人",
        expectedTotal: 201,
        questions: [{ text: "該散了嗎", requiredVotes: 3 }],
      }).success,
    ).toBe(false);

    expect(
      createRoomBodySchema.safeParse({
        type: "signal",
        name: "題目太長",
        expectedTotal: 5,
        questions: [{ text: "字".repeat(41), requiredVotes: 3 }],
      }).success,
    ).toBe(false);

    expect(
      createRoomBodySchema.safeParse({
        type: "signal",
        name: "題目剛好 40 字",
        expectedTotal: 5,
        questions: [{ text: "字".repeat(40), requiredVotes: 3 }],
      }).success,
    ).toBe(true);

    expect(
      createRoomBodySchema.safeParse({
        type: "signal",
        name: "門檻超過人數",
        expectedTotal: 5,
        questions: [{ text: "該散了嗎", requiredVotes: 6 }],
      }).success,
    ).toBe(false);

    expect(
      createRoomBodySchema.safeParse({
        type: "signal",
        name: "門檻為 0",
        expectedTotal: 5,
        questions: [{ text: "該散了嗎", requiredVotes: 0 }],
      }).success,
    ).toBe(false);

    expect(
      createRoomBodySchema.safeParse({
        type: "signal",
        name: "題目互斥",
        expectedTotal: 5,
        questions: [{ templateId: TEMPLATE_ID, text: "同時傳兩者" }],
      }).success,
    ).toBe(false);

    expect(
      createRoomBodySchema.safeParse({
        type: "signal",
        name: "超過 20 題",
        expectedTotal: 5,
        questions: Array.from({ length: 21 }, (_, i) => ({
          text: `題${i}`,
          requiredVotes: 2,
        })),
      }).success,
    ).toBe(false);
  });

  it("分帳房間驗證名單、重複名字、expectedTotal、份數、付款資訊與題目下限", () => {
    const valid = createRoomBodySchema.safeParse({
      type: "bill",
      name: "火鍋",
      expectedTotal: 3,
      members: [{ name: "小明" }, { name: "小華" }, { name: "小美" }],
      payerIndex: 0,
      items: [
        { name: "鍋底", price: 600, splitMode: "equal", weights: [1, 1, 1] },
        { name: "飲料", price: 180, splitMode: "ratio", weights: [4, 1, 1] },
      ],
      serviceFeePct: 10,
      payment: { bankCode: "812", account: "1234567890" },
      questions: [{ text: "該散了嗎", thresholdPct: 50 }],
    });
    expect(valid.success).toBe(true);

    // 2 人分帳無題目可以
    expect(
      createRoomBodySchema.safeParse({
        type: "bill",
        name: "兩人餐",
        members: [{ name: "A" }, { name: "B" }],
        payerIndex: 0,
        items: [{ name: "麵", price: 200, splitMode: "equal", weights: [1, 1] }],
      }).success,
    ).toBe(true);

    // 2 人分帳有題目被擋
    expect(
      createRoomBodySchema.safeParse({
        type: "bill",
        name: "兩人餐",
        members: [{ name: "A" }, { name: "B" }],
        payerIndex: 0,
        items: [],
        questions: [{ text: "該散了嗎", requiredVotes: 1 }],
      }).success,
    ).toBe(false);

    // expectedTotal 不等於名單人數
    expect(
      createRoomBodySchema.safeParse({
        type: "bill",
        name: "人數不符",
        expectedTotal: 4,
        members: [{ name: "A" }, { name: "B" }, { name: "C" }],
        payerIndex: 0,
        items: [],
      }).success,
    ).toBe(false);

    // 重複名字
    expect(
      createRoomBodySchema.safeParse({
        type: "bill",
        name: "同名",
        members: [{ name: "小明" }, { name: " 小明 " }],
        payerIndex: 0,
        items: [],
      }).success,
    ).toBe(false);

    // 名字超過 12 字
    expect(
      createRoomBodySchema.safeParse({
        type: "bill",
        name: "長名字",
        members: [{ name: "一".repeat(13) }, { name: "B" }],
        payerIndex: 0,
        items: [],
      }).success,
    ).toBe(false);

    // 價格不合法
    for (const badPrice of [-5, 12.5, 100001]) {
      expect(
        createRoomBodySchema.safeParse({
          type: "bill",
          name: "壞價格",
          members: [{ name: "A" }, { name: "B" }],
          payerIndex: 0,
          items: [
            { name: "菜", price: badPrice, splitMode: "equal", weights: [1, 1] },
          ],
        }).success,
      ).toBe(false);
    }

    // 份數全 0 或平分份數 > 1
    expect(
      createRoomBodySchema.safeParse({
        type: "bill",
        name: "全零",
        members: [{ name: "A" }, { name: "B" }],
        payerIndex: 0,
        items: [{ name: "菜", price: 100, splitMode: "equal", weights: [0, 0] }],
      }).success,
    ).toBe(false);

    expect(
      createRoomBodySchema.safeParse({
        type: "bill",
        name: "平分超過一",
        members: [{ name: "A" }, { name: "B" }],
        payerIndex: 0,
        items: [{ name: "菜", price: 100, splitMode: "equal", weights: [2, 1] }],
      }).success,
    ).toBe(false);

    // 銀行代碼與帳號
    for (const payment of [
      { bankCode: "12", account: "123456" },
      { bankCode: "abc", account: "123456" },
      { bankCode: "812", account: "123" },
      { bankCode: "812", account: "1".repeat(21) },
      { bankCode: "812", account: "12ab56" },
      { bankCode: "812" },
    ]) {
      expect(
        createRoomBodySchema.safeParse({
          type: "bill",
          name: "付款錯誤",
          members: [{ name: "A" }, { name: "B" }],
          payerIndex: 0,
          items: [],
          payment,
        }).success,
      ).toBe(false);
    }

    // 服務費超過兩位小數或超過 100
    expect(
      createRoomBodySchema.safeParse({
        type: "bill",
        name: "服務費",
        members: [{ name: "A" }, { name: "B" }],
        payerIndex: 0,
        items: [],
        serviceFeePct: 10.123,
      }).success,
    ).toBe(false);

    expect(
      createRoomBodySchema.safeParse({
        type: "bill",
        name: "超過 100 筆品項",
        members: [{ name: "A" }, { name: "B" }],
        payerIndex: 0,
        items: Array.from({ length: 101 }, (_, i) => ({
          name: `品${i}`,
          price: 10,
          splitMode: "equal",
          weights: [1, 1],
        })),
      }).success,
    ).toBe(false);
  });

  it("品項數乘以人數最多 1000", () => {
    const parse = (memberCount: number, itemCount: number) =>
      createRoomBodySchema.safeParse({
        type: "bill",
        name: "大團",
        members: Array.from({ length: memberCount }, (_, i) => ({ name: `人${i}` })),
        payerIndex: 0,
        items: Array.from({ length: itemCount }, (_, i) => ({
          name: `品${i}`,
          price: 10,
          splitMode: "equal",
          weights: Array(memberCount).fill(1),
        })),
      }).success;
    expect(parse(20, 50)).toBe(true);
    expect(parse(20, 51)).toBe(false);
  });

  it("名稱含資料庫存不了的字元時擋下，emoji 照常通過", () => {
    const parse = (name: string) =>
      createRoomBodySchema.safeParse({
        type: "signal",
        name,
        expectedTotal: 3,
        questions: [{ text: "該散了嗎", requiredVotes: 2 }],
      }).success;
    expect(parse("聚餐\u0000")).toBe(false);
    expect(parse("聚餐\ud800")).toBe(false);
    expect(parse("聚餐🍜")).toBe(true);
  });

  it("讓大家認領的品項可以先幫人填，也可以都不填", () => {
    const parse = (item: Record<string, unknown>) =>
      createRoomBodySchema.safeParse({
        type: "bill",
        name: "聚餐",
        members: [{ name: "A" }, { name: "B" }],
        payerIndex: 0,
        items: [{ name: "飲料", price: 100, splitMode: "ratio", weights: [0, 0], ...item }],
      }).success;
    expect(parse({ claimable: true })).toBe(true);
    expect(parse({ claimable: true, weights: [2, 0], quantity: 6 })).toBe(true);
    expect(parse({ claimable: true, splitMode: "equal" })).toBe(false);
    expect(parse({ claimable: true, quantity: 6 })).toBe(true);
    expect(parse({ claimable: true, quantity: 0 })).toBe(false);
    expect(parse({ claimable: true, quantity: 100 })).toBe(false);
    expect(parse({ claimable: "true" })).toBe(false);
    expect(parse({ claimable: false })).toBe(false);
    expect(parse({})).toBe(false);
  });

  it("成員付款狀態更新僅接受布林 paid", () => {
    expect(updateMemberPaidBodySchema.safeParse({ paid: true }).success).toBe(true);
    expect(updateMemberPaidBodySchema.safeParse({ paid: false }).success).toBe(true);
    expect(updateMemberPaidBodySchema.safeParse({ paid: "yes" }).success).toBe(false);
    expect(updateMemberPaidBodySchema.safeParse({}).success).toBe(false);
  });
});
