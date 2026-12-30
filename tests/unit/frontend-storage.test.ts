import { describe, expect, it } from "vitest";
import {
  addBillMemberDraft,
  createBillItemDraft,
  createDefaultBillDraft,
} from "@/components/client/bill-form";
import {
  clearBillDraft,
  clearRecentRooms,
  clearSelectedMember,
  generateVoteToken,
  getOrCreateVoteToken,
  pushRecentRoom,
  readBillDraft,
  readOwnerKey,
  readRecentRooms,
  readRoomType,
  readSavedPayments,
  readSelectedMember,
  readVoteToken,
  removeRecentRoom,
  removeSavedPayment,
  saveBillDraft,
  saveOwnerKey,
  savePayment,
  saveRoomType,
  saveSelectedMember,
  type StorageLike,
} from "@/components/client/storage";
import { isValidVoteToken } from "@/lib/validation/vote";

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function createThrowingStorage(): StorageLike {
  return {
    getItem: () => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("quota");
    },
    removeItem: () => {
      throw new Error("denied");
    },
  };
}

describe("前端 localStorage 工具", () => {
  it("產生符合後端格式的隨機投票代號", () => {
    const first = generateVoteToken();
    const second = generateVoteToken();
    expect(isValidVoteToken(first)).toBe(true);
    expect(isValidVoteToken(second)).toBe(true);
    expect(first).not.toBe(second);
  });

  it("同一房間重複讀取投票代號會回傳同一個值，並支援正規化代碼", () => {
    const storage = createMemoryStorage();
    const token = getOrCreateVoteToken(" k7m 2qx ", storage);
    expect(readVoteToken("K7M2QX", storage)).toBe(token);
    expect(getOrCreateVoteToken("k7m2qx", storage)).toBe(token);
  });

  it("既有投票代號格式不合法時會重新產生", () => {
    const storage = createMemoryStorage();
    storage.setItem("signal:vote-token:K7M2QX", "short");
    expect(readVoteToken("K7M2QX", storage)).toBeNull();
    const regenerated = getOrCreateVoteToken("K7M2QX", storage);
    expect(isValidVoteToken(regenerated)).toBe(true);
  });

  it("自己開的房間不會被之後逛過的房間擠掉", () => {
    const storage = createMemoryStorage();
    saveOwnerKey("K7M2QX", "owner-secret-1", storage);
    for (const code of ["K7M2QX", "A2B3C4", "B2C3D4", "C2D3E4", "D2E3F4", "E2F3G4", "F2G3H4"]) {
      pushRecentRoom(code, storage);
    }
    expect(readRecentRooms(storage)).toEqual([
      "F2G3H4", "E2F3G4", "D2E3F4", "C2D3E4", "B2C3D4", "K7M2QX",
    ]);

    removeRecentRoom("k7m2qx", storage);
    expect(readRecentRooms(storage)).not.toContain("K7M2QX");
  });

  it("收款帳號最近用的在前、最多 3 筆、重複的不多記，可以逐筆刪除", () => {
    const storage = createMemoryStorage();
    const [a, b, c, d] = ["1111", "2222", "3333", "4444"].map((account) => ({
      bankCode: "822",
      account,
    }));
    for (const item of [a, b, c, a, d]) {
      savePayment(item, storage);
    }
    expect(readSavedPayments(storage)).toEqual([d, a, c]);
    expect(removeSavedPayment(a, storage)).toEqual([d, c]);
    expect(readSavedPayments(storage)).toEqual([d, c]);
  });

  it("收款帳號的紀錄壞掉或無法存取時當作沒有", () => {
    const storage = createMemoryStorage();
    storage.setItem(
      "signal:payments",
      JSON.stringify([null, { bankCode: 822, account: "1234" }, { bankCode: "82", account: "1234" }]),
    );
    expect(readSavedPayments(storage)).toEqual([]);
    storage.setItem("signal:payments", "{");
    expect(readSavedPayments(storage)).toEqual([]);
    const denied = createThrowingStorage();
    expect(() => savePayment({ bankCode: "822", account: "1234" }, denied)).not.toThrow();
    expect(readSavedPayments(denied)).toEqual([]);
  });

  it("可儲存與讀取房主金鑰，並忽略不合法代碼或空白金鑰", () => {
    const storage = createMemoryStorage();
    saveOwnerKey(" k7m2qx ", " owner-secret-1 ", storage);
    expect(readOwnerKey("K7M2QX", storage)).toBe("owner-secret-1");

    saveOwnerKey("bad", "secret", storage);
    expect(readOwnerKey("bad", storage)).toBeNull();

    saveOwnerKey("P4T9RB", "   ", storage);
    expect(readOwnerKey("P4T9RB", storage)).toBeNull();
  });

  it("可儲存與讀取房間類型，並忽略不合法代碼或無效類型", () => {
    const storage = createMemoryStorage();
    saveRoomType(" trpaaa ", "trip", storage);
    expect(readRoomType("TRPAAA", storage)).toBe("trip");

    saveRoomType("bad", "trip", storage);
    expect(readRoomType("bad", storage)).toBeNull();

    storage.setItem("signal:room-type:K7M2QX", "unknown");
    expect(readRoomType("K7M2QX", storage)).toBeNull();
  });

  it("可儲存、讀取與清除分帳房間的選定身分", () => {
    const storage = createMemoryStorage();
    saveSelectedMember(" k7m2qx ", "member-1", storage);
    expect(readSelectedMember("K7M2QX", storage)).toBe("member-1");

    saveSelectedMember("K7M2QX", "member-2", storage);
    expect(readSelectedMember("K7M2QX", storage)).toBe("member-2");

    clearSelectedMember(" k7m 2qx ", storage);
    expect(readSelectedMember("K7M2QX", storage)).toBeNull();

    saveSelectedMember("bad", "member-1", storage);
    expect(readSelectedMember("bad", storage)).toBeNull();
  });

  it("最近造訪房間會去重、正規化、保留最新 5 筆並可清除", () => {
    const storage = createMemoryStorage();
    const codes = ["k7m2qx", "p4t9rb", "a2b3c4", "d5e6f7", "g8h9j2", "m3n4p5"];
    for (const code of codes) {
      pushRecentRoom(code, storage);
    }
    expect(readRecentRooms(storage)).toEqual([
      "M3N4P5",
      "G8H9J2",
      "D5E6F7",
      "A2B3C4",
      "P4T9RB",
    ]);

    pushRecentRoom(" d5e 6f7 ", storage);
    expect(readRecentRooms(storage)[0]).toBe("D5E6F7");
    expect(readRecentRooms(storage)).toHaveLength(5);

    clearRecentRooms(storage);
    expect(readRecentRooms(storage)).toEqual([]);
  });

  it("儲存資料損毀或被阻擋時不會拋出例外", () => {
    const corrupted = createMemoryStorage();
    corrupted.setItem("signal:recent-rooms", "{not-json");
    expect(readRecentRooms(corrupted)).toEqual([]);

    const throwing = createThrowingStorage();
    expect(readRecentRooms(throwing)).toEqual([]);
    expect(readVoteToken("K7M2QX", throwing)).toBeNull();
    expect(() => saveOwnerKey("K7M2QX", "secret", throwing)).not.toThrow();
    expect(() => clearRecentRooms(throwing)).not.toThrow();
    expect(isValidVoteToken(getOrCreateVoteToken("K7M2QX", throwing))).toBe(true);
  });

  it("分帳建房草稿可暫存、還原、清除，資料損毀或被阻擋時不拋出例外", () => {
    const storage = createMemoryStorage();
    let draft = createDefaultBillDraft();
    draft.name = "週五聚餐";
    draft = addBillMemberDraft(draft, "bm-1", "小明");
    draft = addBillMemberDraft(draft, "bm-2", "小華");
    draft = {
      ...draft,
      items: [createBillItemDraft("bi-1", "拉麵", 250, draft.members)],
      serviceFeeEnabled: true,
      serviceFeeText: "10",
      signalEnabled: true,
      paymentEnabled: true,
      bankCode: "822",
      account: "0123456789",
      receiptTotal: 250,
    };

    saveBillDraft(draft, storage);
    expect(readBillDraft(storage)).toEqual(draft);

    clearBillDraft(storage);
    expect(readBillDraft(storage)).toBeNull();

    storage.setItem("signal:bill-draft", "{broken");
    expect(readBillDraft(storage)).toBeNull();

    const throwing = createThrowingStorage();
    expect(() => saveBillDraft(draft, throwing)).not.toThrow();
    expect(readBillDraft(throwing)).toBeNull();
    expect(() => clearBillDraft(throwing)).not.toThrow();
  });
});
