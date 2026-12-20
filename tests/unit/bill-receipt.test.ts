import { describe, expect, it } from "vitest";
import { parseReceiptInput } from "@/lib/bill/receipt";

describe("收據匯入解析與驗證", () => {
  it("解析正確 JSON 物件與陣列格式", () => {
    const objRes = parseReceiptInput(
      JSON.stringify({
        items: [
          { name: "火鍋", price: 600 },
          { name: "飲料", price: 180 },
        ],
        total: 780,
      }),
    );
    expect(objRes).toEqual({
      ok: true,
      format: "json",
      items: [
        { name: "火鍋", price: 600 },
        { name: "飲料", price: 180 },
      ],
      itemsTotal: 780,
      receiptTotal: 780,
      totalMismatch: false,
    });

    const arrRes = parseReceiptInput(
      JSON.stringify([{ name: " 拉麵 ", price: 240 }]),
    );
    expect(arrRes).toEqual({
      ok: true,
      format: "json",
      items: [{ name: "拉麵", price: 240 }],
      itemsTotal: 240,
      receiptTotal: null,
      totalMismatch: false,
    });
  });

  it("品項加總與收據總額不同時標記 totalMismatch", () => {
    const res = parseReceiptInput(
      JSON.stringify({
        items: [
          { name: "火鍋", price: 600 },
          { name: "飲料", price: 180 },
        ],
        total: 900,
      }),
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.itemsTotal).toBe(780);
      expect(res.receiptTotal).toBe(900);
      expect(res.totalMismatch).toBe(true);
    }
  });

  it("解析 CSV（含 BOM、標題列、雙引號逗號、總計列）", () => {
    const csv = '\uFEFF品項,價格\n"起司,火腿三明治",120\n紅茶,30\n總計,200\n';
    const res = parseReceiptInput(csv);
    expect(res).toEqual({
      ok: true,
      format: "csv",
      items: [
        { name: "起司,火腿三明治", price: 120 },
        { name: "紅茶", price: 30 },
      ],
      itemsTotal: 150,
      receiptTotal: 200,
      totalMismatch: true,
    });
  });

  it("擋下空內容、壞格式、小數或負價格、過長品名、超過上限價格", () => {
    expect(parseReceiptInput("   ")).toMatchObject({ ok: false, error: "empty" });
    expect(parseReceiptInput("{bad json")).toMatchObject({
      ok: false,
      error: "invalid_format",
    });
    expect(parseReceiptInput("亂打的文字")).toMatchObject({
      ok: false,
      error: "invalid_format",
    });
    expect(
      parseReceiptInput(JSON.stringify({ items: [{ name: "菜", price: 12.5 }] })),
    ).toMatchObject({ ok: false, error: "invalid_item" });
    expect(
      parseReceiptInput(JSON.stringify({ items: [{ name: "菜", price: -5 }] })),
    ).toMatchObject({ ok: false, error: "invalid_item" });
    expect(
      parseReceiptInput(
        JSON.stringify({ items: [{ name: "菜", price: 100001 }] }),
      ),
    ).toMatchObject({ ok: false, error: "invalid_item" });
    expect(
      parseReceiptInput(
        JSON.stringify({ items: [{ name: "字".repeat(41), price: 100 }] }),
      ),
    ).toMatchObject({ ok: false, error: "invalid_item" });
    expect(parseReceiptInput("name,price\n")).toMatchObject({
      ok: false,
      error: "empty",
    });
    expect(parseReceiptInput('"未閉合引號,100')).toMatchObject({
      ok: false,
      error: "invalid_format",
    });
    expect(parseReceiptInput("鍋,100\n總計,abc")).toMatchObject({
      ok: false,
      error: "invalid_total",
    });
  });
});
