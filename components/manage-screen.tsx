"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { BackButton, markInternalNav } from "@/components/back-button";
import { Banner } from "@/components/banner";
import {
  BillItemsTable,
  BillPaymentInfo,
  formatAmount,
} from "@/components/bill-view";
import {
  closeRoom,
  fetchManageRoom,
  revealQuestion,
  updateMemberPaid,
  type ManageResponseDto,
  type ManageVotingQuestionDto,
} from "@/components/client/api";
import { createLoadGuard } from "@/components/client/load-guard";
import { useRoomRevealSync } from "@/components/client/realtime";
import { clearBillDraft, pushRecentRoom, removeRecentRoom, saveOwnerKey } from "@/components/client/storage";
import { copyText } from "@/components/copyable";
import { EggCat } from "@/components/egg-cat";
import { EmptyState } from "@/components/empty-state";
import { CheckIcon, MoreIcon } from "@/components/icons";
import { ManageForbiddenScreen } from "@/components/manage-forbidden-screen";
import { Modal } from "@/components/modal";
import { Popover } from "@/components/popover";
import { QuestionRevealCard, useWatchedQuestions } from "@/components/question-reveal-card";
import { useToast } from "@/components/toast";
import { Tooltip } from "@/components/tooltip";
import { isValidRoomCode, normalizeRoomCode } from "@/lib/rooms/code";
import { editPath } from "@/lib/rooms/link";

const MIN_VOTES_TO_REVEAL = 3;

interface ManageScreenProps {
  code: string;
}

type LoadState =
  | { kind: "loading" }
  | { kind: "forbidden" }
  | { kind: "not_found" }
  | { kind: "error"; message: string }
  | { kind: "ready"; data: ManageResponseDto };

export function ManageScreen({ code }: ManageScreenProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const ownerKey = searchParams.get("k")?.trim() ?? "";
  const normalizedCode = normalizeRoomCode(code);
  const validCode = isValidRoomCode(normalizedCode);
  const { showToast } = useToast();

  const [state, setState] = useState<LoadState>(() => {
    if (!ownerKey) {
      return { kind: "forbidden" };
    }
    if (!validCode) {
      return { kind: "not_found" };
    }
    return { kind: "loading" };
  });
  const [actionError, setActionError] = useState<string | null>(null);
  const [revealTarget, setRevealTarget] = useState<ManageVotingQuestionDto | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [closeModalOpen, setCloseModalOpen] = useState(false);
  const [closing, setClosing] = useState(false);

  const watchedQuestions = useWatchedQuestions(
    state.kind === "ready" ? state.data.questions : [],
  );

  const loadGuardRef = useRef(createLoadGuard());
  /** 正在儲存「已收到」的人，和他最後點的結果。 */
  const wantedPaidRef = useRef(new Map<string, { paid: boolean; amount: number }>());

  /** 已記住的房間代碼；重新查詢時不再寫入，否則首頁按「清除」後又會出現。 */
  const rememberedRef = useRef<string | null>(null);

  const loadRoom = useCallback(async () => {
    if (!ownerKey) {
      setState({ kind: "forbidden" });
      return;
    }
    if (!validCode) {
      setState({ kind: "not_found" });
      return;
    }

    const ticket = loadGuardRef.current.startLoad();
    const res = await fetchManageRoom(normalizedCode, ownerKey);
    if (!loadGuardRef.current.finishLoad(ticket)) {
      return;
    }
    if (!res.ok) {
      if (res.status === 403) {
        setState({ kind: "forbidden" });
        return;
      }
      if (res.status === 404) {
        removeRecentRoom(normalizedCode);
        setState({ kind: "not_found" });
        return;
      }
      setState((prev) =>
        prev.kind === "ready" ? prev : { kind: "error", message: res.message },
      );
      return;
    }

    // 從房主連結進來的裝置，下次也能從首頁回到房主頁面
    if (rememberedRef.current !== normalizedCode) {
      rememberedRef.current = normalizedCode;
      saveOwnerKey(normalizedCode, ownerKey);
      pushRecentRoom(normalizedCode);
    }
    setState({ kind: "ready", data: res.data });
  }, [normalizedCode, ownerKey, validCode]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadRoom();
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [loadRoom]);

  const isRoomOpen =
    state.kind === "ready" && state.data.room.status === "open";

  useLayoutEffect(() => {
    return () => {
      setRevealTarget(null);
      setCloseModalOpen(false);
      setActionError(null);
    };
  }, []);

  useRoomRevealSync({
    code: normalizedCode,
    enabled: Boolean(ownerKey) && validCode && isRoomOpen,
    connectedPollMs: 5_000,
    onRefresh: loadRoom,
  });

  const handleCopyRoomLink = async (closeMenu: () => void) => {
    closeMenu();
    const url = `${window.location.origin}/r/${normalizedCode}`;
    const ok = await copyText(url);
    showToast(ok ? "已複製" : "複製失敗");
  };

  const handleEdit = () => {
    // 從這裡進去都從房間現在的內容開始，不接續上次改到一半的
    clearBillDraft(undefined, normalizedCode);
    markInternalNav();
    const step = state.kind === "ready" && state.data.room.type === "bill" ? "bill-items" : undefined;
    router.push(editPath(normalizedCode, ownerKey, step), {
      transitionTypes: ["nav-forward"],
    });
  };

  const handleConfirmReveal = async () => {
    if (!revealTarget || !ownerKey || revealing) {
      return;
    }

    setRevealing(true);
    setActionError(null);
    loadGuardRef.current.startWrite();
    const res = await revealQuestion(normalizedCode, revealTarget.id, ownerKey);
    const idle = loadGuardRef.current.finishWrite();
    setRevealing(false);
    setRevealTarget(null);

    if (!res.ok) {
      setActionError(res.message);
    }
    if (idle) {
      await loadRoom();
    }
  };

  const showMemberPaid = (memberId: string, paidAt: string | null) => {
    setState((prev) => {
      if (prev.kind !== "ready" || !prev.data.bill) {
        return prev;
      }
      return {
        kind: "ready",
        data: {
          ...prev.data,
          bill: {
            ...prev.data.bill,
            members: prev.data.bill.members.map((member) =>
              member.id === memberId ? { ...member, paidAt } : member,
            ),
          },
        },
      };
    });
  };

  const handleToggleMemberPaid = async (
    memberId: string,
    nextPaid: boolean,
    amount: number,
    savedPaidAt: string | null,
  ) => {
    if (!ownerKey) {
      return;
    }

    showMemberPaid(memberId, nextPaid ? new Date().toISOString() : null);
    const saving = wantedPaidRef.current.has(memberId);
    wantedPaidRef.current.set(memberId, { paid: nextPaid, amount });
    if (saving) {
      // 前一次還在存，存完會接著存最後點的這次
      return;
    }

    loadGuardRef.current.startWrite();
    let saved = savedPaidAt;
    for (;;) {
      const wanted = wantedPaidRef.current.get(memberId)!;
      const res = await updateMemberPaid(
        normalizedCode,
        memberId,
        ownerKey,
        wanted.paid,
        wanted.amount,
      );
      if (!res.ok) {
        // 沒有網路時重新查詢也會失敗，所以先換回上次存成功的樣子
        showMemberPaid(memberId, saved);
        showToast(res.message);
        break;
      }
      saved = res.data.paidAt;
      if (wantedPaidRef.current.get(memberId) === wanted) {
        showMemberPaid(memberId, saved);
        break;
      }
    }
    wantedPaidRef.current.delete(memberId);
    if (loadGuardRef.current.finishWrite()) {
      await loadRoom();
    }
  };

  const handleConfirmClose = async () => {
    if (!ownerKey || closing) {
      return;
    }

    setClosing(true);
    setActionError(null);
    loadGuardRef.current.startWrite();
    const res = await closeRoom(normalizedCode, ownerKey);
    const idle = loadGuardRef.current.finishWrite();
    setClosing(false);
    setCloseModalOpen(false);

    if (!res.ok) {
      setActionError(res.message);
      return;
    }

    showToast("已關閉");
    if (idle) {
      await loadRoom();
    }
  };

  if (state.kind === "loading") {
    return (
      <div className="flex flex-1 flex-col">
        <div className="mb-4 flex items-center">
          <BackButton href="/" preferHistoryBack />
        </div>
        <div className="skeleton mb-6 h-8 w-44" />
        <div className="skeleton h-28 w-full rounded-[20px]" />
      </div>
    );
  }

  if (state.kind === "forbidden") {
    return <ManageForbiddenScreen />;
  }

  if (state.kind === "not_found") {
    return (
      <div className="flex flex-1 flex-col">
        <div className="mb-4 flex items-center">
          <BackButton href="/" preferHistoryBack />
        </div>
        <div className="flex flex-1 flex-col justify-center">
          <EmptyState
            title="找不到這個房間"
            action={
              <Link href="/" transitionTypes={["nav-back"]} className="btn-base">
                回首頁
              </Link>
            }
          />
        </div>
      </div>
    );
  }

  if (state.kind === "error") {
    return (
      <div className="flex flex-1 flex-col">
        <div className="mb-4 flex items-center">
          <BackButton href="/" preferHistoryBack />
        </div>
        <div className="flex flex-1 flex-col justify-center gap-4">
          <Banner tone="error">{state.message}</Banner>
          <button
            type="button"
            onClick={() => {
              setState({ kind: "loading" });
              void loadRoom();
            }}
            className="btn-base w-full"
          >
            重試
          </button>
        </div>
      </div>
    );
  }

  const { room, questions, bill } = state.data;
  const closed = room.status === "closed";
  const hasBill = room.type === "bill" && Boolean(bill);
  const multipleQuestions = questions.length > 1;
  const allRevealed =
    questions.length > 0 && questions.every((q) => q.status === "revealed");
  const isReady = (question: (typeof questions)[number]) =>
    !closed && question.status === "voting" && question.turnout >= MIN_VOTES_TO_REVEAL;
  const readyCount = questions.filter(isReady).length;
  // 貓站在可以揭曉的那一題上，都還不行就站第一題
  const catQuestionId = (questions.find(isReady) ?? questions.find((q) => q.status === "voting"))?.id;

  return (
    <div className="relative flex flex-1 flex-col page-enter">
      <EggCat kind="peek" cue="ready" cueKey={readyCount} />
      <div className="mb-3 flex items-center justify-between gap-2">
        <BackButton href="/" preferHistoryBack />
        <Popover trigger={<MoreIcon />} triggerAriaLabel="更多">
          {(closeMenu) => (
            <div className="divide-y divide-[var(--line)]">
              <button
                type="button"
                role="menuitem"
                onClick={() => void handleCopyRoomLink(closeMenu)}
                className="flex h-10 w-full items-center rounded-[8px] px-3 text-left text-[15px] text-[var(--text)] transition-colors hover:bg-[var(--surface-raised)]"
              >
                複製連結
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={closed}
                onClick={() => {
                  closeMenu();
                  handleEdit();
                }}
                className="flex h-10 w-full items-center rounded-[8px] px-3 text-left text-[15px] text-[var(--text)] transition-colors hover:bg-[var(--surface-raised)] disabled:opacity-40"
              >
                編輯
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={closed}
                onClick={() => {
                  closeMenu();
                  setCloseModalOpen(true);
                }}
                className="flex h-10 w-full items-center rounded-[8px] px-3 text-left text-[15px] text-[var(--bad)] transition-colors hover:bg-[var(--surface-raised)] disabled:opacity-40"
              >
                關閉房間
              </button>
            </div>
          )}
        </Popover>
      </div>

      <h1
        className="stagger-item mb-5 text-[28px] font-bold leading-[1.2] tracking-[-0.015em] wrap-anywhere"
        style={{ ["--i" as string]: 0 }}
      >
        {room.name}
      </h1>

      {closed ? (
        <Banner tone="neutral" className="stagger-item mb-4">
          房間已關閉
        </Banner>
      ) : null}

      {actionError ? (
        <Banner tone="error" className="mb-4">
          {actionError}
        </Banner>
      ) : null}

      {hasBill && bill ? (
        <div className="stagger-item space-y-7" style={{ ["--i" as string]: 1 }}>
          <BillItemsTable bill={bill} expandableShares />

          <section aria-label="名單負擔">
            <div className="grid grid-cols-[1fr_76px] items-center gap-2 border-b border-[var(--line)] pb-2 text-[12px] text-[var(--faint)]">
              <span>名單</span>
              <span className="text-right">負擔</span>
            </div>
            <div className="divide-y divide-[var(--line)]">
              {bill.members.map((member) => {
                const isPaid = member.paidAt !== null;

                return (
                  <div
                    key={member.id}
                    className="grid min-h-[50px] grid-cols-[1fr_76px] items-center gap-2 py-2 text-[15px]"
                  >
                    <div className="flex min-w-0 items-center gap-2.5 self-stretch">
                      {member.isPayer ? (
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="min-w-0 text-[var(--text)] wrap-anywhere">
                            {member.name}
                          </span>
                          <span className="shrink-0 text-[12px] text-[var(--faint)]">
                            付款
                          </span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={isPaid}
                          aria-label={`${member.name} 已收到`}
                          onClick={() =>
                            void handleToggleMemberPaid(
                              member.id,
                              !isPaid,
                              member.amount,
                              member.paidAt,
                            )
                          }
                          className="-my-2 flex min-w-0 flex-1 items-center gap-2.5 self-stretch py-2 text-left"
                        >
                          <span
                            className={`flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-[6px] border-[1.5px] transition-all duration-150 ${
                              isPaid
                                ? "border-[var(--ok)] bg-[var(--ok)] text-[#111113]"
                                : "border-[var(--faint)] bg-transparent text-transparent"
                            }`}
                          >
                            {isPaid ? (
                              <CheckIcon className="h-3 w-3 stroke-[3] check-draw" />
                            ) : null}
                          </span>
                          <span
                            className={`min-w-0 wrap-anywhere ${
                              isPaid ? "text-[var(--muted)]" : "text-[var(--text)]"
                            }`}
                          >
                            {member.name}
                          </span>
                          {isPaid ? (
                            <span className="shrink-0 text-[12px] text-[var(--ok)]">
                              已收到
                            </span>
                          ) : null}
                        </button>
                      )}
                    </div>
                    <span
                      className={`text-right ${
                        isPaid ? "text-[var(--faint)]" : "text-[var(--muted)]"
                      }`}
                    >
                      {formatAmount(member.amount)}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>

          <BillPaymentInfo payment={bill.payment} />
        </div>
      ) : null}

      {questions.length === 0 ? (
        hasBill ? null : <EmptyState title="沒有題目" />
      ) : (
        <div
          className={`flex flex-col gap-4 ${
            hasBill
              ? "mt-auto pt-8"
              : allRevealed && !multipleQuestions
                ? "flex-1 justify-center pb-14"
                : ""
          }`}
        >
          {questions.map((question, index) => {
            if (question.status === "revealed") {
              return (
                <QuestionRevealCard
                  key={question.id}
                  question={question}
                  compact={multipleQuestions}
                  live={watchedQuestions.includes(question.id)}
                  index={index}
                />
              );
            }

            const canReveal = !closed && question.turnout >= MIN_VOTES_TO_REVEAL;
            const disabledReason = closed
              ? "房間已關閉"
              : question.turnout < MIN_VOTES_TO_REVEAL
                ? "至少 3 人投票才能揭曉"
                : "";

            return (
              <article
                key={question.id}
                data-cat={question.id === catQuestionId ? "home" : undefined}
                className="glow-frame stagger-item rounded-[var(--r-card)] border border-[var(--line)] bg-[var(--surface)] p-5"
                style={{ ["--i" as string]: index + 1 }}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <h2 className="text-[19px] font-bold leading-[1.35] text-[var(--text)] wrap-anywhere">
                      {question.text}
                    </h2>
                    <p className="mt-1.5 text-[14px] text-[var(--muted)]">
                      已投 {question.turnout} 人
                    </p>
                  </div>

                  <Tooltip
                    content={disabledReason}
                    disabled={canReveal}
                    align="end"
                  >
                    <button
                      type="button"
                      disabled={!canReveal}
                      data-cat-look={question.id === catQuestionId ? "reveal" : undefined}
                      onClick={() => setRevealTarget(question)}
                      className="btn-base btn-primary btn-sm shrink-0"
                    >
                      揭曉
                    </button>
                  </Tooltip>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Modal
        open={Boolean(revealTarget)}
        title="揭曉後不能再投票"
        ornament={
          <>
            <EggCat kind="peek" first={[1.2, 2.4]} />
            <span data-cat="home" className="absolute inset-x-0 top-0" />
          </>
        }
        onClose={() => {
          if (!revealing) {
            setRevealTarget(null);
          }
        }}
        actions={
          <>
            <button
              type="button"
              disabled={revealing}
              onClick={() => setRevealTarget(null)}
              className="btn-base flex-1"
            >
              取消
            </button>
            <button
              type="button"
              disabled={revealing}
              onClick={() => void handleConfirmReveal()}
              className="btn-base btn-primary flex-1"
            >
              {revealing ? "揭曉中" : "揭曉"}
            </button>
          </>
        }
      />

      <Modal
        open={closeModalOpen}
        title="結束後不能再投票"
        onClose={() => {
          if (!closing) {
            setCloseModalOpen(false);
          }
        }}
        actions={
          <>
            <button
              type="button"
              disabled={closing}
              onClick={() => setCloseModalOpen(false)}
              className="btn-base flex-1"
            >
              取消
            </button>
            <button
              type="button"
              disabled={closing}
              onClick={() => void handleConfirmClose()}
              className="btn-base btn-primary flex-1"
            >
              {closing ? "關閉中" : "關閉"}
            </button>
          </>
        }
      />
    </div>
  );
}
