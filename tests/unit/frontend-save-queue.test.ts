import { describe, expect, it, vi } from "vitest";
import { createSaveQueue } from "@/components/client/save-queue";

describe("同一筆連改好幾次", () => {
  it("一次只送一個，前一次存完才送最後改的那次", async () => {
    const queue = createSaveQueue<string>();
    let finish: () => void = () => {};
    const send = vi.fn(async (value: string) => {
      if (send.mock.calls.length === 1) {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
      }
      return { ok: true as const, status: 200, data: value };
    });

    const first = queue.save("m-1", "小花", send);
    expect(await queue.save("m-1", "小草", send)).toBeNull();
    expect(await queue.save("m-1", "花花", send)).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
    finish();

    expect(await first).toEqual({ ok: true, status: 200, data: "花花" });
    expect(send.mock.calls.map(([value]) => value)).toEqual(["小花", "花花"]);
  });

  it("前一次失敗，後面又改過時，接著送最後那次", async () => {
    const queue = createSaveQueue<string>();
    let finishFirst: () => void = () => {};
    const failed = { ok: false as const, status: 409, error: "duplicate_name", message: "換一個名字" };
    const send = vi.fn(async (value: string) => {
      if (send.mock.calls.length === 1) {
        await new Promise<void>((resolve) => {
          finishFirst = resolve;
        });
        return failed;
      }
      return { ok: true as const, status: 200, data: value };
    });

    const first = queue.save("m-1", "小撞", send);
    expect(await queue.save("m-1", "小花", send)).toBeNull();
    expect(await queue.save("m-1", "花花", send)).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
    finishFirst();

    expect(await first).toEqual({ ok: true, status: 200, data: "花花" });
    expect(send.mock.calls.map(([value]) => value)).toEqual(["小撞", "花花"]);
  });

  it("前一次失敗，後面沒有再改過就直接回傳錯誤", async () => {
    const queue = createSaveQueue<string>();
    const failed = { ok: false as const, status: 409, error: "duplicate_name", message: "換一個名字" };
    const send = vi.fn(async () => failed);

    expect(await queue.save("m-1", "小撞", send)).toEqual(failed);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("不同筆各存各的，失敗之後可以再存", async () => {
    const queue = createSaveQueue<string>();
    const failed = { ok: false as const, status: 0, error: "network_error", message: "連不上網路" };
    expect(await queue.save("m-1", "小花", async () => failed)).toEqual(failed);
    const send = vi.fn(async (value: string) => ({ ok: true as const, status: 200, data: value }));
    await Promise.all([queue.save("m-1", "小花", send), queue.save("m-2", "小草", send)]);
    expect(send).toHaveBeenCalledTimes(2);
  });
});
