import { describe, expect, it } from "vitest";
import {
  addBillMemberDraft,
  buildCreateBillRoomPayload,
  calculateBillDraftItemShares,
  calculateBillDraftSummary,
  createBillItemDraft,
  createDefaultBillDraft,
  removeBillMemberDraft,
  setBillItemQuantity,
  setBillItemsClaimable,
  sumUnclaimedItems,
  toggleBillItemMode,
  type BillDraft,
} from "@/components/client/bill-form";
import {
  assignShares,
  getMemberCounts,
  getMemberPicks,
  getSplitLabel,
  hasAnyShare,
  isDefaultSplit,
  setItemCount,
  setItemsWeights,
  splitItemsBetween,
} from "@/components/client/bill-split";
import { createBillRoomSchema } from "@/lib/validation/room";

const NAMES = ["阿志", "小安", "小美"];
const ids = (...values: string[]) => new Set(values);

function makeDraft(): BillDraft {
  let draft: BillDraft = { ...createDefaultBillDraft(), name: "聚餐" };
  NAMES.forEach((name, index) => {
    draft = addBillMemberDraft(draft, `m-${index + 1}`, name);
  });
  draft.items = [
    createBillItemDraft("i-1", "鍋底", 300, draft.members),
    createBillItemDraft("i-2", "啤酒", 240, draft.members),
    createBillItemDraft("i-3", "可樂", 40, draft.members),
  ];
  return draft;
}

/** 每個品項各給誰幾份，照名單順序。 */
const table = (draft: BillDraft) =>
  draft.items.map((item) =>
    draft.members.map(({ id }) => (item.claimable ? item.claims : item.weights)[id] ?? 0),
  );

describe("分帳的批次操作", () => {
  it("全部清除只清誰分到什麼，品項和名單都在，再全選就回到平分", () => {
    const cleared = assignShares(makeDraft(), false);
    expect(table(cleared)).toEqual([[0, 0, 0], [0, 0, 0], [0, 0, 0]]);
    expect(cleared.items.map((item) => item.price)).toEqual([300, 240, 40]);
    expect(hasAnyShare(cleared.items)).toBe(false);
    expect(isDefaultSplit(assignShares(cleared, true))).toBe(true);
  });

  it("一個品項全選或清除，不動其他品項", () => {
    const cleared = assignShares(makeDraft(), false, { itemIds: ids("i-2") });
    expect(table(cleared)).toEqual([[1, 1, 1], [0, 0, 0], [1, 1, 1]]);
    expect(table(assignShares(cleared, true, { itemIds: ids("i-2") }))[1]).toEqual([1, 1, 1]);
  });

  it("一個人一次勾掉或清掉所有品項，不動其他人", () => {
    const cleared = assignShares(makeDraft(), false, { memberIds: ids("m-2") });
    expect(table(cleared)).toEqual([[1, 0, 1], [1, 0, 1], [1, 0, 1]]);
  });

  it("好幾個品項一次分給好幾個人", () => {
    const draft = assignShares(makeDraft(), false);
    const split = splitItemsBetween(draft, ids("i-1", "i-3"), { "m-1": true, "m-2": true, "m-3": false });
    expect(table(split)).toEqual([[1, 1, 0], [0, 0, 0], [1, 1, 0]]);
  });

  it("選的品項本來就不一樣時，沒動到的人維持原樣", () => {
    const draft = setItemCount(makeDraft(), "i-1", "m-2", 0);
    const picks = getMemberPicks(draft.items.slice(0, 2), draft.members);
    expect(picks).toEqual({ "m-1": true, "m-2": "mixed", "m-3": true });
    const split = splitItemsBetween(draft, ids("i-1", "i-2"), { ...picks, "m-3": false });
    expect(table(split)).toEqual([[1, 0, 0], [1, 1, 0], [1, 1, 1]]);
  });

  it("按比例的品項勾選時不改原本的份數，也可以一次改成同一個比例", () => {
    let draft = makeDraft();
    draft.items[1] = toggleBillItemMode(draft.items[1]);
    draft = setItemCount(draft, "i-2", "m-1", 4);
    const split = splitItemsBetween(draft, ids("i-1", "i-2"), { "m-1": true, "m-2": true, "m-3": false });
    expect(table(split).slice(0, 2)).toEqual([[1, 1, 0], [4, 1, 0]]);
    expect(getMemberCounts(split.items.slice(0, 2), split.members)).toEqual({ "m-1": "mixed", "m-2": 1, "m-3": 0 });

    const weights = { "m-1": 2, "m-2": 1, "m-3": 0 };
    const ratio = setItemsWeights(split, ids("i-1", "i-2"), weights);
    expect(ratio.items.map((item) => item.splitMode)).toEqual(["ratio", "ratio", "equal"]);
    expect(getMemberCounts(ratio.items.slice(0, 2), ratio.members)).toEqual(weights);
  });

  it("比例不同的品項一起改一個人，其他人維持各自的份數，沒改就維持原樣", () => {
    let draft = makeDraft();
    draft = setItemsWeights(draft, ids("i-1"), { "m-1": 2, "m-2": 1, "m-3": 0 });
    draft = setItemsWeights(draft, ids("i-2"), { "m-1": 3, "m-2": 1, "m-3": 0 });
    const counts = getMemberCounts(draft.items.slice(0, 2), draft.members);
    expect(setItemsWeights(draft, ids("i-1", "i-2"), counts)).toEqual(draft);
    const next = setItemsWeights(draft, ids("i-1", "i-2"), { ...counts, "m-3": 1 });
    expect(table(next).slice(0, 2)).toEqual([[2, 1, 1], [3, 1, 1]]);
  });

  it("直接打負數或太大的份數，會停在 0 和 99，還是算得出金額", () => {
    const draft = setItemsWeights(makeDraft(), ids("i-1"), { "m-1": -1, "m-2": 120, "m-3": 1 });
    expect(table(draft)[0]).toEqual([0, 99, 1]);
    expect(calculateBillDraftSummary(draft)).not.toBeNull();
  });

  it("改成平分時，原本 4:1 的品項變成一人一份", () => {
    let draft = makeDraft();
    draft.items[1] = toggleBillItemMode(draft.items[1]);
    draft = setItemCount(setItemCount(draft, "i-2", "m-1", 4), "i-2", "m-3", 0);
    const picks = getMemberPicks(draft.items.slice(0, 2), draft.members);
    const equal = splitItemsBetween(draft, ids("i-1", "i-2"), picks, true);
    expect(equal.items.map((item) => item.splitMode)).toEqual(["equal", "equal", "equal"]);
    expect(table(equal).slice(0, 2)).toEqual([[1, 1, 1], [1, 1, 0]]);
  });

  it("品項旁邊寫分給幾個人，全部的人都有就不寫", () => {
    const { items, members } = splitItemsBetween(assignShares(makeDraft(), false), ids("i-2"), { "m-1": true, "m-2": true });
    const full = assignShares({ ...makeDraft(), items }, true, { itemIds: ids("i-3") });
    expect(full.items.map((item) => getSplitLabel(item, members))).toEqual(["沒人", "2 人", ""]);
    const claim = setBillItemQuantity(setBillItemsClaimable(full, ids("i-1", "i-2"), true), "i-2", 6);
    expect(claim.items.map((item) => getSplitLabel(item, members))).toEqual(["認領", "認領 6 個", ""]);
  });
});

describe("讓大家認領的品項先幫人填", () => {
  const makeBeer = () => {
    let draft = setBillItemsClaimable(makeDraft(), ids("i-2"), true);
    draft = setBillItemQuantity(draft, "i-2", 6);
    return setItemCount(draft, "i-2", "m-2", 2);
  };

  it("先幫小安填 2 瓶，剩 4 瓶等大家認領，先算付款人的", () => {
    const draft = makeBeer();
    expect(calculateBillDraftItemShares(draft.items[1], draft.members, "m-1")).toEqual({
      "m-1": 0,
      "m-2": 80,
      "m-3": 0,
    });
    expect(sumUnclaimedItems(draft)).toBe(160);
    const summary = calculateBillDraftSummary(draft);
    expect(Object.values(summary!.memberTotals).reduce((sum, amount) => sum + amount, 0)).toBe(580);
    const payload = buildCreateBillRoomPayload(draft);
    expect(payload.items[1]).toMatchObject({ claimable: true, quantity: 6, weights: [0, 2, 0] });
    expect(createBillRoomSchema.safeParse(payload).success).toBe(true);
  });

  it("改回自己分時回到原本的分法，重新打開時先填的還在", () => {
    const off = setBillItemsClaimable(makeBeer(), ids("i-2"), false);
    expect(table(off)[1]).toEqual([1, 1, 1]);
    expect(table(setBillItemsClaimable(off, ids("i-2"), true))[1]).toEqual([0, 2, 0]);
  });

  it("選起來直接分給人，就不用認領了", () => {
    const split = splitItemsBetween(makeBeer(), ids("i-2", "i-3"), { "m-1": true, "m-2": "mixed", "m-3": false });
    expect(split.items[1]).toMatchObject({ claimable: false, splitMode: "ratio" });
    expect(table(split).slice(1)).toEqual([[1, 2, 0], [1, 1, 0]]);
  });

  it("選起來但什麼都沒改，還是讓大家認領", () => {
    const draft = makeBeer();
    const picks = getMemberPicks(draft.items.slice(1), draft.members);
    expect(splitItemsBetween(draft, ids("i-2", "i-3"), picks).items).toEqual(draft.items);
  });

  it("刪掉的人先填的也一起拿掉，全部清除會清掉先填的", () => {
    expect(sumUnclaimedItems(removeBillMemberDraft(makeBeer(), "m-2"))).toBe(240);
    expect(sumUnclaimedItems(assignShares(makeBeer(), false))).toBe(240);
  });
});
