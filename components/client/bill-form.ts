import { calculateBill, type BillCalculationResult } from "@/lib/bill/calculate";
import type { ParsedReceiptItem } from "@/lib/bill/receipt";
import type {
  CreateBillRoomPayload,
  EditRoomDto,
  EditRoomPayload,
  PublicBillDto,
  PublicBillItemDto,
} from "@/components/client/api";
import {
  buildEditQuestionPayload,
  buildSignalQuestionPayload,
  createDraftQuestion,
  createQuestionDraftFromRoom,
  restoreLockedQuestions,
  getSavedId,
  validateSignalDraft,
  type QuestionDraft,
  type SignalFieldErrors,
} from "@/components/client/signal-form";
import {
  EXPECTED_TOTAL_MAX,
  ITEM_NAME_MAX_LENGTH,
  ITEM_PRICE_MAX,
  ITEM_PRICE_MIN,
  ITEM_QUANTITY_MAX,
  MAX_BILL_ITEMS,
  MAX_BILL_SHARES,
  MEMBER_NAME_MAX_LENGTH,
  MIN_BILL_MEMBERS,
  MIN_QUESTION_MEMBERS,
  isItemQuantity,
  ROOM_NAME_MAX_LENGTH,
  SERVICE_FEE_MAX,
  SERVICE_FEE_MIN,
} from "@/lib/validation/room";

export type BillSplitMode = "equal" | "ratio";

export interface BillMemberDraft {
  id: string;
  name: string;
}

export interface BillItemDraft {
  id: string;
  name: string;
  price: number;
  splitMode: BillSplitMode;
  weights: Record<string, number>;
  /** 讓大家自己認領。份數留著，關掉時才回得到原本的分法。 */
  claimable: boolean;
  /** 數量，讓大家認領時才用到。 */
  quantity: number;
  /** 讓大家認領時，每個人幾個。建房時是先幫人填的，編輯房間時是現在認領的。 */
  claims: Record<string, number>;
  /** 編輯房間時，房間裡存的認領。和 claims 一樣的人就是房主沒改過。 */
  roomClaims?: Record<string, number>;
  /** 編輯房間時改回自己分，而且房主又動過分法。之後有人改認領也不重分。 */
  splitByHost?: boolean;
}

/** 差額處理：付款人吸收、補到沒有缺額、無條件進位，會多付，或逐人自訂。 */
export type BillRoundUpMode = "payer" | "fill" | "all" | "custom";

export interface BillDraft {
  name: string;
  items: BillItemDraft[];
  members: BillMemberDraft[];
  payerId: string | null;
  /** 差額處理的方式。 */
  roundUpMode: BillRoundUpMode;
  /** 只有 roundUpMode 是 custom 時才用，逐人指定多付的成員。 */
  roundUpMemberIds: string[];
  serviceFeeEnabled: boolean;
  serviceFeeText: string;
  signalEnabled: boolean;
  questions: QuestionDraft[];
  paymentEnabled: boolean;
  bankCode: string;
  account: string;
  /** 匯入收據時帶入的收據總額，用於比對品項加總是否一致。 */
  receiptTotal: number | null;
  /** 編輯房間時才有，打開編輯當下的版本。 */
  roomVersion?: string;
}

export interface BillFieldErrors {
  name?: string;
  items?: string;
  members?: string;
  payer?: string;
  split?: Record<string, string>;
  serviceFee?: string;
  signal?: SignalFieldErrors | { members?: string };
  payment?: { bankCode?: string; account?: string; form?: string };
}

export const RECEIPT_PROMPT = `請把這張收據的品項與價格整理成 JSON，不要加任何說明文字。
格式：
{"items":[{"name":"品項名稱","price":整數元,"quantity":數量}],"total":收據總額整數}
price 是這個品項全部數量加起來的價格，不是單價。
價格與總額只填整數元；如果收據沒有總額，請省略 total。
引號一律用英文的直引號 "，不要用中文的彎引號 “ ”。`;

const INTEGER_PATTERN = /^[0-9]+$/;
const BANK_CODE_PATTERN = /^[0-9]{3}$/;
const BANK_ACCOUNT_PATTERN = /^[0-9]{4,20}$/;

export type BillNavStep =
  | "type"
  | "bill-items"
  | "bill-members"
  | "bill-split"
  | "bill-options";

export function isBillStep(value: string | null): value is Exclude<BillNavStep, "type"> {
  return (
    value === "bill-items" ||
    value === "bill-members" ||
    value === "bill-split" ||
    value === "bill-options"
  );
}

/** 依既有 ID 清單推導下一個數字序號，避免從暫存還原後產生重複 ID。 */
export function getNextDraftSeq(
  entries: ReadonlyArray<{ id: string }>,
  prefix: string,
  minSeq = 1,
): number {
  let maxSeq = minSeq - 1;
  for (const entry of entries) {
    if (!entry.id.startsWith(prefix)) {
      continue;
    }
    const suffix = entry.id.slice(prefix.length);
    if (!INTEGER_PATTERN.test(suffix)) {
      continue;
    }
    const num = Number(suffix);
    if (Number.isSafeInteger(num) && num > maxSeq) {
      maxSeq = num;
    }
  }
  return maxSeq + 1;
}

/**
 * 決定分帳步驟切換方式與新的步驟紀錄堆疊。
 * 只有上一筆歷史紀錄確定是目標步驟時才用 back()，其餘跳轉改用 replace() 避免退錯頁。
 */
export function resolveBillNavigation(
  stack: ReadonlyArray<BillNavStep>,
  currentStep: BillNavStep,
  nextStep: BillNavStep,
  mode: "forward" | "back",
): { method: "push" | "back" | "replace"; nextStack: BillNavStep[] } {
  if (mode === "forward") {
    const base = stack.length > 0 ? [...stack] : [currentStep];
    base.push(nextStep);
    return { method: "push", nextStack: base };
  }
  if (stack.length >= 2 && stack[stack.length - 2] === nextStep) {
    return { method: "back", nextStack: stack.slice(0, -1) };
  }
  return {
    method: "replace",
    nextStack: nextStep === "type" ? [] : [nextStep],
  };
}

/** 在瀏覽器 popstate 後同步分帳步驟紀錄堆疊。 */
export function syncBillStepStackOnPopState(
  stack: ReadonlyArray<BillNavStep>,
  poppedStep: BillNavStep | null,
): BillNavStep[] {
  if (!poppedStep || poppedStep === "type") {
    return [];
  }
  if (stack.length > 0 && stack[stack.length - 1] === poppedStep) {
    return [...stack];
  }
  for (let idx = stack.length - 2; idx >= 0; idx -= 1) {
    if (stack[idx] === poppedStep) {
      return stack.slice(0, idx + 1);
    }
  }
  return [poppedStep];
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseCounts(raw: Record<string, unknown>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const [memberId, count] of Object.entries(raw)) {
    if (typeof count === "number" && Number.isFinite(count) && count >= 0) {
      counts[memberId] = Math.round(count);
    }
  }
  return counts;
}

/** 驗證並還原暫存的分帳草稿；格式不符時回傳 null。 */
export function parseBillDraft(raw: unknown): BillDraft | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  if (
    typeof raw.name !== "string" ||
    !Array.isArray(raw.items) ||
    !Array.isArray(raw.members) ||
    typeof raw.serviceFeeEnabled !== "boolean" ||
    typeof raw.serviceFeeText !== "string" ||
    typeof raw.signalEnabled !== "boolean" ||
    !Array.isArray(raw.questions) ||
    typeof raw.paymentEnabled !== "boolean" ||
    typeof raw.bankCode !== "string" ||
    typeof raw.account !== "string"
  ) {
    return null;
  }

  const members: BillMemberDraft[] = [];
  const memberIds = new Set<string>();
  for (const entry of raw.members) {
    if (!isPlainRecord(entry) || typeof entry.id !== "string" || typeof entry.name !== "string") {
      return null;
    }
    if (!entry.id || memberIds.has(entry.id)) {
      return null;
    }
    memberIds.add(entry.id);
    members.push({ id: entry.id, name: entry.name });
  }

  const items: BillItemDraft[] = [];
  const itemIds = new Set<string>();
  for (const entry of raw.items) {
    if (
      !isPlainRecord(entry) ||
      typeof entry.id !== "string" ||
      typeof entry.name !== "string" ||
      typeof entry.price !== "number" ||
      !Number.isSafeInteger(entry.price) ||
      entry.price < 0 ||
      (entry.splitMode !== "equal" && entry.splitMode !== "ratio") ||
      !isPlainRecord(entry.weights)
    ) {
      return null;
    }
    if (!entry.id || itemIds.has(entry.id)) {
      return null;
    }
    itemIds.add(entry.id);
    items.push({
      id: entry.id,
      name: entry.name,
      price: entry.price,
      splitMode: entry.splitMode,
      weights: parseCounts(entry.weights),
      claimable: entry.claimable === true,
      quantity: isItemQuantity(entry.quantity) ? entry.quantity : 1,
      claims: isPlainRecord(entry.claims) ? parseCounts(entry.claims) : {},
      ...(isPlainRecord(entry.roomClaims) ? { roomClaims: parseCounts(entry.roomClaims) } : {}),
      ...(entry.splitByHost === true ? { splitByHost: true } : {}),
    });
  }

  const questions: QuestionDraft[] = [];
  for (const entry of raw.questions) {
    if (
      !isPlainRecord(entry) ||
      typeof entry.id !== "string" ||
      !(entry.templateId === null || typeof entry.templateId === "string") ||
      !(entry.templateDefaultPct === null || typeof entry.templateDefaultPct === "number") ||
      typeof entry.text !== "string" ||
      (entry.thresholdMode !== "pct" && entry.thresholdMode !== "votes") ||
      typeof entry.thresholdPct !== "number" ||
      !Number.isFinite(entry.thresholdPct) ||
      typeof entry.requiredVotes !== "number" ||
      !Number.isFinite(entry.requiredVotes)
    ) {
      return null;
    }
    questions.push({
      id: entry.id,
      templateId: entry.templateId,
      templateDefaultPct: entry.templateDefaultPct,
      text: entry.text,
      thresholdMode: entry.thresholdMode,
      thresholdPct: entry.thresholdPct,
      requiredVotes: entry.requiredVotes,
      ...(entry.locked === true ? { locked: true } : {}),
    });
  }

  const payerId =
    raw.payerId === null
      ? null
      : typeof raw.payerId === "string" && memberIds.has(raw.payerId)
        ? raw.payerId
        : (members[0]?.id ?? null);

  const receiptTotal =
    raw.receiptTotal === null || raw.receiptTotal === undefined
      ? null
      : typeof raw.receiptTotal === "number" && Number.isFinite(raw.receiptTotal)
        ? raw.receiptTotal
        : null;

  const roundUpMemberIds = Array.isArray(raw.roundUpMemberIds)
    ? raw.roundUpMemberIds.filter(
        (id): id is string =>
          typeof id === "string" && memberIds.has(id) && id !== payerId,
      )
    : [];

  const roundUpMode: BillRoundUpMode =
    raw.roundUpMode === "fill" || raw.roundUpMode === "all" || raw.roundUpMode === "custom"
      ? raw.roundUpMode
      : roundUpMemberIds.length > 0
        ? "custom"
        : "payer";

  return {
    name: raw.name,
    items,
    members,
    payerId,
    roundUpMode,
    roundUpMemberIds: Array.from(new Set(roundUpMemberIds)),
    serviceFeeEnabled: raw.serviceFeeEnabled,
    serviceFeeText: raw.serviceFeeText,
    signalEnabled: raw.signalEnabled,
    questions: questions.length > 0 ? questions : [createDraftQuestion("bq-1")],
    paymentEnabled: raw.paymentEnabled,
    bankCode: raw.bankCode,
    account: raw.account,
    receiptTotal,
    ...(typeof raw.roomVersion === "string" ? { roomVersion: raw.roomVersion } : {}),
  };
}

export function createDefaultBillDraft(): BillDraft {
  return {
    name: "",
    items: [],
    members: [],
    payerId: null,
    roundUpMode: "payer",
    roundUpMemberIds: [],
    serviceFeeEnabled: false,
    serviceFeeText: "10",
    signalEnabled: false,
    questions: [createDraftQuestion("bq-1")],
    paymentEnabled: false,
    bankCode: "",
    account: "",
    receiptTotal: null,
  };
}

/** 驗證新增品項的名稱、整數價格與筆數上限。 */
export function validateBillItemInput(
  rawName: string,
  rawPrice: string,
  currentCount: number,
): { ok: true; name: string; price: number } | { ok: false; message: string } {
  if (currentCount >= MAX_BILL_ITEMS) {
    return { ok: false, message: `最多 ${MAX_BILL_ITEMS} 筆` };
  }

  const name = rawName.trim();
  if (name.length === 0) {
    return { ok: false, message: "填品項名稱" };
  }
  if (name.length > ITEM_NAME_MAX_LENGTH) {
    return { ok: false, message: `最多 ${ITEM_NAME_MAX_LENGTH} 字` };
  }

  const priceText = rawPrice.trim();
  if (!INTEGER_PATTERN.test(priceText)) {
    return { ok: false, message: `${ITEM_PRICE_MIN} 到 ${ITEM_PRICE_MAX} 的整數` };
  }
  const price = Number(priceText);
  if (
    !Number.isSafeInteger(price) ||
    price < ITEM_PRICE_MIN ||
    price > ITEM_PRICE_MAX
  ) {
    return { ok: false, message: `${ITEM_PRICE_MIN} 到 ${ITEM_PRICE_MAX} 的整數` };
  }

  return { ok: true, name, price };
}

/** 驗證新增名單成員的名字長度、重複與上限。 */
export function validateBillMemberInput(
  rawName: string,
  existingMembers: ReadonlyArray<BillMemberDraft>,
): { ok: true; name: string } | { ok: false; message: string } {
  if (existingMembers.length >= EXPECTED_TOTAL_MAX) {
    return { ok: false, message: `最多 ${EXPECTED_TOTAL_MAX} 人` };
  }

  const name = rawName.trim();
  if (name.length === 0) {
    return { ok: false, message: "填名字" };
  }
  if (name.length > MEMBER_NAME_MAX_LENGTH) {
    return { ok: false, message: `最多 ${MEMBER_NAME_MAX_LENGTH} 字` };
  }
  if (existingMembers.some((member) => member.name === name)) {
    return { ok: false, message: "換一個名字" };
  }

  return { ok: true, name };
}

/** 建立預設全部人平分（weight = 1）的品項草稿。 */
export function createBillItemDraft(
  id: string,
  name: string,
  price: number,
  members: ReadonlyArray<BillMemberDraft>,
  quantity = 1,
): BillItemDraft {
  const weights: Record<string, number> = {};
  for (const member of members) {
    weights[member.id] = 1;
  }
  return {
    id,
    name,
    price,
    splitMode: "equal",
    weights,
    claimable: false,
    quantity,
    claims: {},
  };
}

/** 全部的人平分。還沒有名單時也算。 */
function isSharedByAll(
  item: BillItemDraft,
  members: ReadonlyArray<BillMemberDraft>,
): boolean {
  return item.splitMode === "equal" && members.every(({ id }) => (item.weights[id] ?? 0) > 0);
}

/** 新增成員。全部的人平分的品項算他一份，已經分好給某些人的品項不變。 */
export function addBillMemberDraft(
  draft: BillDraft,
  id: string,
  name: string,
): BillDraft {
  const nextMembers = [...draft.members, { id, name }];
  const nextPayerId = draft.payerId ?? id;
  const nextItems = draft.items.map((item) => ({
    ...item,
    weights: { ...item.weights, [id]: isSharedByAll(item, draft.members) ? 1 : 0 },
  }));
  return {
    ...draft,
    members: nextMembers,
    payerId: nextPayerId,
    items: nextItems,
  };
}

/** 移除成員並同步從既有品項份數移除；若移除的是付款人則改指派第一位成員。 */
export function removeBillMemberDraft(
  draft: BillDraft,
  memberId: string,
): BillDraft {
  const nextMembers = draft.members.filter((member) => member.id !== memberId);
  const nextPayerId =
    draft.payerId === memberId ? (nextMembers[0]?.id ?? null) : draft.payerId;
  const nextItems = draft.items.map((item) => {
    const weights = { ...item.weights };
    const claims = { ...item.claims };
    delete weights[memberId];
    delete claims[memberId];
    return { ...item, weights, claims };
  });
  return {
    ...draft,
    members: nextMembers,
    payerId: nextPayerId,
    roundUpMemberIds: draft.roundUpMemberIds.filter(
      (id) => id !== memberId && id !== nextPayerId,
    ),
    items: nextItems,
  };
}

/** 改品項的名稱和價格，分法和認領都不變。 */
export function updateBillItem(
  draft: BillDraft,
  itemId: string,
  patch: { name: string; price: number },
): BillDraft {
  return {
    ...draft,
    items: draft.items.map((item) => (item.id === itemId ? { ...item, ...patch } : item)),
  };
}

export function renameBillMember(
  draft: BillDraft,
  memberId: string,
  name: string,
): BillDraft {
  return {
    ...draft,
    members: draft.members.map((member) =>
      member.id === memberId ? { ...member, name } : member,
    ),
  };
}

/** 一次刪掉好幾個品項。全部刪光時，之前匯入的收據總額也一起清掉。 */
export function removeBillItems(
  draft: BillDraft,
  itemIds: ReadonlySet<string>,
): BillDraft {
  const items = draft.items.filter((item) => !itemIds.has(item.id));
  return {
    ...draft,
    items,
    receiptTotal: items.length > 0 ? draft.receiptTotal : null,
  };
}

/**
 * 房間裡已經有人認領的品項，改回由開房的人分時，照認領的個數分，沒人認領的算付款人的，金額不變。
 * 沒有人認領就是原本的分法。splitBefore 是之前照認領分過，後來大家都取消了，全部算付款人的。
 */
function splitByClaims(
  item: BillItemDraft,
  payerId: string | null,
  splitBefore = false,
): BillItemDraft {
  const claimed = Object.values(item.claims).reduce((sum, count) => sum + count, 0);
  if (!item.roomClaims || payerId === null || (claimed === 0 && !splitBefore)) {
    return item;
  }
  const left = Math.max(0, item.quantity - claimed);
  return {
    ...item,
    splitMode: "ratio",
    weights: { ...item.claims, [payerId]: (item.claims[payerId] ?? 0) + left },
  };
}

/** 一次讓大家認領好幾個品項，或改回由開房的人分。 */
export function setBillItemsClaimable(
  draft: BillDraft,
  itemIds: ReadonlySet<string>,
  claimable: boolean,
): BillDraft {
  return {
    ...draft,
    items: draft.items.map((item) =>
      itemIds.has(item.id) && item.claimable !== claimable
        ? {
            ...(claimable ? item : splitByClaims(item, draft.payerId)),
            claimable,
            splitByHost: undefined,
          }
        : item,
    ),
  };
}

/** 改一個品項的數量。 */
export function setBillItemQuantity(
  draft: BillDraft,
  itemId: string,
  quantity: number,
): BillDraft {
  return {
    ...draft,
    items: draft.items.map((item) =>
      item.id === itemId
        ? { ...item, quantity: Math.max(1, Math.min(ITEM_QUANTITY_MAX, quantity)) }
        : item,
    ),
  };
}

/** 這個品項由開房的人分，但沒有分給任何人。 */
export function isBillItemUnassigned(
  item: BillItemDraft,
  members: ReadonlyArray<BillMemberDraft>,
): boolean {
  return (
    !item.claimable &&
    members.every((member) => (item.weights[member.id] ?? 0) <= 0)
  );
}

/** 還沒有人認領的要付多少，含服務費。這些都先算付款人的。 */
export function sumUnclaimedItems(draft: BillDraft): number {
  const fee = parseServiceFeePct(draft.serviceFeeEnabled, draft.serviceFeeText);
  let price = 0;
  for (const item of draft.items.filter((entry) => entry.claimable)) {
    const claimed = Object.values(item.claims).reduce((sum, count) => sum + count, 0);
    price += (item.price * Math.max(item.quantity - claimed, 0)) / item.quantity;
  }
  return (price * (100 + (fee.ok ? fee.value : 0))) / 100;
}

/**
 * 目前可以用的差額處理方式。
 * 有品項讓大家認領時，建房當下還不知道誰會被捨去，只能選付款人吸收或全部進位。
 */
export function getBillRoundUpMode(draft: BillDraft): BillRoundUpMode {
  if (!draft.items.some((item) => item.claimable)) {
    return draft.roundUpMode;
  }
  return draft.roundUpMode === "all" ? "all" : "payer";
}

/** 改差額處理的方式。選「自訂」以外的方式時，清掉逐人指定的名單。 */
export function setBillRoundUpMode(
  draft: BillDraft,
  mode: Exclude<BillRoundUpMode, "custom">,
): BillDraft {
  return { ...draft, roundUpMode: mode, roundUpMemberIds: [] };
}

/** 照目前的差額處理方式，算出實際多付（無條件進位）的成員 ID。 */
export function resolveBillRoundUpMemberIds(
  draft: BillDraft,
  summary: BillCalculationResult,
): string[] {
  if (draft.items.some((item) => item.claimable)) {
    // 認領完才知道誰被捨去，先記下所有人，算錢時只有被捨去的會進位
    return getBillRoundUpMode(draft) === "all"
      ? draft.members
          .map((member) => member.id)
          .filter((id) => id !== draft.payerId)
      : [];
  }
  if (draft.roundUpMode === "fill") {
    return summary.roundUpFillMemberIds;
  }
  if (draft.roundUpMode === "all") {
    return summary.roundUpEligibleMemberIds;
  }
  if (draft.roundUpMode === "custom") {
    const eligible = new Set(summary.roundUpEligibleMemberIds);
    return draft.roundUpMemberIds.filter((id) => eligible.has(id));
  }
  return [];
}

/** 逐人切換是否多付，切換後方式變成自訂。付款人不可切換。 */
export function toggleBillMemberRoundUp(
  draft: BillDraft,
  memberId: string,
  currentIds: ReadonlyArray<string>,
): BillDraft {
  if (draft.payerId === memberId) {
    return draft;
  }
  const exists = currentIds.includes(memberId);
  return {
    ...draft,
    roundUpMode: "custom",
    roundUpMemberIds: exists
      ? currentIds.filter((id) => id !== memberId)
      : [...currentIds, memberId],
  };
}

function runBillCalculation(
  draft: BillDraft,
  roundUpMemberIds: ReadonlyArray<string>,
): BillCalculationResult {
  const feeRes = parseServiceFeePct(draft.serviceFeeEnabled, draft.serviceFeeText);
  return calculateBill({
    memberIds: draft.members.map((member) => member.id),
    payerMemberId: draft.payerId,
    serviceFeePct: feeRes.ok ? feeRes.value : 0,
    roundUpMemberIds,
    items: draft.items.map((item) => ({
      id: item.id,
      price: item.price,
      claimable: item.claimable,
      quantity: item.quantity,
      shares: draft.members.map((member) => ({
        memberId: member.id,
        weight: (item.claimable ? item.claims : item.weights)[member.id] ?? 0,
      })),
    })),
  });
}

/** 計算整個草稿帳單（含服務費、差額處理與付款人差額）。 */
export function calculateBillDraftSummary(
  draft: BillDraft,
): BillCalculationResult | null {
  if (draft.members.length === 0) {
    return null;
  }
  if (draft.items.some((item) => isBillItemUnassigned(item, draft.members))) {
    return null;
  }
  const mode = getBillRoundUpMode(draft);
  const first = runBillCalculation(
    draft,
    mode === "custom" ? draft.roundUpMemberIds : [],
  );
  if (mode === "fill" || mode === "all") {
    return runBillCalculation(draft, resolveBillRoundUpMemberIds(draft, first));
  }
  return first;
}

/** 認領過的品項由房主重新分好了，記下來，不要再照認領的個數分。 */
export function markSplitByHost(item: BillItemDraft): BillItemDraft {
  return item.roomClaims ? { ...item, splitByHost: true } : item;
}

/** 切換單一品項在平分與按比例之間的模式；切回平分時有份數者正規化為 1。 */
export function toggleBillItemMode(item: BillItemDraft): BillItemDraft {
  if (item.splitMode === "equal") {
    return {
      ...markSplitByHost(item),
      splitMode: "ratio",
    };
  }
  const normalizedWeights: Record<string, number> = {};
  for (const [memberId, weight] of Object.entries(item.weights)) {
    normalizedWeights[memberId] = weight > 0 ? 1 : 0;
  }
  return {
    ...markSplitByHost(item),
    splitMode: "equal",
    weights: normalizedWeights,
  };
}

/** 套用收據解析結果至品項清單；超過筆數上限時不變更原清單。 */
export function applyReceiptItemsToDraft(
  draft: BillDraft,
  parsedItems: ReadonlyArray<ParsedReceiptItem>,
  receiptTotal: number | null,
  mode: "replace" | "append",
  createItemId: () => string,
): { ok: true; draft: BillDraft } | { ok: false; message: string } {
  const nextCount =
    mode === "replace"
      ? parsedItems.length
      : draft.items.length + parsedItems.length;
  if (nextCount > MAX_BILL_ITEMS) {
    return { ok: false, message: `最多 ${MAX_BILL_ITEMS} 筆` };
  }

  const created = parsedItems.map((entry) =>
    createBillItemDraft(
      createItemId(),
      entry.name,
      entry.price,
      draft.members,
      entry.quantity,
    ),
  );
  const nextItems =
    mode === "replace" ? created : [...draft.items, ...created];

  return {
    ok: true,
    draft: {
      ...draft,
      items: nextItems,
      receiptTotal: mode === "replace" ? receiptTotal : (receiptTotal ?? draft.receiptTotal),
    },
  };
}

/** 計算草稿品項加總。 */
export function sumBillItems(items: ReadonlyArray<BillItemDraft>): number {
  return items.reduce((sum, item) => sum + item.price, 0);
}

/**
 * 計算單一品項各成員預覽金額（重用後端 calculateBill）。
 * 若所有人份數總和為 0 則回傳 null，讓畫面保留錯誤提示而不拋出例外。
 */
export function calculateBillDraftItemShares(
  item: BillItemDraft,
  members: ReadonlyArray<BillMemberDraft>,
  payerId: string | null,
): Record<string, number> | null {
  if (item.claimable) {
    // 還沒有人認領的不算在任何人身上
    const claimed = members.reduce((sum, { id }) => sum + (item.claims[id] ?? 0), 0);
    return Object.fromEntries(
      members.map(({ id }) => [
        id,
        (item.price * (item.claims[id] ?? 0)) / Math.max(item.quantity, claimed),
      ]),
    );
  }
  const totalWeight = members.reduce(
    (sum, member) => sum + (item.weights[member.id] ?? 0),
    0,
  );
  if (totalWeight <= 0 || members.length === 0) {
    return null;
  }

  const result = calculateBill({
    memberIds: members.map((member) => member.id),
    payerMemberId: payerId,
    serviceFeePct: 0,
    items: [
      {
        id: item.id,
        price: item.price,
        shares: members.map((member) => ({
          memberId: member.id,
          weight: item.weights[member.id] ?? 0,
        })),
      },
    ],
  });

  return result.items[0]?.shares ?? null;
}

/** 解析服務費百分比文字，必須為 0 到 100 且最多兩位小數。 */
export function parseServiceFeePct(
  enabled: boolean,
  rawText: string,
): { ok: true; value: number } | { ok: false; message: string } {
  if (!enabled) {
    return { ok: true, value: 0 };
  }
  const trimmed = rawText.trim();
  if (!/^[0-9]+(\.[0-9]{1,2})?$/.test(trimmed)) {
    return { ok: false, message: "0 到 100，最多兩位小數" };
  }
  const parsed = Number(trimmed);
  if (
    !Number.isFinite(parsed) ||
    parsed < SERVICE_FEE_MIN ||
    parsed > SERVICE_FEE_MAX
  ) {
    return { ok: false, message: "0 到 100，最多兩位小數" };
  }
  return { ok: true, value: parsed };
}

export interface PaymentInfo {
  bankCode: string;
  account: string;
}

/** 兩格都沒填時的提示。 */
export const EMPTY_PAYMENT_ERRORS: PaymentInfo = {
  bankCode: "填 3 位數字",
  account: "填 4 到 20 位數字",
};

/** 驗證付款資訊：兩欄一起填寫或一起空白，格式須符合 3 碼代碼與 4 到 20 碼帳號。 */
export function validatePaymentFields(
  enabled: boolean,
  rawBankCode: string,
  rawAccount: string,
):
  | { ok: true; payment: PaymentInfo | null }
  | { ok: false; errors: { bankCode?: string; account?: string; form?: string } } {
  if (!enabled) {
    return { ok: true, payment: null };
  }

  const bankCode = rawBankCode.trim();
  const account = rawAccount.trim();
  if (bankCode.length === 0 && account.length === 0) {
    return { ok: true, payment: null };
  }

  const errors: { bankCode?: string; account?: string; form?: string } = {};
  if (bankCode.length === 0) {
    errors.bankCode = EMPTY_PAYMENT_ERRORS.bankCode;
  } else if (!BANK_CODE_PATTERN.test(bankCode)) {
    errors.bankCode = "銀行代碼要 3 位數字";
  }

  if (account.length === 0) {
    errors.account = EMPTY_PAYMENT_ERRORS.account;
  } else if (!BANK_ACCOUNT_PATTERN.test(account)) {
    errors.account = "帳號要 4 到 20 位數字";
  }

  if (errors.bankCode || errors.account) {
    return { ok: false, errors };
  }

  return { ok: true, payment: { bankCode, account } };
}

export function validateBillDraft(draft: BillDraft): BillFieldErrors | null {
  const errors: BillFieldErrors = {};
  const trimmedName = draft.name.trim();

  if (trimmedName.length === 0) {
    errors.name = "填房間名稱";
  } else if (trimmedName.length > ROOM_NAME_MAX_LENGTH) {
    errors.name = `最多 ${ROOM_NAME_MAX_LENGTH} 字`;
  }

  if (draft.items.length > MAX_BILL_ITEMS) {
    errors.items = `最多 ${MAX_BILL_ITEMS} 筆`;
  } else if (draft.items.length * draft.members.length > MAX_BILL_SHARES) {
    errors.items = `${draft.members.length} 人最多 ${Math.floor(MAX_BILL_SHARES / draft.members.length)} 筆品項`;
  }

  if (draft.members.length < MIN_BILL_MEMBERS) {
    errors.members = `至少 ${MIN_BILL_MEMBERS} 人`;
  } else if (draft.members.length > EXPECTED_TOTAL_MAX) {
    errors.members = `最多 ${EXPECTED_TOTAL_MAX} 人`;
  } else {
    const seen = new Set<string>();
    for (const member of draft.members) {
      if (member.name.trim().length === 0 || member.name.trim().length > MEMBER_NAME_MAX_LENGTH) {
        errors.members = `名字 1 到 ${MEMBER_NAME_MAX_LENGTH} 字`;
        break;
      }
      if (seen.has(member.name)) {
        errors.members = "換一個名字";
        break;
      }
      seen.add(member.name);
    }
  }

  if (
    draft.members.length >= MIN_BILL_MEMBERS &&
    (!draft.payerId || !draft.members.some((member) => member.id === draft.payerId))
  ) {
    errors.payer = "選一位付款人";
  }

  const splitErrors: Record<string, string> = {};
  for (const item of draft.items) {
    if (draft.members.length > 0 && isBillItemUnassigned(item, draft.members)) {
      splitErrors[item.id] = "至少要有一個人";
    }
  }
  if (Object.keys(splitErrors).length > 0) {
    errors.split = splitErrors;
  }

  const feeRes = parseServiceFeePct(draft.serviceFeeEnabled, draft.serviceFeeText);
  if (!feeRes.ok) {
    errors.serviceFee = feeRes.message;
  }

  if (draft.signalEnabled) {
    if (draft.members.length < MIN_QUESTION_MEMBERS) {
      errors.signal = { members: `至少 ${MIN_QUESTION_MEMBERS} 人才能加匿名投票` };
    } else {
      const qErrors = validateSignalDraft(
        draft.name,
        draft.members.length,
        draft.questions,
      );
      if (qErrors) {
        const withoutRoomFields: SignalFieldErrors = {
          form: qErrors.form,
          questions: qErrors.questions,
        };
        if (
          withoutRoomFields.form ||
          Object.keys(withoutRoomFields.questions).length > 0
        ) {
          errors.signal = withoutRoomFields;
        }
      }
    }
  }

  const paymentRes = validatePaymentFields(
    draft.paymentEnabled,
    draft.bankCode,
    draft.account,
  );
  if (!paymentRes.ok) {
    errors.payment = paymentRes.errors;
  }

  const hasError =
    Boolean(errors.name) ||
    Boolean(errors.items) ||
    Boolean(errors.members) ||
    Boolean(errors.payer) ||
    Boolean(errors.split) ||
    Boolean(errors.serviceFee) ||
    Boolean(errors.signal) ||
    Boolean(errors.payment);

  return hasError ? errors : null;
}

/** 房間裡存的認領，只留還在名單上的人。 */
function getClaims(
  item: PublicBillItemDto | undefined,
  members: ReadonlyArray<BillMemberDraft>,
): Record<string, number> | undefined {
  return item?.claimable
    ? Object.fromEntries(members.map(({ id }) => [id, item.weights[id] ?? 0]))
    : undefined;
}

function isSameClaims(
  before: Record<string, number> | undefined,
  after: Record<string, number> | undefined,
): boolean {
  return !before || !after || Object.keys(after).every((id) => (before[id] ?? 0) === after[id]);
}

/** 這個人的個數，房主沒有改過。 */
function isClaimUntouched(item: BillItemDraft, memberId: string): boolean {
  return Boolean(item.roomClaims) && (item.claims[memberId] ?? 0) === (item.roomClaims?.[memberId] ?? 0);
}

/** 房主沒改過的人，換成最新的認領。 */
function pickUntouchedClaims(
  item: BillItemDraft,
  latest: Record<string, number> = {},
): Record<string, number> {
  return Object.fromEntries(
    Object.entries(latest).filter(([memberId]) => isClaimUntouched(item, memberId)),
  );
}

/** 把房間現在的內容轉成可以編輯的草稿。 */
export function createBillDraftFromRoom(
  { version, room, expectedTotal, questions }: EditRoomDto,
  bill: PublicBillDto,
): BillDraft {
  const members = bill.members.map(({ id, name }) => ({ id, name }));
  const draft: BillDraft = {
    ...createDefaultBillDraft(),
    roomVersion: version,
    name: room.name,
    members,
    payerId: bill.payerMemberId,
    items: bill.items.map((item) => {
      const base = createBillItemDraft(item.id, item.name, item.price, members, item.quantity);
      return {
        ...base,
        ...(item.claimable
          ? { claimable: true, claims: item.weights, roomClaims: item.weights }
          : { splitMode: item.splitMode, weights: item.weights }),
      };
    }),
    serviceFeeEnabled: bill.serviceFeePct > 0,
    serviceFeeText: bill.serviceFeePct > 0 ? String(bill.serviceFeePct) : "10",
    signalEnabled: questions.length > 0,
    questions:
      questions.length > 0
        ? questions.map((question) => createQuestionDraftFromRoom(question, expectedTotal))
        : [createDraftQuestion("bq-1")],
    paymentEnabled: bill.payment !== null,
    bankCode: bill.payment?.bankCode ?? "",
    account: bill.payment?.account ?? "",
  };
  return { ...draft, ...findRoundUpMode(draft, bill) };
}

/** 房間只存每個人要不要進位，從這裡推回原本選的是哪一種差額處理。 */
function findRoundUpMode(
  draft: BillDraft,
  bill: PublicBillDto,
): Pick<BillDraft, "roundUpMode" | "roundUpMemberIds"> {
  const ids = bill.members.filter((member) => member.roundUp).map((member) => member.id);
  if (ids.length === 0) {
    return { roundUpMode: "payer", roundUpMemberIds: [] };
  }
  if (draft.items.some((item) => item.claimable)) {
    return { roundUpMode: "all", roundUpMemberIds: [] };
  }
  const summary = runBillCalculation(draft, []);
  const isSame = (other: string[]) =>
    other.length === ids.length && other.every((id) => ids.includes(id));
  if (isSame(summary.roundUpEligibleMemberIds)) {
    return { roundUpMode: "all", roundUpMemberIds: [] };
  }
  if (isSame(summary.roundUpFillMemberIds)) {
    return { roundUpMode: "fill", roundUpMemberIds: [] };
  }
  return { roundUpMode: "custom", roundUpMemberIds: ids };
}

/**
 * 編輯到一半重新整理時，留著改過的內容，認領和投票的狀態換成最新的。
 * 別台裝置存過的話這份草稿就不能用，存進去會蓋掉對方改的，回傳 null。
 */
export function refreshBillDraft(
  draft: BillDraft,
  { version, questions, expectedTotal }: EditRoomDto,
  bill: PublicBillDto,
): BillDraft | null {
  if (draft.roomVersion !== version) {
    return null;
  }

  const items = new Map(bill.items.map((item) => [item.id, item]));
  return {
    ...draft,
    items: draft.items.map((item) => {
      const roomClaims = getClaims(items.get(item.id), draft.members);
      const next = {
        ...item,
        roomClaims,
        claims: { ...item.claims, ...pickUntouchedClaims(item, roomClaims) },
      };
      // 已經改回自己分，但又有人改了認領，照最新的再分一次
      return !item.claimable && !item.splitByHost && !isSameClaims(item.roomClaims, roomClaims)
        ? splitByClaims(
            next,
            draft.payerId,
            Object.values(item.roomClaims ?? {}).some((count) => count > 0),
          )
        : next;
    }),
    signalEnabled: draft.signalEnabled || questions.some((question) => question.locked),
    questions: restoreLockedQuestions(draft.questions, questions, expectedTotal),
  };
}

/** 組成編輯房間的內容，原本就有的成員、品項、題目帶著 id。 */
export function buildEditBillRoomPayload(draft: BillDraft): EditRoomPayload {
  const payload = buildCreateBillRoomPayload(draft);
  return {
    ...payload,
    version: draft.roomVersion ?? "",
    unpaidMemberIds: [],
    members: payload.members.map((member, index) => ({
      ...getSavedId(draft.members[index].id),
      ...member,
    })),
    items: payload.items.map((item, index) => ({
      ...getSavedId(draft.items[index].id),
      ...item,
      // 房主沒改過的人，存的時候用最新的認領，才不會蓋掉剛剛選的
      ...(item.claimable
        ? {
            keepClaims: draft.members.flatMap((member, at) =>
              isClaimUntouched(draft.items[index], member.id) ? [at] : [],
            ),
          }
        : draft.items[index].roomClaims && !draft.items[index].splitByHost
          ? {
              seenClaims: draft.members.map(
                (member) => draft.items[index].roomClaims?.[member.id] ?? 0,
              ),
            }
          : {}),
    })),
    questions: draft.signalEnabled
      ? draft.questions.map((question) =>
          buildEditQuestionPayload(question, draft.members.length),
        )
      : [],
  };
}

/** 已收到款項、改完金額會變的人，分成要重新收款的，和刪掉或改當付款人、要退款的。 */
export function splitRepayMembers(
  members: ReadonlyArray<{ id: string; name: string }>,
  payload: EditRoomPayload,
): { collect: string[]; refund: string[] } {
  const stillPays = ({ id }: { id: string }) =>
    payload.type === "bill" &&
    payload.members.some((member, index) => member.id === id && index !== payload.payerIndex);
  return {
    collect: members.filter(stillPays).map((member) => member.name),
    refund: members.filter((member) => !stillPays(member)).map((member) => member.name),
  };
}

/** 組成符合 POST /api/rooms 規格的分帳房間 payload。 */
export function buildCreateBillRoomPayload(draft: BillDraft): CreateBillRoomPayload {
  const payerIndex = Math.max(
    0,
    draft.members.findIndex((member) => member.id === draft.payerId),
  );
  const feeRes = parseServiceFeePct(draft.serviceFeeEnabled, draft.serviceFeeText);
  const paymentRes = validatePaymentFields(
    draft.paymentEnabled,
    draft.bankCode,
    draft.account,
  );
  const summary = calculateBillDraftSummary(draft);
  const roundUpSet = new Set(
    summary ? resolveBillRoundUpMemberIds(draft, summary) : [],
  );

  return {
    type: "bill",
    name: draft.name.trim(),
    members: draft.members.map((member) => {
      const roundUp =
        member.id !== draft.payerId && roundUpSet.has(member.id);
      return roundUp ? { name: member.name.trim(), roundUp: true } : { name: member.name.trim() };
    }),
    payerIndex,
    items: draft.items.map((item) => ({
      name: item.name.trim(),
      price: item.price,
      splitMode: item.claimable ? "ratio" : item.splitMode,
      weights: draft.members.map((member) =>
        (item.claimable ? item.claims : item.weights)[member.id] ?? 0,
      ),
      ...(item.claimable ? { claimable: true } : {}),
      // 不讓大家認領也要存，之後編輯房間時還能帶出來
      ...(item.claimable || item.quantity > 1 ? { quantity: item.quantity } : {}),
    })),
    serviceFeePct: feeRes.ok ? feeRes.value : 0,
    payment: paymentRes.ok ? paymentRes.payment : null,
    questions: draft.signalEnabled
      ? draft.questions.map(buildSignalQuestionPayload)
      : [],
  };
}
