import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashOwnerKey } from "@/lib/vote/crypto";

const { mockGetRoomByCode } = vi.hoisted(() => ({
  mockGetRoomByCode: vi.fn(),
}));

vi.mock("@/lib/db/vote", () => ({
  getRoomByCode: mockGetRoomByCode,
}));

import { proxy } from "@/proxy";

const VALID_CODE = "K7M2QX";
const VALID_OWNER_KEY = "owner-key-secret-value";
const VALID_OWNER_HASH = hashOwnerKey(VALID_OWNER_KEY);

function makeRoom(ownerKeyHash = VALID_OWNER_HASH) {
  return {
    id: "room-1",
    code: VALID_CODE,
    name: "週五聚餐",
    type: "bill" as const,
    status: "open" as const,
    ownerKeyHash,
  };
}

function makeRequest(pathWithQuery: string): NextRequest {
  return new NextRequest(`http://localhost:3000${pathWithQuery}`);
}

describe("房主頁 proxy 金鑰檢查", () => {
  beforeEach(() => {
    mockGetRoomByCode.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("沒帶房主金鑰時 rewrite 到回傳 403 的沒有權限頁", async () => {
    const res = await proxy(makeRequest(`/manage/${VALID_CODE}`));

    expect(res.headers.get("x-middleware-rewrite")).toBe(
      "http://localhost:3000/manage/forbidden",
    );
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    expect(mockGetRoomByCode).not.toHaveBeenCalled();
  });

  it("房主金鑰為空白時 rewrite 到沒有權限頁", async () => {
    const res = await proxy(makeRequest(`/manage/${VALID_CODE}?k=%20%20`));

    expect(res.headers.get("x-middleware-rewrite")).toBe(
      "http://localhost:3000/manage/forbidden",
    );
    expect(mockGetRoomByCode).not.toHaveBeenCalled();
  });

  it("房主金鑰錯誤時 rewrite 到沒有權限頁且不帶金鑰", async () => {
    mockGetRoomByCode.mockResolvedValue({ ok: true, room: makeRoom() });

    const res = await proxy(makeRequest(`/manage/${VALID_CODE}?k=wrong-key`));

    expect(mockGetRoomByCode).toHaveBeenCalledWith(VALID_CODE);
    expect(res.headers.get("x-middleware-rewrite")).toBe(
      "http://localhost:3000/manage/forbidden",
    );
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
  });

  it("房主金鑰正確時放行，代碼自動轉大寫並去掉空白", async () => {
    mockGetRoomByCode.mockResolvedValue({ ok: true, room: makeRoom() });

    const res = await proxy(
      makeRequest(`/manage/k7m%202qx?k=${VALID_OWNER_KEY}`),
    );

    expect(mockGetRoomByCode).toHaveBeenCalledWith(VALID_CODE);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-next")).toBe("1");
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("編輯頁也要檢查金鑰", async () => {
    mockGetRoomByCode.mockResolvedValue({ ok: true, room: makeRoom() });

    const allowed = await proxy(
      makeRequest(`/manage/${VALID_CODE}/edit?k=${VALID_OWNER_KEY}`),
    );
    expect(mockGetRoomByCode).toHaveBeenCalledWith(VALID_CODE);
    expect(allowed.headers.get("x-middleware-next")).toBe("1");

    const denied = await proxy(makeRequest(`/manage/${VALID_CODE}/edit?k=wrong-key`));
    expect(denied.headers.get("x-middleware-rewrite")).toBe(
      "http://localhost:3000/manage/forbidden",
    );
  });

  it("房間不存在且有帶金鑰時放行交由頁面顯示找不到房間", async () => {
    mockGetRoomByCode.mockResolvedValue({ ok: true, room: null });

    const res = await proxy(
      makeRequest(`/manage/${VALID_CODE}?k=${VALID_OWNER_KEY}`),
    );

    expect(mockGetRoomByCode).toHaveBeenCalledWith(VALID_CODE);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-next")).toBe("1");
  });

  it("房間代碼格式不合法且有帶金鑰時放行，不查資料庫", async () => {
    const res = await proxy(makeRequest("/manage/bad?k=some-key"));

    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-next")).toBe("1");
    expect(mockGetRoomByCode).not.toHaveBeenCalled();
  });

  it("資料庫查詢失敗或拋出例外時放行，不誤回 403", async () => {
    mockGetRoomByCode.mockResolvedValueOnce({
      ok: false,
      reason: "internal_error",
    });
    const resError = await proxy(
      makeRequest(`/manage/${VALID_CODE}?k=${VALID_OWNER_KEY}`),
    );
    expect(resError.status).toBe(200);
    expect(resError.headers.get("x-middleware-next")).toBe("1");

    mockGetRoomByCode.mockRejectedValueOnce(new Error("missing env"));
    const resThrow = await proxy(
      makeRequest(`/manage/${VALID_CODE}?k=${VALID_OWNER_KEY}`),
    );
    expect(resThrow.status).toBe(200);
    expect(resThrow.headers.get("x-middleware-next")).toBe("1");
  });

  it("直接存取 /manage/forbidden 時放行不重複 rewrite", async () => {
    const res = await proxy(makeRequest("/manage/forbidden"));

    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-next")).toBe("1");
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    expect(mockGetRoomByCode).not.toHaveBeenCalled();
  });

  it("不影響 /admin 未登入導向登入頁", async () => {
    const res = await proxy(makeRequest("/admin"));

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost:3000/admin/login");
  });
});
