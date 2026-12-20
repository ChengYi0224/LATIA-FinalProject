"use client";

import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { BackButton } from "@/components/back-button";
import { Banner } from "@/components/banner";
import {
  closeRoom,
  fetchManageRoom,
  revealQuestion,
  type ManageResponseDto,
  type ManageVotingQuestionDto,
} from "@/components/client/api";
import { useRoomRevealSync } from "@/components/client/realtime";
import { copyText } from "@/components/copyable";
import { EmptyState } from "@/components/empty-state";
import { MoreIcon } from "@/components/icons";
import { Modal } from "@/components/modal";
import { Popover } from "@/components/popover";
import { QuestionRevealCard } from "@/components/question-reveal-card";
import { useToast } from "@/components/toast";
import { Tooltip } from "@/components/tooltip";
import { isValidRoomCode, normalizeRoomCode } from "@/lib/rooms/code";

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

  const loadRoom = useCallback(async () => {
    if (!ownerKey) {
      setState({ kind: "forbidden" });
      return;
    }
    if (!validCode) {
      setState({ kind: "not_found" });
      return;
    }

    const res = await fetchManageRoom(normalizedCode, ownerKey);
    if (!res.ok) {
      if (res.status === 403) {
        setState({ kind: "forbidden" });
        return;
      }
      if (res.status === 404) {
        setState({ kind: "not_found" });
        return;
      }
      setState((prev) =>
        prev.kind === "ready" ? prev : { kind: "error", message: res.message },
      );
      return;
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

  const handleConfirmReveal = async () => {
    if (!revealTarget || !ownerKey || revealing) {
      return;
    }

    setRevealing(true);
    setActionError(null);
    const res = await revealQuestion(normalizedCode, revealTarget.id, ownerKey);
    setRevealing(false);
    setRevealTarget(null);

    if (!res.ok) {
      setActionError(res.message);
      await loadRoom();
      return;
    }

    await loadRoom();
  };

  const handleConfirmClose = async () => {
    if (!ownerKey || closing) {
      return;
    }

    setClosing(true);
    setActionError(null);
    const res = await closeRoom(normalizedCode, ownerKey);
    setClosing(false);
    setCloseModalOpen(false);

    if (!res.ok) {
      setActionError(res.message);
      return;
    }

    showToast("已關閉");
    await loadRoom();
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
    return (
      <div className="flex flex-1 flex-col">
        <div className="mb-4 flex items-center">
          <BackButton href="/" preferHistoryBack />
        </div>
        <div className="flex flex-1 flex-col justify-center">
          <EmptyState
            title="沒有權限"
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

  const { room, questions } = state.data;
  const closed = room.status === "closed";
  const multipleQuestions = questions.length > 1;
  const allRevealed =
    questions.length > 0 && questions.every((q) => q.status === "revealed");

  return (
    <div className="flex flex-1 flex-col page-enter">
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

      {room.type === "bill" ? (
        <EmptyState title="分帳還沒開放" className="mb-5" />
      ) : null}

      {questions.length === 0 ? (
        <EmptyState title="沒有題目" />
      ) : (
        <div
          className={`flex flex-col gap-4 ${
            allRevealed && !multipleQuestions ? "flex-1 justify-center pb-14" : ""
          }`}
        >
          {questions.map((question, index) => {
            if (question.status === "revealed") {
              return (
                <QuestionRevealCard
                  key={question.id}
                  question={question}
                  showQuestionText={multipleQuestions}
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
