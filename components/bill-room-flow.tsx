"use client";

import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { BackButton } from "@/components/back-button";
import { Banner } from "@/components/banner";
import { formatAmount, formatColumn } from "@/components/bill-view";
import {
  fetchTemplates,
  type QuestionTemplateDto,
} from "@/components/client/api";
import type { BillDraftStore } from "@/components/client/bill-draft-store";
import {
  addBillMemberDraft,
  applyReceiptItemsToDraft,
  calculateBillDraftSummary,
  createBillItemDraft,
  getBillRoundUpMode,
  getNextDraftSeq,
  RECEIPT_PROMPT,
  removeBillItems,
  removeBillMemberDraft,
  renameBillMember,
  resolveBillRoundUpMemberIds,
  setBillRoundUpMode,
  sumBillItems,
  sumUnclaimedItems,
  toggleBillMemberRoundUp,
  updateBillItem,
  validateBillDraft,
  validateBillItemInput,
  validateBillMemberInput,
  type BillDraft,
  type BillFieldErrors,
  type BillRoundUpMode,
} from "@/components/client/bill-form";
import { createDraftQuestion, type SignalFieldErrors } from "@/components/client/signal-form";
import { readSavedPayments } from "@/components/client/storage";
import { BillItemEditor, BillMemberEditor, getEditorId } from "@/components/bill-row-editor";
import { Collapsible } from "@/components/collapsible";
import { Copyable } from "@/components/copyable";
import { EggCat } from "@/components/egg-cat";
import { EmptyState } from "@/components/empty-state";
import { BillSplitStep } from "@/components/bill-split-step";
import { CheckBox } from "@/components/check-box";
import { CloseIcon, EditIcon } from "@/components/icons";
import { List, ListFull, ListRow } from "@/components/list";
import { MemberNameInput } from "@/components/member-name-input";
import { Modal } from "@/components/modal";
import { PaymentFields } from "@/components/payment-fields";
import { QuestionDraftList } from "@/components/question-draft-list";
import { RadioDot } from "@/components/radio-dot";
import { useReceiptCat } from "@/components/receipt-cat";
import { RowIconButton } from "@/components/row-icon-button";
import { TextButton } from "@/components/text-button";
import { useToast } from "@/components/toast";
import { parseReceiptInput, type ParseReceiptResult } from "@/lib/bill/receipt";
import {
  MAX_ROOM_QUESTIONS,
  MIN_BILL_MEMBERS,
  MIN_QUESTION_MEMBERS,
  ROOM_NAME_MAX_LENGTH,
} from "@/lib/validation/room";

export type BillStep =
  | "bill-items"
  | "bill-members"
  | "bill-split"
  | "bill-options";

/** 品項名稱後面的數量，只有 1 個時不寫。 */
function quantityTag(quantity = 1): string {
  return quantity > 1 ? `${quantity} 個` : "";
}

const BILL_STEPS: readonly BillStep[] = [
  "bill-items",
  "bill-members",
  "bill-split",
  "bill-options",
];

interface BillRoomFlowProps {
  step: BillStep;
  store: BillDraftStore;
  /** type 是第一步的上一頁。 */
  onNavigateStep: (next: BillStep | "type", mode: "forward" | "back") => void;
  /** 儲存。失敗時回傳要顯示的原因，成功時由外層換頁。 */
  onSubmit: (draft: BillDraft) => Promise<string | null>;
}

/** 分帳的四個步驟：品項、名單、分帳、確認明細。建房和編輯房間共用。 */
export function BillRoomFlow({
  step,
  store,
  onNavigateStep,
  onSubmit,
}: BillRoomFlowProps) {
  const { set: setDraft } = store;
  const draft = useSyncExternalStore(store.subscribe, store.get, store.getServer);
  const [fieldErrors, setFieldErrors] = useState<BillFieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Step 1: 品項與 AI 讀收據
  const [itemNameInput, setItemNameInput] = useState("");
  const [itemPriceInput, setItemPriceInput] = useState("");
  const [itemInputError, setItemInputError] = useState<string | null>(null);
  const [itemComposing, setItemComposing] = useState(false);
  const itemNameRef = useRef<HTMLInputElement>(null);
  /** 選取模式勾了哪些品項，null 是沒在選取。 */
  const [pickedItemIds, setPickedItemIds] = useState<ReadonlySet<string> | null>(null);
  const [clearItemsOpen, setClearItemsOpen] = useState(false);
  /** 正在改名稱或價格的品項、正在改名字的人。 */
  const [editingId, setEditingIdState] = useState<string | null>(null);
  const editingIdRef = useRef<string | null>(null);
  const setEditingId = (id: string | null) => {
    editingIdRef.current = id;
    setEditingIdState(id);
  };

  const [receiptOpen, setReceiptOpen] = useState(false);
  const [receiptText, setReceiptText] = useState("");
  const [receiptPreview, setReceiptPreview] = useState<Extract<
    ParseReceiptResult,
    { ok: true }
  > | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const receiptTextareaRef = useRef<HTMLTextAreaElement>(null);
  const { showToast } = useToast();
  const receiptCat = useReceiptCat();
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Step 2: 名單
  const [memberInput, setMemberInput] = useState("");
  const [memberInputError, setMemberInputError] = useState<string | null>(null);

  // Step 4: 匿名投票模板與門檻展開狀態
  const [templates, setTemplates] = useState<QuestionTemplateDto[]>([]);
  const [templatesLoaded, setTemplatesLoaded] = useState(false);
  const [openThresholdIds, setOpenThresholdIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (step !== "bill-options" || !draft.signalEnabled || templatesLoaded) {
      return;
    }
    let active = true;
    void fetchTemplates().then((res) => {
      if (!active) {
        return;
      }
      if (res.ok && Array.isArray(res.data?.templates)) {
        setTemplates(res.data.templates);
      }
      setTemplatesLoaded(true);
    });
    return () => {
      active = false;
    };
  }, [draft.signalEnabled, step, templatesLoaded]);

  const stepIndex = BILL_STEPS.indexOf(step);
  const itemsTotal = sumBillItems(draft.items);
  const hasReceiptMismatch =
    draft.items.length > 0 &&
    draft.receiptTotal !== null &&
    itemsTotal !== draft.receiptTotal;

  /**
   * 按下一步時先套用正在改的那一列。有些手機按按鈕時輸入框不會離開，要自己讓它離開。
   * 填錯的話回傳 false，留在這一頁並回到那一列。
   */
  const finishEditing = (): boolean => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    const id = editingIdRef.current;
    const row = id === null ? null : document.getElementById(getEditorId(id));
    row?.querySelector("input")?.focus();
    return row === null;
  };

  const handleBack = () => {
    setEditingId(null);
    if (stepIndex <= 0) {
      onNavigateStep("type", "back");
      return;
    }
    onNavigateStep(BILL_STEPS[stepIndex - 1], "back");
  };

  /** 回傳有沒有加成功。 */
  const commitItem = (): boolean => {
    const check = validateBillItemInput(
      itemNameInput,
      itemPriceInput,
      draft.items.length,
    );
    if (!check.ok) {
      setItemInputError(check.message);
      return false;
    }

    const currentDraft = store.get();
    const id = `bi-${getNextDraftSeq(currentDraft.items, "bi-", 1)}`;
    const created = createBillItemDraft(
      id,
      check.name,
      check.price,
      currentDraft.members,
    );
    setDraft((prev) => ({ ...prev, items: [...prev.items, created] }));
    setItemNameInput("");
    setItemPriceInput("");
    setItemInputError(null);
    setFieldErrors((prev) => ({ ...prev, items: undefined }));
    return true;
  };

  const handleAddItem = () => {
    if (commitItem()) {
      itemNameRef.current?.focus();
    }
  };

  const handleRemoveItems = (ids: ReadonlySet<string>) => {
    setDraft((prev) => removeBillItems(prev, ids));
    setPickedItemIds(null);
    setClearItemsOpen(false);
    setFieldErrors((prev) => ({ ...prev, items: undefined, split: undefined }));
  };

  const togglePickedItem = (id: string) => {
    setPickedItemIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });
  };

  const parseReceipt = (raw: string, format?: "json" | "csv") => {
    const res = parseReceiptInput(raw, format);
    setReceiptError(null);
    setReceiptPreview(null);
    if (!res.ok) {
      receiptCat.read("error", () => setReceiptError(res.message));
      return;
    }
    receiptCat.read(res.totalMismatch ? "mismatch" : "ok", () => setReceiptPreview(res));
  };

  const handleReceiptFileChange = async (
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    const text = await file.text();
    setReceiptText(text);
    const lowerName = file.name.toLowerCase();
    const format = lowerName.endsWith(".json")
      ? "json"
      : lowerName.endsWith(".csv")
        ? "csv"
        : undefined;
    parseReceipt(text, format);
  };

  const handleApplyReceipt = (mode: "replace" | "append") => {
    if (!receiptPreview) {
      return;
    }
    const currentDraft = store.get();
    let nextSeq = getNextDraftSeq(currentDraft.items, "bi-", 1);
    const res = applyReceiptItemsToDraft(
      currentDraft,
      receiptPreview.items,
      receiptPreview.receiptTotal,
      mode,
      () => `bi-${nextSeq++}`,
    );
    if (!res.ok) {
      setReceiptError(res.message);
      return;
    }
    setDraft(res.draft);
    setReceiptText("");
    setReceiptPreview(null);
    setReceiptError(null);
    setReceiptOpen(false);
    receiptCat.rest();
    setItemInputError(null);
    setFieldErrors((prev) => ({ ...prev, items: undefined }));
  };

  /** 回傳有沒有加成功。 */
  const handleAddMember = (): boolean => {
    const check = validateBillMemberInput(memberInput, draft.members);
    if (!check.ok) {
      setMemberInputError(check.message);
      return false;
    }
    const currentDraft = store.get();
    const id = `bm-${getNextDraftSeq(currentDraft.members, "bm-", 1)}`;
    setDraft((prev) => addBillMemberDraft(prev, id, check.name));
    setMemberInput("");
    setMemberInputError(null);
    setFieldErrors((prev) => ({
      ...prev,
      members: undefined,
      payer: undefined,
      signal: undefined,
    }));
    return true;
  };

  const handleRemoveMember = (id: string) => {
    setDraft((prev) => removeBillMemberDraft(prev, id));
    setFieldErrors((prev) => ({
      ...prev,
      items: undefined,
      members: undefined,
      payer: undefined,
    }));
  };

  const handleNextFromItems = () => {
    if (!finishEditing()) {
      return;
    }
    if (draft.name.trim().length === 0) {
      setFieldErrors((prev) => ({ ...prev, name: "填房間名稱" }));
      return;
    }
    if (draft.name.trim().length > ROOM_NAME_MAX_LENGTH) {
      setFieldErrors((prev) => ({
        ...prev,
        name: `最多 ${ROOM_NAME_MAX_LENGTH} 字`,
      }));
      return;
    }
    setFieldErrors((prev) => ({ ...prev, name: undefined }));
    // 打了品項但還沒按新增，下一步要一起算進去
    const hasPendingItem = Boolean(itemNameInput.trim() || itemPriceInput.trim());
    if (hasPendingItem && !commitItem()) {
      // 品項多的時候錯誤會在畫面外，把輸入框帶回來
      itemNameRef.current?.focus();
      return;
    }
    onNavigateStep("bill-members", "forward");
  };

  const handleNextFromMembers = () => {
    if (!finishEditing()) {
      return;
    }
    // 打了名字但還沒按新增，下一步要一起算進去
    const hasPendingName = memberInput.trim().length > 0;
    if (hasPendingName && !handleAddMember()) {
      return;
    }
    if (draft.members.length + (hasPendingName ? 1 : 0) < MIN_BILL_MEMBERS) {
      setFieldErrors((prev) => ({
        ...prev,
        members: `至少 ${MIN_BILL_MEMBERS} 人`,
      }));
      return;
    }
    setFieldErrors((prev) => ({ ...prev, members: undefined }));
    onNavigateStep("bill-split", "forward");
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) {
      return;
    }

    const errors = validateBillDraft(draft);
    if (errors) {
      setFieldErrors(errors);
      setSubmitError(null);
      if (errors.serviceFee && !draft.serviceFeeEnabled) {
        setDraft((prev) => ({ ...prev, serviceFeeEnabled: true }));
      }
      if (errors.payment && !draft.paymentEnabled) {
        setDraft((prev) => ({ ...prev, paymentEnabled: true }));
      }
      if (errors.signal && "questions" in errors.signal) {
        const thresholdIds = Object.entries(errors.signal.questions)
          .filter(([, err]) => Boolean(err.threshold))
          .map(([id]) => id);
        if (thresholdIds.length > 0) {
          setOpenThresholdIds((prev) => {
            const next = { ...prev };
            for (const id of thresholdIds) {
              next[id] = true;
            }
            return next;
          });
        }
      }
      return;
    }

    setFieldErrors({});
    setSubmitError(null);
    setSubmitting(true);

    setSubmitError(await onSubmit(draft));
    setSubmitting(false);
  };

  const signalErrors: SignalFieldErrors | null =
    fieldErrors.signal && "questions" in fieldErrors.signal
      ? fieldErrors.signal
      : null;

  const previousStepIssue =
    fieldErrors.name
      ? { target: "bill-items" as BillStep, label: fieldErrors.name, action: "回品項" }
      : fieldErrors.items
        ? { target: "bill-items" as BillStep, label: fieldErrors.items, action: "回品項" }
        : fieldErrors.members
          ? { target: "bill-members" as BillStep, label: fieldErrors.members, action: "回名單" }
          : fieldErrors.payer
            ? { target: "bill-members" as BillStep, label: fieldErrors.payer, action: "回名單" }
            : fieldErrors.split
              ? { target: "bill-split" as BillStep, label: "有品項沒人分擔", action: "回分帳" }
              : fieldErrors.signal && "members" in fieldErrors.signal
                ? { target: "bill-members" as BillStep, label: fieldErrors.signal.members, action: "回名單" }
                : null;

  const header = (
    <div className="mb-2 flex items-center justify-between">
      <BackButton onClick={handleBack} />
      <div className="flex items-center gap-1.5" aria-hidden="true">
        {BILL_STEPS.map((s, index) => (
          <span
            key={s}
            className={`h-1.5 rounded-full transition-all duration-200 ${
              index === stepIndex
                ? "w-4 bg-[var(--text)]"
                : index < stepIndex
                  ? "w-1.5 bg-[var(--muted)]"
                  : "w-1.5 bg-[var(--control)]"
            }`}
          />
        ))}
      </div>
    </div>
  );

  if (step === "bill-items") {
    const pickedItems = draft.items.filter((item) => pickedItemIds?.has(item.id));
    const allItemsPicked = pickedItems.length === draft.items.length;
    return (
      <div key="bill-items" className="flex flex-1 flex-col page-enter">
        {header}

        {hasReceiptMismatch ? (
          <Banner tone="warning" className="stagger-item mb-4">
            品項加總 {formatAmount(itemsTotal)}，收據{" "}
            {formatAmount(draft.receiptTotal ?? 0)}
          </Banner>
        ) : null}

        <h1
          className="stagger-item mb-5 text-[28px] font-bold leading-[1.2] tracking-[-0.015em]"
          style={{ ["--i" as string]: 0 }}
        >
          品項
        </h1>

        <div
          className="stagger-item relative space-y-5 pb-24"
          style={{ ["--i" as string]: 1 }}
        >
          <EggCat cue={receiptCat.phase} />
          <div>
            <label
              htmlFor="bill-room-name"
              className="mb-1.5 block text-[13px] text-[var(--faint)]"
            >
              房間名稱
            </label>
            <input
              id="bill-room-name"
              type="text"
              value={draft.name}
              maxLength={ROOM_NAME_MAX_LENGTH}
              onChange={(event) => {
                setDraft((prev) => ({ ...prev, name: event.target.value }));
                if (fieldErrors.name) {
                  setFieldErrors((prev) => ({ ...prev, name: undefined }));
                }
              }}
              placeholder="週五聚餐"
              aria-invalid={fieldErrors.name ? true : undefined}
              className="w-full border-0 border-b border-[var(--line-bright)] bg-transparent px-0 py-2 text-[20px] font-semibold text-[var(--text)] outline-none transition-colors placeholder:font-normal placeholder:text-[var(--faint)] focus:border-[var(--accent)]"
            />
            {fieldErrors.name ? (
              <p className="mt-1.5 text-[13px] text-[var(--bad)]" role="alert">
                {fieldErrors.name}
              </p>
            ) : null}
          </div>

          <div>
            <div className="grid grid-cols-[1fr_104px_auto] items-center gap-2">
              <input
                ref={itemNameRef}
                type="text"
                value={itemNameInput}
                onChange={(event) => {
                  setItemNameInput(event.target.value);
                  if (itemInputError) {
                    setItemInputError(null);
                  }
                }}
                onCompositionStart={() => setItemComposing(true)}
                onCompositionEnd={() => setItemComposing(false)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !itemComposing) {
                    event.preventDefault();
                    handleAddItem();
                  }
                }}
                placeholder="品項"
                aria-label="品項名稱"
                className="input-field h-11 min-w-0 px-3"
              />
              <input
                type="text"
                inputMode="numeric"
                value={itemPriceInput}
                onChange={(event) => {
                  setItemPriceInput(event.target.value);
                  if (itemInputError) {
                    setItemInputError(null);
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    handleAddItem();
                  }
                }}
                placeholder="價格"
                aria-label="品項價格"
                className="input-field h-11 min-w-0 px-2.5 text-right"
              />
              <button
                type="button"
                onClick={handleAddItem}
                className="btn-base h-11 shrink-0 px-3.5 text-[14px]"
              >
                新增
              </button>
            </div>
            {itemInputError ? (
              <p className="mt-1.5 text-[13px] text-[var(--bad)]" role="alert">
                {itemInputError}
              </p>
            ) : null}
          </div>

          {draft.items.length === 0 ? (
            <EmptyState title="沒有品項" />
          ) : (
            <div>
              <div className="flex min-h-[44px] items-center justify-end gap-5">
                {pickedItemIds ? (
                  <>
                    <TextButton
                      className="mr-auto"
                      onClick={() =>
                        setPickedItemIds(
                          new Set(allItemsPicked ? [] : draft.items.map((item) => item.id)),
                        )
                      }
                    >
                      {allItemsPicked ? "取消全選" : "全選"}
                    </TextButton>
                    <TextButton onClick={() => setPickedItemIds(null)}>取消</TextButton>
                  </>
                ) : (
                  <>
                    <TextButton
                      onClick={() => {
                        setEditingId(null);
                        setPickedItemIds(new Set());
                      }}
                    >
                      選取
                    </TextButton>
                    <TextButton onClick={() => setClearItemsOpen(true)}>全部清除</TextButton>
                  </>
                )}
              </div>
              <List values={1} lead={pickedItemIds !== null} trail={pickedItemIds === null}>
                {draft.items.map((item) => {
                  const row = {
                    name: item.name,
                    tag: quantityTag(item.quantity),
                    values: [formatAmount(item.price)],
                  };
                  if (pickedItemIds) {
                    const picked = pickedItemIds.has(item.id);
                    return (
                      <ListRow
                        key={item.id}
                        {...row}
                        lead={<CheckBox checked={picked} />}
                        role="checkbox"
                        checked={picked}
                        onClick={() => togglePickedItem(item.id)}
                      />
                    );
                  }
                  if (editingId === item.id) {
                    return (
                      <ListFull key={item.id} keepTrail>
                        <BillItemEditor
                          item={item}
                          onSave={(patch) => {
                            setDraft((prev) => updateBillItem(prev, item.id, patch));
                            setEditingId(null);
                          }}
                          onCancel={() => setEditingId(null)}
                        />
                      </ListFull>
                    );
                  }
                  return (
                    <ListRow
                      key={item.id}
                      {...row}
                      ariaLabel={`修改 ${item.name}`}
                      onClick={() => setEditingId(item.id)}
                      actions={
                        <RowIconButton
                          onClick={() => handleRemoveItems(new Set([item.id]))}
                          ariaLabel={`移除 ${item.name}`}
                        >
                          <CloseIcon className="h-4 w-4" />
                        </RowIconButton>
                      }
                    />
                  );
                })}
                <ListRow name="小計" tone="total" values={[formatAmount(itemsTotal)]} strong />
              </List>
            </div>
          )}

          <div data-cat="home">
            <Collapsible
              label="AI 讀收據"
              variant="chevron"
              open={receiptOpen}
              onOpenChange={setReceiptOpen}
              className="border-t border-[var(--line)] pt-1"
            >
              <div
                className="space-y-3 pt-1"
                onClickCapture={(event) => {
                  if (receiptCat.busy) {
                    event.preventDefault();
                    event.stopPropagation();
                    receiptCat.skip();
                  }
                }}
              >
                <div data-cat="prompt">
                  <Copyable
                    onCopied={receiptCat.fetchPrompt}
                    value={RECEIPT_PROMPT}
                    label="Prompt"
                    ariaLabel="複製 AI 讀收據 prompt"
                  />
                </div>

                <div data-cat="text">
                  <textarea
                    ref={receiptTextareaRef}
                    value={receiptText}
                    onChange={(event) => {
                      setReceiptText(event.target.value);
                      if (receiptCat.busy) {
                        receiptCat.rest();
                      }
                      if (receiptError) {
                        setReceiptError(null);
                      }
                    }}
                    onPaste={() => {
                      window.setTimeout(() => {
                        const value = receiptTextareaRef.current?.value ?? "";
                        if (value.trim().length > 0) {
                          parseReceipt(value);
                        }
                      }, 0);
                    }}
                    rows={4}
                    placeholder="貼上 JSON 或 CSV"
                    aria-label="收據內容"
                    className="block w-full resize-y rounded-[var(--r-control)] border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2.5 text-[14px] text-[var(--text)] outline-none transition-colors placeholder:text-[var(--faint)] focus:border-[var(--accent)]"
                  />
                  </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,.csv,application/json,text/csv,text/plain"
                  onChange={(event) => void handleReceiptFileChange(event)}
                  className="sr-only"
                  aria-label="選擇收據檔案"
                />

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="btn-base btn-sm flex-1"
                  >
                    選檔案
                  </button>
                  <button
                    type="button"
                    onClick={() => parseReceipt(receiptText)}
                    className="btn-base btn-sm flex-1"
                  >
                    預覽
                  </button>
                </div>

                {receiptError ? (
                  <div data-cat-look="error">
                    <Banner tone="error">{receiptError}</Banner>
                  </div>
                ) : null}

                {receiptPreview ? (
                  <div
                    data-cat="preview"
                    className="rounded-[var(--r-card)] border border-[var(--line)] bg-[var(--surface)] p-4"
                  >
                    {receiptPreview.totalMismatch ? (
                      <div data-cat-look="mismatch">
                        <Banner tone="warning" className="mb-3">
                          品項加總 {formatAmount(receiptPreview.itemsTotal)}，收據{" "}
                          {formatAmount(receiptPreview.receiptTotal ?? 0)}
                        </Banner>
                      </div>
                    ) : null}

                    <div className="max-h-[220px] overflow-y-auto">
                      <List values={1} dense>
                        {receiptPreview.items.map((item, idx) => (
                          <ListRow
                            key={`${item.name}-${idx}`}
                            name={item.name}
                            tag={quantityTag(item.quantity)}
                            values={[formatAmount(item.price)]}
                          />
                        ))}
                      </List>
                    </div>
                    {/* 加總放在捲動區外面，品項很多時也看得到 */}
                    <List values={1} dense className="border-t border-[var(--line)]">
                      <ListRow
                        name="加總"
                        tone="total"
                        values={[formatAmount(receiptPreview.itemsTotal)]}
                        strong
                      />
                    </List>

                    <div className="mt-3 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setReceiptPreview(null);
                          setReceiptError(null);
                          receiptCat.rest();
                        }}
                        className="btn-base btn-sm flex-1"
                      >
                        取消
                      </button>
                      {draft.items.length > 0 ? (
                        <>
                          <button
                            type="button"
                            onClick={() => handleApplyReceipt("append")}
                            className="btn-base btn-sm flex-1"
                          >
                            加入
                          </button>
                          <button
                            type="button"
                            onClick={() => handleApplyReceipt("replace")}
                            className="btn-base btn-primary btn-sm flex-1"
                          >
                            取代
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleApplyReceipt("replace")}
                          className="btn-base btn-primary btn-sm flex-1"
                        >
                          套用
                        </button>
                      )}
                    </div>
                  </div>
                ) : null}
              </div>
            </Collapsible>
          </div>
        </div>

        <div className="flex-1" />

        <div className="sticky bottom-0 -mx-5 border-t border-[var(--line)]/70 bg-[var(--bg)]/90 px-5 pt-3 pb-[max(16px,env(safe-area-inset-bottom))] backdrop-blur-md">
          {pickedItemIds ? (
            <button
              type="button"
              disabled={pickedItems.length === 0}
              onClick={() => handleRemoveItems(new Set(pickedItems.map((item) => item.id)))}
              className="btn-base btn-danger w-full"
            >
              刪除
            </button>
          ) : (
            <button
              type="button"
              onClick={handleNextFromItems}
              className="btn-base btn-primary w-full"
            >
              下一步
            </button>
          )}
        </div>

        <Modal
          open={clearItemsOpen}
          confirm
          title="清除品項確認"
          onClose={() => setClearItemsOpen(false)}
          actions={
            <>
              <button
                type="button"
                onClick={() => setClearItemsOpen(false)}
                className="btn-base flex-1"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() =>
                  handleRemoveItems(new Set(draft.items.map((item) => item.id)))
                }
                className="btn-base btn-danger flex-1"
              >
                全部清除
              </button>
            </>
          }
        >
          {draft.items.length} 筆品項
        </Modal>
      </div>
    );
  }

  if (step === "bill-members") {
    return (
      <div key="bill-members" className="relative flex flex-1 flex-col page-enter">
        <EggCat />
        {header}

        <h1
          className="stagger-item mb-5 text-[28px] font-bold leading-[1.2] tracking-[-0.015em]"
          style={{ ["--i" as string]: 0 }}
        >
          名單
        </h1>

        <div className="stagger-item pb-24" style={{ ["--i" as string]: 1 }}>
          <List lead trail>
            {draft.members.map((member) => {
              const isPayer = draft.payerId === member.id;
              if (editingId === member.id) {
                return (
                  <ListFull key={member.id}>
                    <BillMemberEditor
                      member={member}
                      others={draft.members.filter((entry) => entry.id !== member.id)}
                      onSave={(name) => {
                        setDraft((prev) => renameBillMember(prev, member.id, name));
                        setEditingId(null);
                      }}
                      onCancel={() => setEditingId(null)}
                    />
                  </ListFull>
                );
              }
              return (
                <ListRow
                  key={member.id}
                  lead={<RadioDot checked={isPayer} />}
                  name={member.name}
                  tag={isPayer ? "我" : undefined}
                  role="radio"
                  checked={isPayer}
                  onClick={() => {
                    setDraft((prev) => ({
                      ...prev,
                      payerId: member.id,
                      roundUpMemberIds: prev.roundUpMemberIds.filter((id) => id !== member.id),
                    }));
                    setFieldErrors((prev) => ({ ...prev, payer: undefined }));
                  }}
                  actions={
                    <>
                      <RowIconButton
                        onClick={() => setEditingId(member.id)}
                        ariaLabel={`修改 ${member.name}`}
                      >
                        <EditIcon className="h-4 w-4" />
                      </RowIconButton>
                      <RowIconButton
                        onClick={() => handleRemoveMember(member.id)}
                        ariaLabel={`移除 ${member.name}`}
                      >
                        <CloseIcon className="h-4 w-4" />
                      </RowIconButton>
                    </>
                  }
                />
              );
            })}
            <ListFull>
              <MemberNameInput
                value={memberInput}
                onChange={(value) => {
                  setMemberInput(value);
                  setMemberInputError(null);
                }}
                onAdd={handleAddMember}
              />
            </ListFull>
          </List>

          {memberInputError ? (
            <p className="mt-2 text-[13px] text-[var(--bad)]" role="alert">
              {memberInputError}
            </p>
          ) : null}
          {fieldErrors.members ? (
            <p className="mt-2 text-[13px] text-[var(--bad)]" role="alert">
              {fieldErrors.members}
            </p>
          ) : null}
        </div>

        <div className="flex-1" />

        <div data-cat="home" className="sticky bottom-0 -mx-5 border-t border-[var(--line)]/70 bg-[var(--bg)]/90 px-5 pt-3 pb-[max(16px,env(safe-area-inset-bottom))] backdrop-blur-md">
          <button
            type="button"
            onClick={handleNextFromMembers}
            className="btn-base btn-primary w-full"
          >
            下一步
          </button>
        </div>
      </div>
    );
  }

  if (step === "bill-split") {
    return (
      <BillSplitStep
        draft={draft}
        setDraft={setDraft}
        header={header}
        onBackToItems={() => onNavigateStep("bill-items", "back")}
        onNext={() => {
          setFieldErrors((prev) => ({ ...prev, split: undefined }));
          onNavigateStep("bill-options", "forward");
        }}
      />
    );
  }

  const draftSummary = calculateBillDraftSummary(draft);
  const eligibleRoundUpSet = new Set(
    draftSummary?.roundUpEligibleMemberIds ?? [],
  );
  const unclaimedTotal = sumUnclaimedItems(draft);
  const hasClaimable = draft.items.some((item) => item.claimable);
  const roundUpMode = getBillRoundUpMode(draft);
  const roundUpModes = hasClaimable
    ? (["payer", "all"] as const)
    : (["payer", "fill", "all"] as const);
  const activeRoundUpIds = draftSummary
    ? resolveBillRoundUpMemberIds(draft, draftSummary)
    : [];
  const roundUpMembers = draft.members.filter(
    (member) => member.id !== draft.payerId && eligibleRoundUpSet.has(member.id),
  );
  const roundUpAmounts = formatColumn(
    roundUpMembers.map((member) => draftSummary?.memberRawTotals[member.id] ?? 0),
  );
  const roundUpModeLabel: Record<BillRoundUpMode, string> = {
    payer: "付款人吸收",
    fill: "補到沒有缺額",
    all: "無條件進位，會多付",
    custom: "自訂",
  };

  return (
    <form
      key="bill-options"
      onSubmit={handleSubmit}
      noValidate
      className="relative flex flex-1 flex-col page-enter"
    >
      <EggCat />
      {header}

      <h1
        className="stagger-item mb-5 text-[28px] font-bold leading-[1.2] tracking-[-0.015em]"
        style={{ ["--i" as string]: 0 }}
      >
        確認明細
      </h1>

      {draftSummary ? (
        <List
          label="每人金額"
          values={1}
          className="stagger-item mb-6"
          style={{ ["--i" as string]: 1 }}
        >
          {draft.members.map((member) => {
            const isPayer = draft.payerId === member.id;
            const amount = draftSummary.memberTotals[member.id] ?? 0;
            const rawAmount = draftSummary.memberRawTotals[member.id] ?? amount;
            return (
              <ListRow
                key={member.id}
                name={member.name}
                tag={
                  isPayer
                    ? `我${unclaimedTotal > 0 ? `　含未認領 ${formatAmount(unclaimedTotal)}` : ""}`
                    : eligibleRoundUpSet.has(member.id)
                      ? formatAmount(rawAmount)
                      : undefined
                }
                values={[formatAmount(amount)]}
                strong="bold"
              />
            );
          })}
          <ListRow
            name="總額"
            tag={
              draft.serviceFeeEnabled && draftSummary.serviceFee !== 0
                ? `含服務費 ${formatAmount(draftSummary.serviceFee)}`
                : undefined
            }
            tone="total"
            values={[formatAmount(draftSummary.total)]}
            strong
          />
        </List>
      ) : null}

      <div
        className="stagger-item divide-y divide-[var(--line)] border-t border-b border-[var(--line)] pb-2"
        style={{ ["--i" as string]: 2 }}
      >
        {draftSummary &&
        (hasClaimable || draftSummary.roundUpEligibleMemberIds.length > 0) ? (
          <div className="py-1">
            <Collapsible
              label="差額處理"
              prominent
              summary={roundUpModeLabel[roundUpMode]}
            >
              <div className="pb-2">
                <List role="radiogroup" label="差額處理" trail dense>
                  {roundUpModes.map((mode) => (
                    <ListRow
                      key={mode}
                      name={roundUpModeLabel[mode]}
                      trail={<RadioDot checked={roundUpMode === mode} />}
                      role="radio"
                      checked={roundUpMode === mode}
                      onClick={() => setDraft((prev) => setBillRoundUpMode(prev, mode))}
                    />
                  ))}
                </List>
                {hasClaimable ? null : (
                  <List
                    values={1}
                    trail
                    dense
                    className="mt-2 border-t border-[var(--line)]"
                  >
                    {roundUpMembers.map((member, index) => {
                      const checked = activeRoundUpIds.includes(member.id);
                      return (
                        <ListRow
                          key={member.id}
                          name={member.name}
                          values={[roundUpAmounts[index]]}
                          trail={<CheckBox checked={checked} />}
                          role="checkbox"
                          checked={checked}
                          onClick={() =>
                            setDraft((prev) =>
                              toggleBillMemberRoundUp(prev, member.id, activeRoundUpIds),
                            )
                          }
                        />
                      );
                    })}
                  </List>
                )}
              </div>
            </Collapsible>
          </div>
        ) : null}

        <div className="py-1">
          <Collapsible
            label="服務費"
            variant="switch"
            open={draft.serviceFeeEnabled}
            onOpenChange={(nextOpen) => {
              setDraft((prev) => ({ ...prev, serviceFeeEnabled: nextOpen }));
              if (!nextOpen && fieldErrors.serviceFee) {
                setFieldErrors((prev) => ({ ...prev, serviceFee: undefined }));
              }
            }}
          >
            <div className="pb-2">
              <div className="flex items-center gap-2.5">
                <div className="w-24 shrink-0">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={draft.serviceFeeText}
                    onChange={(event) => {
                      setDraft((prev) => ({
                        ...prev,
                        serviceFeeText: event.target.value,
                      }));
                      if (fieldErrors.serviceFee) {
                        setFieldErrors((prev) => ({
                          ...prev,
                          serviceFee: undefined,
                        }));
                      }
                    }}
                    aria-label="服務費百分比"
                    className="input-field h-11 px-3 text-right"
                  />
                </div>
                <span className="text-[15px] text-[var(--muted)]">%</span>
              </div>
              {fieldErrors.serviceFee ? (
                <p className="mt-1.5 text-[13px] text-[var(--bad)]" role="alert">
                  {fieldErrors.serviceFee}
                </p>
              ) : null}
            </div>
          </Collapsible>
        </div>

        <div className="py-1">
          <Collapsible
            label="匿名投票"
            variant="switch"
            open={draft.signalEnabled}
            onOpenChange={(nextOpen) => {
              if (!nextOpen && draft.questions.some((question) => question.locked)) {
                showToast("有人投過了，不能關掉");
                return;
              }
              setDraft((prev) => ({ ...prev, signalEnabled: nextOpen }));
              if (!nextOpen && fieldErrors.signal) {
                setFieldErrors((prev) => ({ ...prev, signal: undefined }));
              }
            }}
          >
            <div className="pb-3">
              {draft.members.length < MIN_QUESTION_MEMBERS ? (
                <Banner tone="warning">
                  至少 {MIN_QUESTION_MEMBERS} 人才能加匿名投票
                </Banner>
              ) : (
                <QuestionDraftList
                  questions={draft.questions}
                  expectedTotal={draft.members.length}
                  templates={templates}
                  openThresholdIds={openThresholdIds}
                  onToggleThreshold={(id, open) =>
                    setOpenThresholdIds((prev) => ({ ...prev, [id]: open }))
                  }
                  questionErrors={signalErrors?.questions ?? {}}
                  formError={signalErrors?.form}
                  onAddQuestion={() => {
                    const currentDraft = store.get();
                    if (currentDraft.questions.length >= MAX_ROOM_QUESTIONS) {
                      return;
                    }
                    const id = `bq-${getNextDraftSeq(currentDraft.questions, "bq-", 2)}`;
                    setDraft((prev) => ({
                      ...prev,
                      questions: [...prev.questions, createDraftQuestion(id)],
                    }));
                  }}
                  onRemoveQuestion={(id) => {
                    if (draft.questions.length <= 1) {
                      return;
                    }
                    setDraft((prev) => ({
                      ...prev,
                      questions: prev.questions.filter((q) => q.id !== id),
                    }));
                    setOpenThresholdIds((prev) => {
                      if (!(id in prev)) {
                        return prev;
                      }
                      const next = { ...prev };
                      delete next[id];
                      return next;
                    });
                  }}
                  onUpdateQuestion={(id, updater) => {
                    setDraft((prev) => ({
                      ...prev,
                      questions: prev.questions.map((q) =>
                        q.id === id ? updater(q) : q,
                      ),
                    }));
                    setFieldErrors((prev) => {
                      if (!prev.signal || !("questions" in prev.signal)) {
                        return prev;
                      }
                      if (!prev.signal.questions[id] && !prev.signal.form) {
                        return prev;
                      }
                      const nextQuestions = { ...prev.signal.questions };
                      delete nextQuestions[id];
                      return {
                        ...prev,
                        signal:
                          Object.keys(nextQuestions).length > 0
                            ? { questions: nextQuestions }
                            : undefined,
                      };
                    });
                  }}
                />
              )}
            </div>
          </Collapsible>
        </div>

        <div className="py-1">
          <Collapsible
            label="付款資訊"
            variant="switch"
            open={draft.paymentEnabled}
            onOpenChange={(nextOpen) => {
              const blank = !draft.bankCode.trim() && !draft.account.trim();
              const lastUsed = nextOpen && blank ? readSavedPayments()[0] : undefined;
              setDraft((prev) => ({ ...prev, ...lastUsed, paymentEnabled: nextOpen }));
              if (!nextOpen && fieldErrors.payment) {
                setFieldErrors((prev) => ({ ...prev, payment: undefined }));
              }
            }}
          >
            <PaymentFields
              value={{ bankCode: draft.bankCode, account: draft.account }}
              errors={fieldErrors.payment}
              onChange={(patch) => {
                setDraft((prev) => ({ ...prev, ...patch }));
                setFieldErrors((prev) => {
                  if (!prev.payment) {
                    return prev;
                  }
                  const payment = { ...prev.payment };
                  for (const key of Object.keys(patch) as (keyof typeof patch)[]) {
                    delete payment[key];
                  }
                  return { ...prev, payment };
                });
              }}
            />
          </Collapsible>
        </div>
      </div>

      <div className="min-h-6 flex-1" />

      <div data-cat="home" className="sticky bottom-0 -mx-5 border-t border-[var(--line)]/70 bg-[var(--bg)]/90 px-5 pt-3 pb-[max(16px,env(safe-area-inset-bottom))] backdrop-blur-md">
        {previousStepIssue ? (
          <Banner
            tone="error"
            className="mb-3"
            action={
              <button
                type="button"
                onClick={() => onNavigateStep(previousStepIssue.target, "back")}
                className="text-[13px] font-semibold underline underline-offset-4"
              >
                {previousStepIssue.action}
              </button>
            }
          >
            {previousStepIssue.label}
          </Banner>
        ) : null}
        {submitError ? (
          <Banner tone="error" className="mb-3">
            {submitError}
          </Banner>
        ) : null}
        <button
          type="submit"
          disabled={submitting}
          className="btn-base btn-primary w-full"
        >
          {submitting ? "儲存中" : "儲存"}
        </button>
      </div>
    </form>
  );
}
