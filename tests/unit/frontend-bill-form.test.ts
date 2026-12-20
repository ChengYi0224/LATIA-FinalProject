import { describe, expect, it } from "vitest";
import {
  addBillMemberDraft,
  applyReceiptItemsToDraft,
  buildCreateBillRoomPayload,
  calculateBillDraftItemShares,
  createBillItemDraft,
  createDefaultBillDraft,
  removeBillMemberDraft,
  setBillItemRatioWeight,
  toggleBillItemEqualMember,
  toggleBillItemMode,
  validateBillDraft,
  validateBillItemInput,
  validateBillMemberInput,
  validatePaymentFields,
} from "@/components/client/bill-form";
import { parseReceiptInput } from "@/lib/bill/receipt";
import { createBillRoomSchema } from "@/lib/validation/room";

describe("分帳建房表單邏輯", () => {
  it("品項驗證擋下空白名稱、負數、小數、文字與超額價格", () => {
    expect(validateBillItemInput(" ", "100", 0).ok).toBe(false);
    expect(validateBillItemInput("飲料", "-5", 0).ok).toBe(false);
    expect(validateBillItemInput("飲料", "12.5", 0).ok).toBe(false);
    expect(validateBillItemInput("飲料", "abc", 0).ok).toBe(false);
    expect(validateBillItemInput("飲料", "100001", 0).ok).toBe(false);
    expect(validateBillItemInput("飲料", "0", 0)).toEqual({
      ok: true,
      name: "飲料",
      price: 0,
    });
    expect(validateBillItemInput("飲料", "180", 0)).toEqual({
      ok: true,
      name: "飲料",
      price: 180,
    });
  });

  it("名單驗證擋下空白、超過 12 字與同名", () => {
    const members = [{ id: "m-1", name: "阿志" }];
    expect(validateBillMemberInput("", members).ok).toBe(false);
    expect(validateBillMemberInput("超過十二個字的名字真的不行啦", members).ok).toBe(false);
    expect(validateBillMemberInput("阿志", members)).toEqual({
      ok: false,
      message: "換一個名字",
    });
    expect(validateBillMemberInput(" 小安 ", members)).toEqual({
      ok: true,
      name: "小安",
    });
  });

  it("新增與移除成員會同步更新品項權重與付款人", () => {
    let draft = createDefaultBillDraft();
    draft = addBillMemberDraft(draft, "m-1", "阿志");
    draft = addBillMemberDraft(draft, "m-2", "小安");
    draft = {
      ...draft,
      items: [createBillItemDraft("i-1", "炒飯", 280, draft.members)],
    };
    draft = addBillMemberDraft(draft, "m-3", "小華");
    expect(draft.items[0].weights).toEqual({ "m-1": 1, "m-2": 1, "m-3": 1 });

    draft = removeBillMemberDraft(draft, "m-1");
    expect(draft.payerId).toBe("m-2");
    expect(draft.items[0].weights).toEqual({ "m-2": 1, "m-3": 1 });
  });

  it("平分與按比例切換保留勾選，並正確計算 180 元 4:1:1 與 100 元差額", () => {
    let draft = createDefaultBillDraft();
    draft = addBillMemberDraft(draft, "m-1", "A");
    draft = addBillMemberDraft(draft, "m-2", "B");
    draft = addBillMemberDraft(draft, "m-3", "C");

    let item = createBillItemDraft("i-1", "飲料", 180, draft.members);
    item = toggleBillItemMode(item);
    expect(item.splitMode).toBe("ratio");
    expect(item.weights).toEqual({ "m-1": 1, "m-2": 1, "m-3": 1 });

    item = setBillItemRatioWeight(item, "m-1", 4);
    expect(calculateBillDraftItemShares(item, draft.members, "m-1")).toEqual({
      "m-1": 120,
      "m-2": 30,
      "m-3": 30,
    });

    item = toggleBillItemEqualMember(item, "m-3");
    item = toggleBillItemMode(item);
    expect(item.splitMode).toBe("equal");
    expect(item.weights).toEqual({ "m-1": 1, "m-2": 1, "m-3": 0 });

    const allZero = {
      ...item,
      weights: { "m-1": 0, "m-2": 0, "m-3": 0 },
    };
    expect(calculateBillDraftItemShares(allZero, draft.members, "m-1")).toBeNull();
    const zeroErrors = validateBillDraft({ ...draft, name: "聚餐", items: [allZero] });
    expect(zeroErrors?.split?.["i-1"]).toBe("至少要有一個人");
  });

  it("付款資訊要求兩欄一起填寫或一起空白並符合格式", () => {
    expect(validatePaymentFields(true, "", "")).toEqual({
      ok: true,
      payment: null,
    });
    expect(validatePaymentFields(true, "822", "").ok).toBe(false);
    expect(validatePaymentFields(true, "12", "0123456789").ok).toBe(false);
    expect(validatePaymentFields(true, "822", "123").ok).toBe(false);
    expect(validatePaymentFields(true, "822", "012345678901234567890").ok).toBe(false);
    expect(validatePaymentFields(true, "822", "0123456789")).toEqual({
      ok: true,
      payment: { bankCode: "822", account: "0123456789" },
    });
  });

  it("套用收據保留總額比對資訊，且產生的 payload 通過後端 schema 驗證", () => {
    let draft = createDefaultBillDraft();
    draft.name = "週五聚餐";
    draft = addBillMemberDraft(draft, "m-1", "阿志");
    draft = addBillMemberDraft(draft, "m-2", "小安");
    draft = addBillMemberDraft(draft, "m-3", "小華");

    const parsed = parseReceiptInput('{"items":[{"name":"炒飯","price":280}],"total":300}');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    expect(parsed.totalMismatch).toBe(true);

    let seq = 1;
    const applied = applyReceiptItemsToDraft(
      draft,
      parsed.items,
      parsed.receiptTotal,
      "replace",
      () => `i-${seq++}`,
    );
    expect(applied.ok).toBe(true);
    if (!applied.ok) {
      return;
    }
    expect(applied.draft.receiptTotal).toBe(300);

    const ready: typeof draft = {
      ...applied.draft,
      payerId: "m-2",
      serviceFeeEnabled: true,
      serviceFeeText: "10",
      paymentEnabled: true,
      bankCode: "812",
      account: "1234567890",
      signalEnabled: true,
      questions: [
        {
          id: "bq-1",
          templateId: null,
          templateDefaultPct: null,
          text: "該散了嗎",
          thresholdMode: "pct",
          thresholdPct: 60,
          requiredVotes: 2,
        },
      ],
    };

    expect(validateBillDraft(ready)).toBeNull();
    const payload = buildCreateBillRoomPayload(ready);
    expect(payload.payerIndex).toBe(1);
    const checked = createBillRoomSchema.safeParse(payload);
    expect(checked.success).toBe(true);
  });
});
