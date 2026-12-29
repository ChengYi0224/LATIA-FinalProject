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

  it("帶入收據上的數量，看不懂的數量當成沒寫", () => {
    const quantities = [6, 0, 1.5, 100, "2"];
    const res = parseReceiptInput(
      JSON.stringify(quantities.map((quantity) => ({ name: "啤酒", price: 240, quantity }))),
    );
    expect(res.ok && res.items.map((item) => item.quantity)).toEqual([
      6,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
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

  it("支援總額超過單品項上限 100000 的合法大額收據", () => {
    const jsonRes = parseReceiptInput(
      JSON.stringify({
        items: [
          { name: "包場主餐", price: 80000 },
          { name: "酒水", price: 50000 },
        ],
        total: 130000,
      }),
    );
    expect(jsonRes).toEqual({
      ok: true,
      format: "json",
      items: [
        { name: "包場主餐", price: 80000 },
        { name: "酒水", price: 50000 },
      ],
      itemsTotal: 130000,
      receiptTotal: 130000,
      totalMismatch: false,
    });

    const csvRes = parseReceiptInput("包場主餐,80000\n酒水,50000\n總計,130000\n");
    expect(csvRes.ok).toBe(true);
    if (csvRes.ok) {
      expect(csvRes.receiptTotal).toBe(130000);
      expect(csvRes.totalMismatch).toBe(false);
    }
  });

  it("CSV 第三欄是數量，價格寫成 1,200 不會被當成數量", () => {
    const res = parseReceiptInput("品項,價格,數量\n啤酒,240,6\n鍋底,300,\n總計,540,\n");
    expect(res).toMatchObject({
      ok: true,
      receiptTotal: 540,
      items: [{ name: "啤酒", price: 240, quantity: 6 }, { name: "鍋底", price: 300 }],
    });
    for (const price of ["1,200", "1,050"]) {
      expect(parseReceiptInput(`合菜,${price}\n`)).toMatchObject({ ok: false, line: 1 });
    }
  });

  it("擋下 CSV 關引號後接亂碼、重複總計列，保留原始錯誤行號，並相容 [ 開頭品名", () => {
    expect(parseReceiptInput('"起司三明治"亂碼,120')).toMatchObject({
      ok: false,
      error: "invalid_format",
      line: 1,
    });

    expect(parseReceiptInput("拉麵,200\n合計,200\n總計,300")).toMatchObject({
      ok: false,
      error: "invalid_total",
      line: 3,
    });

    expect(parseReceiptInput("\n\n品項,價格\n拉麵,abc")).toMatchObject({
      ok: false,
      error: "invalid_item",
      line: 4,
    });

    expect(parseReceiptInput("[特價]起司拉麵,220\n紅茶,30")).toEqual({
      ok: true,
      format: "csv",
      items: [
        { name: "[特價]起司拉麵", price: 220 },
        { name: "紅茶", price: 30 },
      ],
      itemsTotal: 250,
      receiptTotal: null,
      totalMismatch: false,
    });
  });

  describe("直接貼上 AI 的整段回覆", () => {
    const json = '{"items":[{"name":"滷味","price":250},{"name":"啤酒","price":360}],"total":610}';

    it.each([
      ["包在三個反引號裡", "```json\n" + json + "\n```"],
      ["前後有說明文字", "好的，這是整理結果：\n\n```json\n" + json + "\n```\n需要再調整嗎？"],
      ["有說明文字但沒有反引號", "好的，這是整理結果：\n" + json + "\n以上。"],
      ["反引號加彎引號", "```\n" + json.replace(/"/g, "\u201C") + "\n```"],
    ])("%s", (_name, text) => {
      const result = parseReceiptInput(text);
      expect(result.ok && result.items.map((item) => item.price)).toEqual([250, 360]);
      expect(result.ok && result.receiptTotal).toBe(610);
    });

    it("反引號裡的 CSV 也讀得懂", () => {
      const result = parseReceiptInput("這是結果\n```csv\nname,price\n滷味,250\n```");
      expect(result.ok && result.items).toEqual([{ name: "滷味", price: 250 }]);
    });

    it("JSON 有錯時不會說成 CSV 錯誤", () => {
      const result = parseReceiptInput('```json\n{"items":[{"name":"滷味",}]}\n```');
      expect(result).toMatchObject({ ok: false, message: "JSON 格式錯誤" });
    });

    it("CSV 有錯時，行號跟貼上的內容一致", () => {
      const result = parseReceiptInput("這是結果\n```csv\n滷味,250\n啤酒,abc\n```");
      expect(result).toMatchObject({ ok: false, line: 4 });
    });
  });

  describe("彎引號", () => {
    it("整段用彎引號的 JSON 換成直引號後解析", () => {
      const res = parseReceiptInput('{”items“:[{”name“:”白蝦“,”price“:599},{”name“:”奶茶“,”price“:155}],”total“:754}');
      expect(res).toEqual({
        ok: true,
        format: "json",
        items: [
          { name: "白蝦", price: 599 },
          { name: "奶茶", price: 155 },
        ],
        itemsTotal: 754,
        receiptTotal: 754,
        totalMismatch: false,
      });
    });

    it("品名裡的彎引號在直引號 JSON 中保留原樣", () => {
      const res = parseReceiptInput('{"items":[{"name":"“特級”醬油","price":120}]}');
      expect(res.ok && res.items[0].name).toBe("“特級”醬油");
    });

    it("換了直引號還是錯，回報原本的錯誤", () => {
      const res = parseReceiptInput('{”items“:[{”name“:”白蝦“,”price“:-1}]}');
      expect(res.ok).toBe(false);
    });
  });
});
