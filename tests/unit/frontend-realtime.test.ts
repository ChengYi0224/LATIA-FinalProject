import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRefreshLimiter } from "@/components/client/realtime";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("揭曉廣播的重新查詢次數", () => {
  it("第一則立刻查詢，之後連續收到的每秒最多查一次", async () => {
    const run = vi.fn();
    const limiter = createRefreshLimiter(run, 1_000);

    limiter.trigger();
    expect(run).toHaveBeenCalledTimes(1);

    // 3 秒內每 10 毫秒收到一則
    for (let i = 0; i < 300; i += 1) {
      await vi.advanceTimersByTimeAsync(10);
      limiter.trigger();
    }
    expect(run).toHaveBeenCalledTimes(4);
  });

  it("間隔內收到的最後一則不會漏掉", async () => {
    const run = vi.fn();
    const limiter = createRefreshLimiter(run, 1_000);

    limiter.trigger();
    limiter.trigger();
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("上一次查詢還沒回來時，不會再送出新的", async () => {
    const run = vi.fn(() => new Promise<void>((resolve) => setTimeout(resolve, 3_000)));
    const limiter = createRefreshLimiter(run, 1_000);

    limiter.trigger();
    await vi.advanceTimersByTimeAsync(2_500);
    limiter.trigger();
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("離開房間後不再查詢", async () => {
    const run = vi.fn();
    const limiter = createRefreshLimiter(run, 1_000);

    limiter.trigger();
    limiter.trigger();
    limiter.cancel();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
