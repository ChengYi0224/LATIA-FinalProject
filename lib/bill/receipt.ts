import {
  ITEM_NAME_MAX_LENGTH,
  ITEM_PRICE_MAX,
  ITEM_PRICE_MIN,
} from "@/lib/validation/room";

export interface ParsedReceiptItem {
  name: string;
  price: number;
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
const CSV_TOTAL_LABELS = new Set(["total", "總計", "合計", "總額"]);

function parsePriceInteger(raw: unknown): number | null {
  if (typeof raw === "number") {
    if (!Number.isInteger(raw) || raw < ITEM_PRICE_MIN || raw > ITEM_PRICE_MAX) {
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
    if (!Number.isSafeInteger(parsed) || parsed < ITEM_PRICE_MIN || parsed > ITEM_PRICE_MAX) {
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
      const parsedTotal = parsePriceInteger(obj.total);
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
    const price = parsePriceInteger(record.price);
    if (name === null || price === null) {
      return {
        ok: false,
        error: "invalid_item",
        message: `第 ${i + 1} 筆品項名稱或價格不合法`,
        line: i + 1,
      };
    }
    items.push({ name, price });
  }

  return buildSuccess("json", items, receiptTotal);
}

function parseCsvLine(line: string): string[] | null {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === "\"") {
        if (line[i + 1] === "\"") {
          current += "\"";
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === "\"") {
      if (current.length > 0) {
        return null;
      }
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(current);
      current = "";
    } else {
      current += ch;
    }
  }

  if (inQuotes) {
    return null;
  }

  fields.push(current);
  return fields;
}

function isCsvHeader(first: string, second: string): boolean {
  return (
    CSV_HEADER_NAMES.has(first.trim().toLowerCase()) &&
    CSV_HEADER_PRICES.has(second.trim().toLowerCase())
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
    if (!fields || fields.length !== 2) {
      return {
        ok: false,
        error: "invalid_format",
        message: `第 ${lineNo} 行 CSV 格式錯誤`,
        line: lineNo,
      };
    }

    const [rawName, rawPrice] = fields;
    if (!seenContentLine && isCsvHeader(rawName, rawPrice)) {
      seenContentLine = true;
      continue;
    }
    seenContentLine = true;

    const trimmedName = rawName.trim();
    if (CSV_TOTAL_LABELS.has(trimmedName.toLowerCase())) {
      const parsedTotal = parsePriceInteger(rawPrice);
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
    const price = parsePriceInteger(rawPrice);
    if (name === null || price === null) {
      return {
        ok: false,
        error: "invalid_item",
        message: `第 ${lineNo} 行品項名稱或價格不合法`,
        line: lineNo,
      };
    }
    items.push({ name, price });
  }

  return buildSuccess("csv", items, receiptTotal);
}

/** 解析貼上或上傳的 JSON／CSV 收據文字，僅回傳預覽結果與加總是否不符。 */
export function parseReceiptInput(
  raw: string,
  format?: "json" | "csv",
): ParseReceiptResult {
  const cleaned = raw.replace(/^\uFEFF/, "").trim();
  if (cleaned.length === 0) {
    return {
      ok: false,
      error: "empty",
      message: "內容是空的",
    };
  }

  const detectedFormat =
    format ??
    (cleaned.startsWith("{") || cleaned.startsWith("[") ? "json" : "csv");

  return detectedFormat === "json"
    ? parseReceiptJson(cleaned)
    : parseReceiptCsv(cleaned);
}
