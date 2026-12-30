"use client";

import { useState, type ReactNode } from "react";
import { formatAmount, formatColumn } from "@/components/bill-view";
import { CheckBox } from "@/components/check-box";
import {
  calculateBillDraftItemShares,
  isBillItemUnassigned,
  setBillItemQuantity,
  setBillItemsClaimable,
  toggleBillItemMode,
  type BillDraft,
  type BillItemDraft,
} from "@/components/client/bill-form";
import {
  assignShares,
  clampCount,
  getItemCounts,
  getMemberCounts,
  getMemberPicks,
  getSplitLabel,
  hasAnyShare,
  isDefaultSplit,
  isEqualSplit,
  setItemCount,
  setItemsWeights,
  splitItemsBetween,
} from "@/components/client/bill-split";
import { EggCat } from "@/components/egg-cat";
import { EmptyState } from "@/components/empty-state";
import { EqualIcon, ListIcon, PersonIcon, RatioIcon } from "@/components/icons";
import { List, ListRow } from "@/components/list";
import { Modal } from "@/components/modal";
import { SplitCell } from "@/components/split-cell";
import { Stepper } from "@/components/stepper";
import { TextButton } from "@/components/text-button";
import { Tooltip } from "@/components/tooltip";
import { ITEM_QUANTITY_MAX } from "@/lib/validation/room";

interface BillSplitStepProps {
  draft: BillDraft;
  setDraft: (updater: (prev: BillDraft) => BillDraft) => void;
  header: ReactNode;
  onBackToItems: () => void;
  onNext: () => void;
}

/** 只有圖示的切換按鈕。 */
function IconToggle({
  label,
  align,
  onClick,
  children,
}: {
  label: string;
  align: "start" | "end";
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip content={label} align={align}>
      <button
        type="button"
        aria-label={label}
        onClick={onClick}
        className="inline-flex h-8 w-10 items-center justify-center rounded-full bg-[var(--control)] text-[var(--text)] transition-all duration-150 hover:bg-[var(--control-hover)] active:scale-90 [&>svg]:h-[15px] [&>svg]:w-[15px]"
      >
        {children}
      </button>
    </Tooltip>
  );
}

/** 平分和按比例的切換，圖示是現在的分法。 */
function SplitModeButton({ isRatio, onClick }: { isRatio: boolean; onClick: () => void }) {
  return (
    <IconToggle label={isRatio ? "按比例" : "平分"} align="end" onClick={onClick}>
      {isRatio ? <RatioIcon /> : <EqualIcon />}
    </IconToggle>
  );
}

interface AssignSheetProps {
  items: BillItemDraft[];
  draft: BillDraft;
  setDraft: BillSplitStepProps["setDraft"];
  onClose: () => void;
  onDone: () => void;
}

/** 把選好的品項一次分給好幾個人。原本不一樣的人先標成一半，沒去動就維持原樣。 */
function AssignSheet({ items, draft, setDraft, onClose, onDone }: AssignSheetProps) {
  const { members } = draft;
  const startsAsRatio = !items.every(isEqualSplit);
  const [isRatio, setIsRatio] = useState(startsAsRatio);
  /** 按過切換圖示，套用時每個品項都換成畫面上的分法。沒按過就各自維持原本的。 */
  const [switched, setSwitched] = useState(false);
  const [counts, setCounts] = useState(() => getMemberCounts(items, members));
  const originalPicks = getMemberPicks(items, members);
  const picks = Object.fromEntries(
    members.map(({ id }) => {
      const count = counts[id];
      return [id, count === "mixed" ? originalPicks[id] : count > 0];
    }),
  );
  const allPicked = members.every(({ id }) => picks[id] === true);

  const setCount = (id: string, count: number) =>
    setCounts((prev) => ({ ...prev, [id]: clampCount(count) }));

  const handleApply = () => {
    const ids = new Set(items.map((item) => item.id));
    setDraft((prev) =>
      isRatio
        ? setItemsWeights(prev, ids, counts, switched)
        : splitItemsBetween(prev, ids, picks, switched),
    );
    onDone();
  };

  return (
    <Modal
      open
      title={items.length === 1 ? items[0].name : `${items.length} 筆品項`}
      onClose={onClose}
      actions={
        <>
          <button type="button" onClick={onClose} className="btn-base flex-1">
            取消
          </button>
          <button type="button" onClick={handleApply} className="btn-base btn-primary flex-1">
            套用
          </button>
        </>
      }
    >
      <div className="flex min-h-[44px] items-center justify-between gap-3">
        <TextButton
          onClick={() =>
            members.forEach(({ id }) => {
              if (allPicked || picks[id] !== true) {
                setCount(id, allPicked ? 0 : 1);
              }
            })
          }
        >
          {allPicked ? "全部清除" : "全選"}
        </TextButton>
        <SplitModeButton
          isRatio={isRatio}
          onClick={() => {
            setIsRatio(!isRatio);
            setSwitched(true);
          }}
        />
      </div>
      <div className="-mx-2.5 max-h-[45dvh] overflow-y-auto px-2.5">
        <List trail dense>
        {members.map((member) => (
          <SplitCell
            key={member.id}
            label={member.name}
            tag={draft.payerId === member.id ? "我" : undefined}
            ariaLabel={member.name}
            count={
              isRatio
                ? counts[member.id]
                : picks[member.id] === "mixed"
                  ? "mixed"
                  : Number(picks[member.id])
            }
            counted={isRatio}
            onChange={(next) => setCount(member.id, next)}
          />
        ))}
        </List>
      </div>
    </Modal>
  );
}

/** 建房的「分帳」：可以一個品項一個品項分，也可以一個人一個人勾，或選好幾個品項一次分。 */
export function BillSplitStep({
  draft,
  setDraft,
  header,
  onBackToItems,
  onNext,
}: BillSplitStepProps) {
  const [byMember, setByMember] = useState(false);
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({});
  /** 選取模式勾了哪些品項，null 是沒在選取。 */
  const [pickedIds, setPickedIds] = useState<ReadonlySet<string> | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);

  const { items, members } = draft;
  const pickedItems = items.filter((item) => pickedIds?.has(item.id));
  const allClaimable = pickedItems.length > 0 && pickedItems.every((item) => item.claimable);
  const sharesByItem = new Map(
    items.map((item) => [item.id, calculateBillDraftItemShares(item, members, draft.payerId)]),
  );

  const handleNext = () => {
    const missing = items.filter((item) => isBillItemUnassigned(item, members));
    if (missing.length > 0) {
      setPickedIds(null);
      setByMember(false);
      setOpenIds((prev) => ({
        ...prev,
        ...Object.fromEntries(missing.map((item) => [item.id, true])),
      }));
      // 等清單換回依品項分、展開之後再捲過去
      requestAnimationFrame(() =>
        document
          .getElementById(`split-${missing[0].id}`)
          ?.scrollIntoView({ behavior: "smooth", block: "center" }),
      );
      return;
    }
    onNext();
  };

  const handleClear = () => {
    setDraft((prev) => assignShares(prev, false));
    setClearOpen(false);
  };

  const togglePicked = (id: string) =>
    setPickedIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });

  const expandRow = (id: string, children: ReactNode) => ({
    open: Boolean(openIds[id]),
    onToggle: () => setOpenIds((prev) => ({ ...prev, [id]: !prev[id] })),
    children: <div className="pb-2">{children}</div>,
  });

  const renderItem = (item: BillItemDraft) => {
    const row = {
      name: item.name,
      tag: getSplitLabel(item, members),
      values: [formatAmount(item.price)],
    };
    if (pickedIds) {
      const picked = pickedIds.has(item.id);
      return (
        <ListRow
          key={item.id}
          {...row}
          lead={<CheckBox checked={picked} />}
          role="checkbox"
          checked={picked}
          ariaLabel={item.name}
          onClick={() => togglePicked(item.id)}
        />
      );
    }

    const counts = getItemCounts(item);
    const shares = sharesByItem.get(item.id);
    const amounts = shares && formatColumn(members.map(({ id }) => shares[id] ?? 0));
    const unassigned = isBillItemUnassigned(item, members);
    const allOn = members.every(({ id }) => (counts[id] ?? 0) > 0);
    const only = new Set([item.id]);
    return (
      <ListRow
        key={item.id}
        id={`split-${item.id}`}
        {...row}
        expand={expandRow(
          item.id,
          <>
            <div className="mb-2 flex min-h-8 items-center justify-between gap-3">
              <TextButton
                ariaLabel={`${item.name} ${allOn ? "全部清除" : "全選"}`}
                onClick={() => setDraft((prev) => assignShares(prev, !allOn, { itemIds: only }))}
              >
                {allOn ? "全部清除" : "全選"}
              </TextButton>
              {unassigned ? (
                <span className="flex-1 text-[13px] text-[var(--bad)]" role="alert">
                  至少要有一個人
                </span>
              ) : null}
              {item.claimable ? null : (
                <SplitModeButton
                  isRatio={item.splitMode === "ratio"}
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      items: prev.items.map((entry) =>
                        entry.id === item.id ? toggleBillItemMode(entry) : entry,
                      ),
                    }))
                  }
                />
              )}
            </div>
            <List values={1} trail dense>
              {members.map((member, index) => (
                <SplitCell
                  key={member.id}
                  label={member.name}
                  tag={draft.payerId === member.id ? "我" : undefined}
                  amount={amounts?.[index] ?? "—"}
                  ariaLabel={`${item.name} ${member.name}`}
                  count={counts[member.id] ?? 0}
                  counted={item.claimable || item.splitMode === "ratio"}
                  onChange={(next) =>
                    setDraft((prev) => setItemCount(prev, item.id, member.id, next))
                  }
                />
              ))}
              <ListRow
                name="讓大家認領"
                tone="muted"
                trail={<CheckBox checked={item.claimable} />}
                role="checkbox"
                checked={item.claimable}
                ariaLabel={`${item.name} 讓大家認領`}
                onClick={() =>
                  setDraft((prev) => setBillItemsClaimable(prev, only, !item.claimable))
                }
              />
              {item.claimable ? (
                <ListRow
                  name="數量"
                  tone="muted"
                  actions={
                    <Stepper
                      value={item.quantity}
                      min={1}
                      max={ITEM_QUANTITY_MAX}
                      editable
                      ariaLabel={`${item.name} 數量`}
                      onChange={(next) =>
                        setDraft((prev) => setBillItemQuantity(prev, item.id, next))
                      }
                    />
                  }
                />
              ) : null}
            </List>
          </>,
        )}
      />
    );
  };

  const memberTotals = formatColumn(
    members.map(({ id }) =>
      items.reduce((sum, item) => sum + (sharesByItem.get(item.id)?.[id] ?? 0), 0),
    ),
  );

  const renderMember = ({ id, name }: BillDraft["members"][number], index: number) => {
    const only = new Set([id]);
    const allOn = items.every((item) => (getItemCounts(item)[id] ?? 0) > 0);
    const amounts = formatColumn(items.map((item) => sharesByItem.get(item.id)?.[id] ?? 0));
    return (
      <ListRow
        key={id}
        id={`split-${id}`}
        name={name}
        values={[memberTotals[index]]}
        expand={expandRow(
          id,
          <>
            <div className="mb-2 flex min-h-8 items-center">
              <TextButton
                ariaLabel={`${name} ${allOn ? "全部清除" : "全選"}`}
                onClick={() =>
                  setDraft((prev) => assignShares(prev, !allOn, { memberIds: only }))
                }
              >
                {allOn ? "全部清除" : "全選"}
              </TextButton>
            </div>
            <List values={1} trail dense>
              {items.map((item, itemIndex) => (
                <SplitCell
                  key={item.id}
                  label={item.name}
                  tag={item.claimable ? "認領" : undefined}
                  amount={amounts[itemIndex]}
                  ariaLabel={`${name} ${item.name}`}
                  count={getItemCounts(item)[id] ?? 0}
                  counted={item.claimable || item.splitMode === "ratio"}
                  onChange={(next) => setDraft((prev) => setItemCount(prev, item.id, id, next))}
                />
              ))}
            </List>
          </>,
        )}
      />
    );
  };

  const toolbar = pickedIds ? (
    <>
      <TextButton
        onClick={() =>
          setPickedIds(
            new Set(pickedItems.length === items.length ? [] : items.map((item) => item.id)),
          )
        }
      >
        {pickedItems.length === items.length ? "取消全選" : "全選"}
      </TextButton>
      <TextButton onClick={() => setPickedIds(null)}>取消</TextButton>
    </>
  ) : (
    <>
      <IconToggle
        label={byMember ? "依品項分" : "依人分"}
        align="start"
        onClick={() => setByMember(!byMember)}
      >
        {byMember ? <ListIcon /> : <PersonIcon />}
      </IconToggle>
      <div className="flex gap-5">
        {byMember ? null : (
          <TextButton
            onClick={() => {
              setPickedIds(new Set());
              setOpenIds({});
            }}
          >
            選取
          </TextButton>
        )}
        {hasAnyShare(items) ? (
          <TextButton
            onClick={() => (isDefaultSplit(draft) ? handleClear() : setClearOpen(true))}
          >
            全部清除
          </TextButton>
        ) : items.every((item) => item.claimable) ? null : (
          <TextButton
            onClick={() =>
              setDraft((prev) =>
                assignShares(prev, true, {
                  itemIds: new Set(
                    prev.items.filter((item) => !item.claimable).map((item) => item.id),
                  ),
                }),
              )
            }
          >
            全選
          </TextButton>
        )}
      </div>
    </>
  );

  return (
    <div key="bill-split" className="relative flex flex-1 flex-col page-enter">
      <EggCat />
      {header}

      <h1
        className="stagger-item mb-5 text-[28px] font-bold leading-[1.2] tracking-[-0.015em]"
        style={{ ["--i" as string]: 0 }}
      >
        分帳
      </h1>

      <div className="stagger-item pb-24" style={{ ["--i" as string]: 1 }}>
        {items.length === 0 ? (
          <EmptyState
            title="沒有品項"
            action={
              <button type="button" onClick={onBackToItems} className="btn-base">
                回品項
              </button>
            }
          />
        ) : (
          <>
            <div className="flex min-h-[44px] items-center justify-between gap-3">{toolbar}</div>
            <List values={1} lead={pickedIds !== null}>
              {byMember ? members.map(renderMember) : items.map(renderItem)}
            </List>
          </>
        )}
      </div>

      <div className="flex-1" />

      <div
        data-cat="home"
        className="sticky bottom-0 -mx-5 border-t border-[var(--line)]/70 bg-[var(--bg)]/90 px-5 pt-3 pb-[max(16px,env(safe-area-inset-bottom))] backdrop-blur-md"
      >
        {pickedItems.length > 0 ? (
          <div className="flex gap-2.5">
            <button
              type="button"
              onClick={() => {
                const ids = new Set(pickedItems.map((item) => item.id));
                setDraft((prev) => setBillItemsClaimable(prev, ids, !allClaimable));
                setPickedIds(new Set());
              }}
              className="btn-base flex-1"
            >
              {allClaimable ? "取消認領" : "讓大家認領"}
            </button>
            <button
              type="button"
              onClick={() => setAssigning(true)}
              className="btn-base btn-primary flex-1"
            >
              選人
            </button>
          </div>
        ) : (
          <button type="button" onClick={handleNext} className="btn-base btn-primary w-full">
            下一步
          </button>
        )}
      </div>

      {assigning ? (
        <AssignSheet
          items={pickedItems}
          draft={draft}
          setDraft={setDraft}
          onClose={() => setAssigning(false)}
          onDone={() => {
            setAssigning(false);
            setPickedIds(new Set());
          }}
        />
      ) : null}

      <Modal
        open={clearOpen}
        confirm
        title="清除分帳確認"
        onClose={() => setClearOpen(false)}
        actions={
          <>
            <button
              type="button"
              onClick={() => setClearOpen(false)}
              className="btn-base flex-1"
            >
              取消
            </button>
            <button type="button" onClick={handleClear} className="btn-base btn-danger flex-1">
              全部清除
            </button>
          </>
        }
      >
        {items.some((item) => item.claimable)
          ? "清除所有負擔和認領，保留品項"
          : "清除所有負擔，保留品項"}
      </Modal>
    </div>
  );
}
