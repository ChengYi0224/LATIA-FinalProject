import { describe, expect, it } from "vitest";
import { createLoadGuard } from "@/components/client/load-guard";

describe("舊的查詢結果不能蓋掉畫面", () => {
  it("比較早送出的查詢比較晚回來時丟掉", () => {
    const guard = createLoadGuard();
    const first = guard.startLoad();
    const second = guard.startLoad();
    expect(guard.finishLoad(second)).toBe(true);
    expect(guard.finishLoad(first)).toBe(false);
  });

  it("儲存中，或查詢之後才儲存的，都丟掉", () => {
    const guard = createLoadGuard();
    const before = guard.startLoad();
    guard.startWrite();
    const during = guard.startLoad();
    expect(guard.finishLoad(before)).toBe(false);
    expect(guard.finishLoad(during)).toBe(false);
    guard.finishWrite();
    expect(guard.finishLoad(during)).toBe(false);
    expect(guard.finishLoad(guard.startLoad())).toBe(true);
  });

  it("連續儲存好幾個，最後一個完成才重新查詢", () => {
    const guard = createLoadGuard();
    guard.startWrite();
    guard.startWrite();
    expect(guard.finishWrite()).toBe(false);
    expect(guard.finishLoad(guard.startLoad())).toBe(false);
    expect(guard.finishWrite()).toBe(true);
  });
});
