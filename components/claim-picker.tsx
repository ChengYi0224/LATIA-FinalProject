"use client";

import { useState } from "react";
import { formatAmount } from "@/components/bill-view";
import {
  findSettledClaimers,
  getClaimAmount,
  getClaimRange,
} from "@/components/client/claims";
import type {
  ItemClaim,
  PublicBillDto,
  PublicBillItemDto,
  PublicBillMemberDto,
} from "@/components/client/api";
import { CheckBox } from "@/components/check-box";
import { Stepper } from "@/components/stepper";
import { TextButton } from "@/components/text-button";

interface ClaimPickerProps {
  bill: PublicBillDto;
  member: PublicBillMemberDto;
  busy: boolean;
  onSubmit: (claims: ItemClaim[]) => void;
}

/** 選完身分後，勾選哪些讓大家認領的品項是自己的，各幾個。 */
export function ClaimPicker({ bill, member, busy, onSubmit }: ClaimPickerProps) {
  const items = bill.items.filter((item) => item.claimable);
  // 只記自己改過的，別人認領的和沒動過的都跟著伺服器更新
  const [changes, setChanges] = useState<Record<string, number>>({});

  const getCount = (item: PublicBillItemDto) => {
    const { min, max } = getClaimRange(bill, item, member.id);
    const count = changes[item.id] ?? item.weights[member.id] ?? 0;
    return Math.max(min, Math.min(max, count));
  };

  const movable = items.filter((item) => {
    const { min, max } = getClaimRange(bill, item, member.id);
    return min !== max;
  });
  const allPicked = movable.every((item) => getCount(item) > 0);

  return (
    <>
      {movable.length > 1 ? (
        <div className="stagger-item flex min-h-[44px] items-center justify-end">
          <TextButton
            disabled={busy}
            onClick={() =>
              setChanges(
                Object.fromEntries(
                  movable.map((item) => [item.id, allPicked ? 0 : Math.max(1, getCount(item))]),
                ),
              )
            }
          >
            {allPicked ? "全部清除" : "全選"}
          </TextButton>
        </div>
      ) : null}
      <div
        className="stagger-item divide-y divide-[var(--line)] border-t border-b border-[var(--line)]"
        style={{ ["--i" as string]: 1 }}
        role="group"
        aria-label="我的品項"
      >
        {items.map((item) => {
          const count = getCount(item);
          const picked = count > 0;
          const { min, max } = getClaimRange(bill, item, member.id);
          const locked = min === max;
          const settled = findSettledClaimers(bill, item);
          const others = bill.members.filter(
            (entry) => entry.id !== member.id && (item.weights[entry.id] ?? 0) > 0,
          );
          const left =
            item.quantity -
            count -
            others.reduce((sum, entry) => sum + item.weights[entry.id], 0);
          const counted =
            item.quantity > 1 || others.some((entry) => item.weights[entry.id] > 1);
          const setCount = (next: number) =>
            setChanges((prev) => ({ ...prev, [item.id]: next }));
          const note = locked
            ? `${settled.map((entry) => entry.name).join("、")}付過了`
            : others
                .map((entry) =>
                  counted ? `${entry.name} ${item.weights[entry.id]}` : entry.name,
                )
                .join("、");

          return (
            <div key={item.id} className="flex min-h-[76px] items-center gap-3">
              <button
                type="button"
                role="checkbox"
                aria-checked={picked}
                aria-label={item.name}
                disabled={busy || locked}
                onClick={() => setCount(picked ? 0 : 1)}
                className="flex min-w-0 flex-1 items-center gap-3 self-stretch py-2 text-left disabled:opacity-50"
              >
                <CheckBox checked={picked} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[16px] text-[var(--text)] wrap-anywhere">
                    {item.name}
                  </span>
                  <span className="mt-0.5 block text-[13px] tabular-nums text-[var(--muted)]">
                    {formatAmount(item.price)}
                    {item.quantity > 1 || left < 0 ? (
                      <span className="ml-2 text-[12px] text-[var(--faint)]">
                        {item.quantity} 個
                        {left > 0 && left < item.quantity ? `，剩 ${left} 個` : ""}
                        {left < 0 ? `，大家共選 ${item.quantity - left} 個` : ""}
                      </span>
                    ) : null}
                  </span>
                  {note ? (
                    <span className="mt-0.5 block text-[12px] text-[var(--faint)] wrap-anywhere">
                      {note}
                    </span>
                  ) : null}
                </span>
              </button>
              {/* 位置先留著，勾選時整列才不會跳動，連點下一項也不會點錯 */}
              <div
                className={`flex w-[106px] shrink-0 flex-col items-end gap-0.5 ${
                  picked ? "" : "invisible"
                }`}
              >
                {locked ? (
                  <span className="pr-1 text-[15px] tabular-nums text-[var(--muted)]">
                    {count} 個
                  </span>
                ) : (
                  <Stepper
                    value={count}
                    max={max}
                    disabled={busy}
                    ariaLabel={`${item.name} 個數`}
                    onChange={setCount}
                  />
                )}
                <span className="pr-1 text-[12px] tabular-nums text-[var(--muted)]">
                  {formatAmount(getClaimAmount(item, member.id, count))}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="min-h-6 flex-1" />

      <div
        data-cat="home"
        className="sticky bottom-0 -mx-5 border-t border-[var(--line)]/70 bg-[var(--bg)]/90 px-5 pt-3 pb-[max(16px,env(safe-area-inset-bottom))] backdrop-blur-md"
      >
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            onSubmit(
              // 只送有改的，沒動過的可能在別支手機剛改過
              items
                .filter((item) => getCount(item) !== (item.weights[member.id] ?? 0))
                .map((item) => ({ itemId: item.id, count: getCount(item) })),
            )
          }
          className="btn-base btn-primary w-full"
        >
          {busy ? "儲存中" : "下一步"}
        </button>
      </div>
    </>
  );
}
