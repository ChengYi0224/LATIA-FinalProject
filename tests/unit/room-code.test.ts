import { describe, expect, it } from "vitest";
import {
  ROOM_CODE_ALPHABET,
  isValidRoomCode,
  normalizeRoomCode,
} from "@/lib/rooms/code";

describe("房間代碼", () => {
  it("轉大寫並去掉空白", () => {
    expect(normalizeRoomCode(" k7m 2qx ")).toBe("K7M2QX");
  });

  it("合法代碼通過", () => {
    expect(isValidRoomCode("K7M2QX")).toBe(true);
  });

  it("太短、太長、含容易混淆的字都不合法", () => {
    expect(isValidRoomCode("K7M2Q")).toBe(false);
    expect(isValidRoomCode("K7M2QXA")).toBe(false);
    for (const c of ["I", "L", "O", "0", "1"]) {
      expect(isValidRoomCode(`K7M2Q${c}`)).toBe(false);
    }
  });

  it("字母表沒有容易混淆的字", () => {
    expect(ROOM_CODE_ALPHABET).not.toMatch(/[ILO01]/);
  });
});
