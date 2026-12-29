import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { EditRoomDto, PublicBillDto } from "@/components/client/api";
import {
  addBillMemberDraft,
  buildEditBillRoomPayload,
  calculateBillDraftSummary,
  createBillDraftFromRoom,
  createBillItemDraft,
  refreshBillDraft,
  removeBillMemberDraft,
  renameBillMember,
  setBillItemsClaimable,
  splitRepayMembers,
  updateBillItem,
} from "@/components/client/bill-form";
import {
  buildEditQuestionPayload,
  createDraftQuestion,
  createQuestionDraftFromRoom,
  validateSignalDraft,
} from "@/components/client/signal-form";
import { readBillDraft, saveBillDraft } from "@/components/client/storage";
import { setItemCount, splitItemsBetween } from "@/components/client/bill-split";
import { fillKeptClaims, findRepayMembers, hasStaleSplit } from "@/lib/bill/edit";
import { buildPublicBillDto } from "@/lib/bill/http";
import type { BillDataRecord } from "@/lib/db/bill";
import { createEditDb } from "@/lib/db/edit";
import { editPath } from "@/lib/rooms/link";
import { editRoomBodySchema } from "@/lib/validation/room";

const id = (kind: number, n: number) => `${kind}0000000-0000-4000-8000-00000000000${n}`;
const [A, B, C] = [id(3, 1), id(3, 2), id(3, 3)];
const [SOUP, BEER] = [id(4, 1), id(4, 2)];
const Q = id(1, 1);
const PAID_AT = "2026-12-29T10:00:00.000Z";

/** 鍋底 100 三人平分，啤酒 120 共 6 個，乙認領 2 個。 */
function makeBill(overrides: Partial<BillDataRecord> = {}): BillDataRecord {
  const weights: Record<string, number[]> = { [SOUP]: [1, 1, 1], [BEER]: [0, 2, 0] };
  return {
    payerMemberId: A,
    serviceFeePct: 0,
    paymentBankCode: "812",
    paymentAccount: "12345678",
    members: [A, B, C].map((memberId, index) => ({
      id: memberId,
      roomId: id(2, 1),
      name: ["甲", "乙", "丙"][index],
      roundUp: false,
      paidAt: null,
    })),
    items: [
      { id: SOUP, name: "鍋底", price: 100, claimable: false, quantity: 1 },
      { id: BEER, name: "啤酒", price: 120, claimable: true, quantity: 6 },
    ].map((item, index) => ({
      ...item,
      roomId: id(2, 1),
      splitMode: item.claimable ? ("ratio" as const) : ("equal" as const),
      sortOrder: index,
    })),
    shares: [SOUP, BEER].flatMap((itemId) =>
      [A, B, C].map((memberId, index) => ({
        itemId,
        memberId,
        weight: weights[itemId][index],
      })),
    ),
    ...overrides,
  };
}

function makeRoom(
  record = makeBill(),
  questions: EditRoomDto["questions"] = [],
): EditRoomDto & { bill: PublicBillDto } {
  return {
    version: "v1",
    room: { code: "TSTXYZ", name: "火鍋聚餐", type: "bill", status: "open" },
    expectedTotal: 3,
    questions,
    bill: buildPublicBillDto(record) as PublicBillDto,
  };
}

function makeDraft(record?: BillDataRecord, questions?: EditRoomDto["questions"]) {
  const room = makeRoom(record, questions);
  return createBillDraftFromRoom(room, room.bill);
}

describe("把房間轉成編輯草稿", () => {
  it("沒改任何東西就儲存，內容和原本一樣，都帶著原本的 id", () => {
    const payload = buildEditBillRoomPayload(
      makeDraft(undefined, [{ id: Q, text: "續攤嗎", requiredVotes: 2, locked: false }]),
    );
    expect(payload).toMatchObject({
      type: "bill",
      name: "火鍋聚餐",
      payerIndex: 0,
      payment: { bankCode: "812", account: "12345678" },
      members: [
        { id: A, name: "甲" },
        { id: B, name: "乙" },
        { id: C, name: "丙" },
      ],
      items: [
        { id: SOUP, name: "鍋底", price: 100, splitMode: "equal", weights: [1, 1, 1] },
        { id: BEER, name: "啤酒", price: 120, claimable: true, quantity: 6, weights: [0, 2, 0], keepClaims: [0, 1, 2] },
      ],
      questions: [{ id: Q, text: "續攤嗎", requiredVotes: 2 }],
    });
    expect(editRoomBodySchema.safeParse(payload).success).toBe(true);
  });

  it("名單補一個人，全部人平分的算他一份，已經分好給某些人的不變", () => {
    const split = setItemCount(makeDraft(), BEER, B, 2);
    const some = setItemCount(split, SOUP, C, 0);
    expect(addBillMemberDraft(split, "m-9", "丁").items[0].weights["m-9"]).toBe(1);
    expect(addBillMemberDraft(some, "m-9", "丁").items[0].weights).toEqual({ [A]: 1, [B]: 1, [C]: 0, "m-9": 0 });
  });

  it("預覽的金額照大家已經認領的個數算，和房間上的一樣", () => {
    const room = makeRoom();
    const summary = calculateBillDraftSummary(createBillDraftFromRoom(room, room.bill));
    for (const member of room.bill.members) {
      expect(summary?.memberTotals[member.id]).toBe(member.amount);
    }
  });

  it("新加的品項不帶 id，刪掉的人不會送出", () => {
    let draft = makeDraft();
    draft = removeBillMemberDraft(draft, C);
    draft = renameBillMember(draft, B, "小乙");
    draft = updateBillItem(draft, SOUP, { name: "麻辣鍋", price: 200 });
    draft = {
      ...draft,
      items: [...draft.items, createBillItemDraft("bi-1", "白飯", 20, draft.members)],
    };
    const payload = buildEditBillRoomPayload(draft);
    expect(payload).toMatchObject({
      members: [
        { id: A, name: "甲" },
        { id: B, name: "小乙" },
      ],
      items: [{ id: SOUP, name: "麻辣鍋", price: 200, weights: [1, 1] }, { id: BEER }, { name: "白飯" }],
    });
    expect("items" in payload && "id" in payload.items[2]).toBe(false);
  });

  it("認領到一半改回自己分，沒人認領的算付款人的，每個人的金額不變", () => {
    const room = makeRoom();
    const draft = createBillDraftFromRoom(room, room.bill);
    const closed = setBillItemsClaimable(draft, new Set([BEER]), false);
    expect(closed.items[1].weights).toEqual({ [A]: 4, [B]: 2, [C]: 0 });
    for (const member of room.bill.members) {
      expect(calculateBillDraftSummary(closed)?.memberTotals[member.id]).toBe(member.amount);
    }
  });

  it("不讓大家認領的品項也留著數量", () => {
    const record = makeBill();
    record.items[0] = { ...record.items[0], quantity: 3 };
    const payload = buildEditBillRoomPayload(makeDraft(record));
    expect(payload).toMatchObject({ items: [{ quantity: 3 }, { quantity: 6 }] });
    expect(editRoomBodySchema.safeParse(payload).success).toBe(true);
  });

  it("沒有人認領過的品項改回自己分，從全部人平分開始", () => {
    const record = makeBill();
    record.shares = record.shares.map((share) =>
      share.itemId === BEER ? { ...share, weight: 0 } : share,
    );
    const beer = setBillItemsClaimable(makeDraft(record), new Set([BEER]), false).items[1];
    expect(beer.splitMode).toBe("equal");
    expect(Object.values(beer.weights)).toEqual([1, 1, 1]);
  });

  it.each([
    ["付款人吸收", [], "payer"],
    ["補到沒有缺額", [B], "fill"],
    ["無條件進位", [B, C], "all"],
    ["逐人自訂", [C], "custom"],
  ])("差額處理推回 %s", (_label, roundUpIds, mode) => {
    const record = makeBill();
    record.items = [record.items[0]];
    record.shares = record.shares.filter((share) => share.itemId === SOUP);
    record.members = record.members.map((member) => ({
      ...member,
      roundUp: (roundUpIds as string[]).includes(member.id),
    }));
    expect(makeDraft(record).roundUpMode).toBe(mode);
  });
});

describe("改到一半重新整理", () => {
  it("留著改過的內容，認領和投票換成最新的", () => {
    const draft = updateBillItem(
      makeDraft(undefined, [{ id: Q, text: "續攤嗎", requiredVotes: 2, locked: false }]),
      SOUP,
      { name: "麻辣鍋", price: 200 },
    );
    const latest = makeBill();
    latest.shares = latest.shares.map((share) =>
      share.itemId === BEER && share.memberId === C ? { ...share, weight: 3 } : share,
    );
    const room = makeRoom(latest, [{ id: Q, text: "續攤嗎", requiredVotes: 2, locked: true }]);
    const refreshed = refreshBillDraft(draft, room, room.bill);
    expect(refreshed?.items[0].name).toBe("麻辣鍋");
    expect(refreshed?.items[1].claims).toMatchObject({ [B]: 2, [C]: 3 });
    expect(refreshed?.questions[0].locked).toBe(true);
  });

  it("房主幫人改過的個數留著，其他人換成最新的認領", () => {
    const draft = setItemCount(makeDraft(), BEER, B, 5);
    const latest = makeBill();
    latest.shares = latest.shares.map((share) =>
      share.itemId === BEER && share.memberId !== A ? { ...share, weight: 1 } : share,
    );
    const room = makeRoom(latest);
    const refreshed = refreshBillDraft(draft, room, room.bill);
    expect(refreshed?.items[1].claims).toEqual({ [A]: 0, [B]: 5, [C]: 1 });
    expect(buildEditBillRoomPayload(refreshed!)).toMatchObject({
      items: [{}, { weights: [0, 5, 1], keepClaims: [0, 2] }],
    });
  });

  it("改過或刪掉的題目剛好有人投票，換回房間上的樣子，其他題目留著改過的", () => {
    const saved = [1, 2, 3].map((n) => ({ id: id(1, n), text: `題目${n}`, requiredVotes: 2, locked: false }));
    const draft = makeDraft(undefined, saved);
    draft.signalEnabled = false;
    draft.questions = [
      { ...draft.questions[0], text: "改過一" },
      { ...draft.questions[2], text: "改過三" },
    ];
    const room = makeRoom(makeBill(), saved.map((q, index) => ({ ...q, locked: index < 2 })));
    const refreshed = refreshBillDraft(draft, room, room.bill);
    expect(refreshed?.signalEnabled).toBe(true);
    expect(refreshed?.questions.map((q) => [q.text, Boolean(q.locked)])).toEqual([
      ["題目1", true],
      ["改過三", false],
      ["題目2", true],
    ]);
  });

  it("別台裝置存過，就不用這份草稿", () => {
    const room = { ...makeRoom(), version: "v2" };
    expect(refreshBillDraft(makeDraft(), room, room.bill)).toBeNull();
    expect(buildEditBillRoomPayload(makeDraft()).version).toBe("v1");
  });

  it("編輯的草稿和建房的草稿分開放", () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
      removeItem: (key: string) => void data.delete(key),
    };
    saveBillDraft(makeDraft(), storage, "TSTXYZ");
    expect(readBillDraft(storage)).toBeNull();
    expect(readBillDraft(storage, "TSTABC")).toBeNull();
    expect(readBillDraft(storage, "TSTXYZ")?.items[1].claims).toMatchObject({ [B]: 2 });
    expect(readBillDraft(storage, "TSTXYZ")?.roomVersion).toBe("v1");
  });
});

it("付過款的人，留在名單上的重新收款，刪掉或改當付款人的要退款", () => {
  const members = [{ id: B, name: "乙" }, { id: C, name: "丙" }];
  const draft = makeDraft();
  const split = (next: typeof draft) => splitRepayMembers(members, buildEditBillRoomPayload(next));
  expect(split(draft)).toEqual({ collect: ["乙", "丙"], refund: [] });
  expect(split(removeBillMemberDraft(draft, C))).toEqual({ collect: ["乙"], refund: ["丙"] });
  expect(split({ ...draft, payerId: B })).toEqual({ collect: ["丙"], refund: ["乙"] });
});

describe("有人投過的題目", () => {
  const locked = createQuestionDraftFromRoom(
    { id: Q, text: "續攤嗎", requiredVotes: 5, locked: true },
    5,
  );

  it("人數變少時門檻最多到全部的人，不會擋住儲存", () => {
    expect(validateSignalDraft("散會", 3, [locked])).toBeNull();
    expect(buildEditQuestionPayload(locked, 3)).toEqual({
      id: Q,
      text: "續攤嗎",
      requiredVotes: 3,
    });
  });

  it("沒人投過的題目，人數變少時門檻也降到全部的人，新加的題目照舊提醒", () => {
    const open = { ...locked, locked: false };
    expect(validateSignalDraft("散會", 3, [open])).toBeNull();
    expect(buildEditQuestionPayload(open, 3)).toMatchObject({ requiredVotes: 3 });
    const added = { ...open, id: "q-2" };
    expect(validateSignalDraft("散會", 3, [added])).not.toBeNull();
  });

  it("新加的題目不帶 id", () => {
    const added = { ...createDraftQuestion("q-2"), text: "走嗎" };
    expect(buildEditQuestionPayload(added, 5)).not.toHaveProperty("id");
  });
});

function paid(record: BillDataRecord, ...ids: string[]): BillDataRecord {
  return {
    ...record,
    members: record.members.map((member) => ({
      ...member,
      paidAt: ids.includes(member.id) ? PAID_AT : null,
    })),
  };
}

describe("findRepayMembers", () => {
  const edit = (change: (data: ReturnType<typeof base>) => void = () => {}) => {
    const data = base();
    change(data);
    return data;
  };
  const base = () => ({
    serviceFeePct: 0,
    payerIndex: 0 as number | null,
    members: [
      { id: A, name: "甲" },
      { id: B, name: "乙" },
      { id: C, name: "丙" },
    ] as Array<{ id?: string; name: string }>,
    items: [
      { id: SOUP, name: "鍋底", price: 100, splitMode: "equal" as const, weights: [1, 1, 1], claimable: false, quantity: 1 },
      { id: BEER, name: "啤酒", price: 120, splitMode: "ratio" as const, weights: [0, 2, 0], claimable: true, quantity: 6 },
    ],
  });
  const names = (record: BillDataRecord, data: ReturnType<typeof base>) =>
    findRepayMembers(record, data).map((member) => member.name);

  it("金額沒變就不用重新收款", () => {
    const record = paid(makeBill(), B, C);
    expect(names(record, edit())).toEqual([]);
    expect(names(record, edit((data) => { data.members[1].name = "小乙"; }))).toEqual([]);
  });

  it("只列出已收到而且金額變了的人", () => {
    const more = edit((data) => { data.items[1].price = 240; });
    expect(names(paid(makeBill(), B, C), more)).toEqual(["乙"]);
    expect(names(paid(makeBill(), C), more)).toEqual([]);
  });

  it("換付款人時，錢之前付給別人，都要重新收", () => {
    const changed = edit((data) => { data.payerIndex = 1; });
    expect(names(paid(makeBill(), C), changed)).toEqual(["丙"]);
  });

  it("被刪掉或改成付款人的也算", () => {
    const record = paid(makeBill(), C);
    expect(
      names(record, edit((data) => {
        data.members.pop();
        data.items.forEach((item) => item.weights.pop());
      })),
    ).toEqual(["丙"]);
    expect(names(record, edit((data) => { data.payerIndex = 2; }))).toEqual(["丙"]);
  });
});

describe("認領的品項改回自己分", () => {
  const close = (draft: ReturnType<typeof makeDraft>) =>
    setBillItemsClaimable(draft, new Set([BEER]), false);
  const claimMore = () => {
    const latest = makeBill();
    latest.shares = latest.shares.map((share) =>
      share.itemId === BEER && share.memberId === C ? { ...share, weight: 3 } : share,
    );
    return latest;
  };

  it("存之前又有人認領，就不能用舊的分法存", () => {
    const payload = editRoomBodySchema.parse(buildEditBillRoomPayload(close(makeDraft())));
    if (payload.type !== "bill") throw new Error("not a bill");
    expect(payload.items[1].seenClaims).toEqual([0, 2, 0]);
    expect(hasStaleSplit(makeBill(), payload.items, payload.members)).toBe(false);
    expect(hasStaleSplit(claimMore(), payload.items, payload.members)).toBe(true);
  });

  it("換成最新的之後照新的認領再分一次", () => {
    const room = makeRoom(claimMore());
    const refreshed = refreshBillDraft(close(makeDraft()), room, room.bill);
    expect(refreshed?.items[1].weights).toEqual({ [A]: 1, [B]: 2, [C]: 3 });
  });

  it.each([
    ["用選人重新分", () => splitItemsBetween(makeDraft(), new Set([BEER]), { [A]: true, [B]: true, [C]: true }, true)],
    ["改回自己分再逐人改", () => [A, B, C].reduce((draft, member) => setItemCount(draft, BEER, member, 1), close(makeDraft()))],
  ])("房主%s之後又有人認領，留著房主的分法，也存得進去", (_label, split) => {
    const room = makeRoom(claimMore());
    const refreshed = refreshBillDraft(split(), room, room.bill)!;
    expect(refreshed.items[1].weights).toEqual({ [A]: 1, [B]: 1, [C]: 1 });
    const payload = editRoomBodySchema.parse(buildEditBillRoomPayload(split()));
    if (payload.type !== "bill") throw new Error("not a bill");
    expect(hasStaleSplit(claimMore(), payload.items, payload.members)).toBe(false);
    // 又改成讓大家認領，沒改過的人仍然存最新的
    const reopened = setBillItemsClaimable(refreshed, new Set([BEER]), true);
    expect(buildEditBillRoomPayload(reopened)).toMatchObject({
      items: [{}, { weights: [0, 2, 3], keepClaims: [0, 1, 2] }],
    });
  });

  it("改回自己分之後，唯一認領的人取消了，全部算付款人的", () => {
    const latest = makeBill();
    latest.shares = latest.shares.map((share) =>
      share.itemId === BEER ? { ...share, weight: 0 } : share,
    );
    const room = makeRoom(latest);
    const refreshed = refreshBillDraft(close(makeDraft()), room, room.bill)!;
    expect(refreshed.items[1].weights).toEqual({ [A]: 6, [B]: 0, [C]: 0 });
    for (const member of room.bill.members) {
      expect(calculateBillDraftSummary(refreshed)?.memberTotals[member.id]).toBe(member.amount);
    }
  });

  it("草稿裡刪掉的人又認領，不會算進來", () => {
    const room = makeRoom(claimMore());
    const refreshed = refreshBillDraft(removeBillMemberDraft(makeDraft(), C), room, room.bill);
    expect(refreshed?.items[1].claims).toEqual({ [A]: 0, [B]: 2 });
  });
});

describe("fillKeptClaims", () => {
  const item = { id: BEER, name: "啤酒", price: 120, splitMode: "ratio" as const, claimable: true, quantity: 6 };
  const members = [{ id: A, name: "甲" }, { id: B, name: "乙" }, { name: "丁" }];

  it("房主沒改過的人用現在存的個數，改過的和新加的人照房主送來的", () => {
    const filled = fillKeptClaims(makeBill(), [{ ...item, weights: [3, 0, 1], keepClaims: [1] }], members);
    expect(filled[0].weights).toEqual([3, 2, 1]);
  });

  it("原本不能認領的品項沒有認領可以留，照房主先填的", () => {
    const filled = fillKeptClaims(
      makeBill(),
      [{ ...item, id: SOUP, weights: [0, 2, 0], keepClaims: [0, 1] }],
      members,
    );
    expect(filled[0].weights).toEqual([0, 2, 0]);
  });
});

describe("lib/db/edit", () => {
  const input = {
    fingerprint: "abc",
    name: "火鍋",
    expectedTotal: 2,
    serviceFeePct: 0,
    paymentBankCode: null,
    paymentAccount: null,
    members: [{ id: A, name: "甲" }, { name: "丁", roundUp: true }],
    payerIndex: 0,
    items: [],
    questions: [{ id: Q, text: "續攤嗎", requiredVotes: 2 }],
    unpaidMemberIds: [B],
  };

  it("把內容和指紋交給 update_room", async () => {
    const rpc = vi.fn(async () => ({ data: "ok", error: null }));
    const db = createEditDb({ rpc } as unknown as SupabaseClient);
    expect(await db.updateRoom("room", input)).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith(
      "update_room",
      expect.objectContaining({
        p_fingerprint: "abc",
        p_members: [
          { id: A, name: "甲", round_up: false },
          { id: null, name: "丁", round_up: true },
        ],
        p_unpaid_ids: [B],
      }),
    );
  });

  it.each(["stale", "room_closed", "too_many_votes", "question_locked", "not_found"])(
    "資料庫回 %s 時照樣回報",
    async (reason) => {
      const rpc = vi.fn(async () => ({ data: reason, error: null }));
      const db = createEditDb({ rpc } as unknown as SupabaseClient);
      expect(await db.updateRoom("room", input)).toEqual({ ok: false, reason });
    },
  );
});

describe("editRoomBodySchema", () => {
  const body = { type: "signal", version: "v1", name: "散會", expectedTotal: 3, questions: [{ text: "走嗎", requiredVotes: 2 }] };

  it("規則和建房一樣，多收 id 和 unpaidMemberIds", () => {
    expect(editRoomBodySchema.safeParse(body)).toMatchObject({ success: true, data: { unpaidMemberIds: [] } });
    expect(editRoomBodySchema.safeParse({ ...body, questions: [{ ...body.questions[0], id: Q }] }).success).toBe(true);
    expect(editRoomBodySchema.safeParse({ ...body, questions: [{ ...body.questions[0], id: "q-1" }] }).success).toBe(false);
    expect(editRoomBodySchema.safeParse({ ...body, questions: [] }).success).toBe(false);
    expect(editRoomBodySchema.safeParse({ ...body, name: " " }).success).toBe(false);
  });
});

it("編輯頁的路徑帶著房主金鑰", () => {
  expect(editPath("TSTXYZ", "a b", "bill-items")).toBe("/manage/TSTXYZ/edit?k=a%20b&step=bill-items");
});
