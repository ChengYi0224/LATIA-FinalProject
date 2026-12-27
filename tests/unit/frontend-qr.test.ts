import { describe, expect, it } from "vitest";
import { getApiErrorMessage } from "@/components/client/api";
import { generateQrMatrix, qrMatrixToSvgPath } from "@/components/client/qr";

describe("QR code 產生器與錯誤訊息", () => {
  it("產生標準尺寸且包含三個定位標記的 QR 矩陣", () => {
    const matrix = generateQrMatrix("https://example.app/r/K7M2QX");
    expect(matrix.size).toBe(29); // Version 3 (28 bytes -> V2 holds 26, V3 holds 42)
    expect(matrix.modules.length).toBe(matrix.size * matrix.size);

    // Top-left, top-right, bottom-left finder corners must be dark
    const at = (r: number, c: number) => matrix.modules[r * matrix.size + c];
    expect(at(0, 0)).toBe(1);
    expect(at(6, 6)).toBe(1);
    expect(at(3, 3)).toBe(1);
    expect(at(1, 1)).toBe(0);
    expect(at(0, matrix.size - 1)).toBe(1);
    expect(at(matrix.size - 1, 0)).toBe(1);
    // Dark module at (4 * version + 9, 8)
    expect(at(4 * 3 + 9, 8)).toBe(1);

    const path = qrMatrixToSvgPath(matrix, 4);
    expect(path.startsWith("M4,4h1v1h-1z")).toBe(true);
  });

  it("支援較長網址（Version 7+ 含版本資訊區塊）", () => {
    const longUrl = `https://latia-demo.vercel.app/manage/K7M2QX?k=${"a".repeat(88)}`;
    const matrix = generateQrMatrix(longUrl);
    expect(matrix.size).toBeGreaterThanOrEqual(45);
    expect(matrix.modules.length).toBe(matrix.size * matrix.size);
  });

  it("API 錯誤代碼轉為白話訊息", () => {
    expect(getApiErrorMessage("not_enough")).toBe("至少 3 人投票才能揭曉");
    expect(getApiErrorMessage("already_voted")).toBe("這題投過了");
    expect(getApiErrorMessage("room_closed")).toBe("房間已關閉");
    expect(getApiErrorMessage("forbidden")).toBe("沒有權限");
    expect(getApiErrorMessage("unknown_code")).toBe("暫時連不上，晚點再試");
  });
});
