import {
  ITEM_NAME_MAX_LENGTH,
  ITEM_PRICE_MAX,
  ITEM_PRICE_MIN,
  isItemQuantity,
} from "@/lib/validation/room";

export interface ParsedReceiptItem {
  name: string;
  price: number;
  /** 收據上的數量，沒寫或看不懂時省略。 */
  quantity?: number;
}

export type ParseReceiptResult =
  | {
      ok: true;
      format: "json" | "csv";
      items: ParsedReceiptItem[];
      itemsTotal: number;
      receiptTotal: number | null;
      totalMismatch: boolean;
    }
  | {
      ok: false;
      error: "empty" | "invalid_format" | "invalid_item" | "invalid_total";
      message: string;
      line?: number;
    };

const CSV_HEADER_NAMES = new Set(["name", "item", "品項", "名稱"]);
const CSV_HEADER_PRICES = new Set(["price", "amount", "價格", "金額", "單價"]);
const CSV_HEADER_QUANTITIES = new Set(["quantity", "qty", "數量"]);
const CSV_TOTAL_LABELS = new Set(["total", "總計", "合計", "總額"]);

function parsePriceInteger(raw: unknown, max: number): number | null {
  if (typeof raw === "number") {
    if (!Number.isSafeInteger(raw) || raw < ITEM_PRICE_MIN || raw > max) {
      return null;
    }
    return raw;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!/^[0-9]+$/.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed < ITEM_PRICE_MIN || parsed > max) {
      return null;
    }
    return parsed;
  }
  return null;
}

function parseItemName(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > ITEM_NAME_MAX_LENGTH) {
    return null;
  }
  return trimmed;
}

function buildSuccess(
  format: "json" | "csv",
  items: ParsedReceiptItem[],
  receiptTotal: number | null,
): ParseReceiptResult {
  if (items.length === 0) {
    return {
      ok: false,
      error: "empty",
      message: "收據沒有任何品項",
    };
  }
  const itemsTotal = items.reduce((sum, item) => sum + item.price, 0);
  return {
    ok: true,
    format,
    items,
    itemsTotal,
    receiptTotal,
    totalMismatch: receiptTotal !== null && receiptTotal !== itemsTotal,
  };
}

function parseReceiptJson(text: string): ParseReceiptResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {
      ok: false,
      error: "invalid_format",
      message: "JSON 格式錯誤",
    };
  }

  let rawItems: unknown;
  let receiptTotal: number | null = null;

  if (Array.isArray(parsed)) {
    rawItems = parsed;
  } else if (parsed !== null && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    rawItems = obj.items;
    if (obj.total !== undefined && obj.total !== null) {
      const parsedTotal = parsePriceInteger(obj.total, Number.MAX_SAFE_INTEGER);
      if (parsedTotal === null) {
        return {
          ok: false,
          error: "invalid_total",
          message: "收據總額必須是非負整數",
        };
      }
      receiptTotal = parsedTotal;
    }
  } else {
    return {
      ok: false,
      error: "invalid_format",
      message: "JSON 格式錯誤",
    };
  }

  if (!Array.isArray(rawItems)) {
    return {
      ok: false,
      error: "invalid_format",
      message: "找不到品項陣列",
    };
  }

  const items: ParsedReceiptItem[] = [];
  for (let i = 0; i < rawItems.length; i += 1) {
    const entry = rawItems[i];
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      return {
        ok: false,
        error: "invalid_item",
        message: `第 ${i + 1} 筆品項格式錯誤`,
        line: i + 1,
      };
    }
    const record = entry as Record<string, unknown>;
    const name = parseItemName(record.name);
    const price = parsePriceInteger(record.price, ITEM_PRICE_MAX);
    if (name === null || price === null) {
      return {
        ok: false,
        error: "invalid_item",
        message: `第 ${i + 1} 筆品項名稱或價格不合法`,
        line: i + 1,
      };
    }
    items.push(
      isItemQuantity(record.quantity)
        ? { name, price, quantity: record.quantity }
        : { name, price },
    );
  }

  return buildSuccess("json", items, receiptTotal);
}

function parseCsvLine(line: string): string[] | null {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;
  let closedQuote = false;
  let hasFieldChars = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === "\"") {
        if (line[i + 1] === "\"") {
          current += "\"";
          i += 1;
        } else {
          inQuotes = false;
          closedQuote = true;
        }
      } else {
        current += ch;
      }
      continue;
    }

    if (closedQuote) {
      if (ch === ",") {
        fields.push(current);
        current = "";
        closedQuote = false;
        hasFieldChars = false;
      } else if (ch !== " " && ch !== "\t") {
        return null;
      }
      continue;
    }

    if (ch === "\"") {
      if (hasFieldChars) {
        return null;
      }
      current = "";
      inQuotes = true;
      hasFieldChars = true;
    } else if (ch === ",") {
      fields.push(current);
      current = "";
      hasFieldChars = false;
    } else {
      current += ch;
      if (ch !== " " && ch !== "\t") {
        hasFieldChars = true;
      }
    }
  }

  if (inQuotes) {
    return null;
  }

  fields.push(current);
  return fields;
}

function isCsvHeader(first: string, second: string, third?: string): boolean {
  return (
    CSV_HEADER_NAMES.has(first.trim().toLowerCase()) &&
    CSV_HEADER_PRICES.has(second.trim().toLowerCase()) &&
    (third === undefined || CSV_HEADER_QUANTITIES.has(third.trim().toLowerCase()))
  );
}

function parseReceiptCsv(text: string): ParseReceiptResult {
  const lines = text.split(/\r?\n/);
  const items: ParsedReceiptItem[] = [];
  let receiptTotal: number | null = null;
  let seenContentLine = false;

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    if (rawLine.trim().length === 0) {
      continue;
    }

    const lineNo = i + 1;
    const fields = parseCsvLine(rawLine);
    const rawQuantity = fields?.[2]?.trim();
    const isHeader = Boolean(fields) && !seenContentLine && isCsvHeader(fields![0], fields![1] ?? "", rawQuantity);
    // 價格寫成 1,200 也會多一欄，所以第三欄不是合理的數量就當格式錯誤
    const badQuantity = Boolean(rawQuantity) && !isHeader && !/^[1-9][0-9]?$/.test(rawQuantity!);
    if (!fields || fields.length < 2 || fields.length > 3 || badQuantity) {
      return {
        ok: false,
        error: "invalid_format",
        message: `第 ${lineNo} 行 CSV 格式錯誤`,
        line: lineNo,
      };
    }

    const [rawName, rawPrice] = fields;
    if (isHeader) {
      seenContentLine = true;
      continue;
    }
    seenContentLine = true;

    const trimmedName = rawName.trim();
    if (CSV_TOTAL_LABELS.has(trimmedName.toLowerCase())) {
      if (receiptTotal !== null) {
        return {
          ok: false,
          error: "invalid_total",
          message: `第 ${lineNo} 行有重複的總計列`,
          line: lineNo,
        };
      }
      const parsedTotal = parsePriceInteger(rawPrice, Number.MAX_SAFE_INTEGER);
      if (parsedTotal === null) {
        return {
          ok: false,
          error: "invalid_total",
          message: `第 ${lineNo} 行總計金額不合法`,
          line: lineNo,
        };
      }
      receiptTotal = parsedTotal;
      continue;
    }

    const name = parseItemName(rawName);
    const price = parsePriceInteger(rawPrice, ITEM_PRICE_MAX);
    if (name === null || price === null) {
      return {
        ok: false,
        error: "invalid_item",
        message: `第 ${lineNo} 行品項名稱或價格不合法`,
        line: lineNo,
      };
    }
    items.push(rawQuantity ? { name, price, quantity: Number(rawQuantity) } : { name, price });
  }

  return buildSuccess("csv", items, receiptTotal);
}

const CURLY_DOUBLE_QUOTE = /[\u201C\u201D\u201E\u201F\u2033\uFF02]/;
const CURLY_DOUBLE_QUOTES = new RegExp(CURLY_DOUBLE_QUOTE.source, "g");

const CODE_FENCE = /```[^\n]*\n([\s\S]*?)```/;
const JSON_START = /[{[]\s*["{\u201C\u201D\uFF02]/;

/** 取出 AI 回覆裡的收據內容，去掉反引號和前後的說明文字。沒有可取的就回傳 null。 */
function extractFromReply(raw: string): string | null {
  const fence = CODE_FENCE.exec(raw);
  if (fence) {
    const start = fence.index + fence[0].indexOf("\n") + 1;
    // 前面補空行，錯誤訊息的行號才會跟貼上的內容一致
    return "\n".repeat(raw.slice(0, start).split("\n").length - 1) + fence[1];
  }
  const start = raw.search(JSON_START);
  const end = Math.max(raw.lastIndexOf("}"), raw.lastIndexOf("]"));
  return start >= 0 && end > start ? raw.slice(start, end + 1) : null;
}

/** 解析貼上或上傳的 JSON／CSV 收據文字，僅回傳預覽結果與加總是否不符。 */
export function parseReceiptInput(
  raw: string,
  format?: "json" | "csv",
): ParseReceiptResult {
  const result = parseWithStraightQuotes(raw, format);
  if (result.ok) {
    return result;
  }
  const extracted = extractFromReply(raw);
  return extracted === null ? result : parseWithStraightQuotes(extracted, format);
}

function parseWithStraightQuotes(
  raw: string,
  format?: "json" | "csv",
): ParseReceiptResult {
  const result = parseReceiptAsIs(raw, format);
  if (result.ok || !CURLY_DOUBLE_QUOTE.test(raw)) {
    return result;
  }
  // 手機輸入法常把引號換成彎引號，原文解析失敗時換成直引號再試一次。
  const straightened = parseReceiptAsIs(raw.replace(CURLY_DOUBLE_QUOTES, "\""), format);
  return straightened.ok ? straightened : result;
}

function parseReceiptAsIs(
  raw: string,
  format?: "json" | "csv",
): ParseReceiptResult {
  const withoutBom = raw.replace(/^\uFEFF/, "");
  const trimmed = withoutBom.trim();
  if (trimmed.length === 0) {
    return {
      ok: false,
      error: "empty",
      message: "內容是空的",
    };
  }

  if (format === "json") {
    return parseReceiptJson(trimmed);
  }
  if (format === "csv") {
    return parseReceiptCsv(withoutBom);
  }

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    const jsonResult = parseReceiptJson(trimmed);
    if (jsonResult.ok) {
      return jsonResult;
    }
    const csvResult = parseReceiptCsv(withoutBom);
    if (csvResult.ok) {
      return csvResult;
    }
    return jsonResult;
  }

  return parseReceiptCsv(withoutBom);
}
