import { describe, expect, it } from "vitest";
import { tilt } from "@/components/paper-scene/scene";

const round = (pair: number[]) => pair.map((value) => Math.round(value) + 0);

describe("手機傾斜換算成光影往哪邊偏", () => {
  it("直拿時，左右和前後各自對應", () => {
    expect(round(tilt(45, 0, 0))).toEqual([0, 45]);
    expect(tilt(45, 30, 0)[0]).toBeGreaterThan(15);
    expect(tilt(45, -30, 0)[0]).toBeLessThan(-15);
  });

  it("往左橫拿和往右橫拿，正對著人時都不偏", () => {
    expect(round(tilt(0, -45, 90))).toEqual([0, 45]);
    expect(round(tilt(0, 45, 270))).toEqual([0, 45]);
  });

  it("橫拿到快垂直時，角度正負對調也不會突然換邊", () => {
    const before = tilt(5, -89, 90);
    const after = tilt(-175, 89, 90);
    expect(Math.abs(before[0] - after[0])).toBeLessThan(12);
    expect(Math.abs(before[1] - after[1])).toBeLessThan(3);
  });
});
