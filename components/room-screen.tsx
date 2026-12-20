"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { BackButton } from "@/components/back-button";
import { Banner } from "@/components/banner";
import {
  castVote,
  fetchRoom,
  withdrawVote,
  type RoomResponseDto,
} from "@/components/client/api";
import { useRoomRevealSync } from "@/components/client/realtime";
import {
  getOrCreateVoteToken,
  pushRecentRoom,
} from "@/components/client/storage";
import { EmptyState } from "@/components/empty-state";
import { CheckIcon } from "@/components/icons";
import { QuestionRevealCard } from "@/components/question-reveal-card";
import { useToast } from "@/components/toast";
import { isValidRoomCode, normalizeRoomCode } from "@/lib/rooms/code";
import type { VoteAnswer } from "@/lib/validation/vote";

interface RoomScreenProps {
  code: string;
}

type LoadState =
  | { kind: "loading" }
  | { kind: "not_found" }
  | { kind: "error"; message: string }
  | { kind: "ready"; data: RoomResponseDto };

export function RoomScreen({ code }: RoomScreenProps) {
  const normalizedCode = normalizeRoomCode(code);
  const validCode = isValidRoomCode(normalizedCode);
  const { showToast } = useToast();

  const [voteToken, setVoteToken] = useState<string | null>(null);
  const [state, setState] = useState<LoadState>(
    validCode ? { kind: "loading" } : { kind: "not_found" },
  );
  const [busyQuestionIds, setBusyQuestionIds] = useState<Record<string, boolean>>({});

  const loadRoom = useCallback(
    async (token: string | null) => {
      if (!validCode) {
        setState({ kind: "not_found" });
        return;
      }

      const res = await fetchRoom(normalizedCode, token);
      if (!res.ok) {
        if (res.status === 404) {
          setState({ kind: "not_found" });
          return;
        }
        setState((prev) =>
          prev.kind === "ready"
            ? prev
            : { kind: "error", message: res.message },
        );
        return;
      }

      pushRecentRoom(res.data.room.code);
      setState({ kind: "ready", data: res.data });
    },
    [normalizedCode, validCode],
  );

  useEffect(() => {
    if (!validCode) {
      return;
    }
    let token: string | null = null;
    try {
      token = getOrCreateVoteToken(normalizedCode);
    } catch {
      token = null;
    }
    const timer = window.setTimeout(() => {
      setVoteToken(token);
      void loadRoom(token);
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [loadRoom, normalizedCode, validCode]);

  const handleRefresh = useCallback(() => {
    return loadRoom(voteToken);
  }, [loadRoom, voteToken]);

  const isRoomOpen =
    state.kind === "ready" && state.data.room.status === "open";

  useRoomRevealSync({
    code: normalizedCode,
    enabled: validCode && isRoomOpen,
    onRefresh: handleRefresh,
  });

  const handleVote = async (
    questionId: string,
    currentAnswer: VoteAnswer | null,
    target: VoteAnswer,
  ) => {
    if (
      state.kind !== "ready" ||
      state.data.room.status !== "open" ||
      busyQuestionIds[questionId]
    ) {
      return;
    }

    let token = voteToken;
    if (!token) {
      try {
        token = getOrCreateVoteToken(normalizedCode);
        setVoteToken(token);
      } catch {
        showToast("暫時無法投票");
        return;
      }
    }

    const withdrawing = currentAnswer === target;
    const optimisticAnswer: VoteAnswer | null = withdrawing ? null : target;

    setBusyQuestionIds((prev) => ({ ...prev, [questionId]: true }));
    setState((prev) => {
      if (prev.kind !== "ready") {
        return prev;
      }
      return {
        kind: "ready",
        data: {
          ...prev.data,
          questions: prev.data.questions.map((question) =>
            question.id === questionId && question.status === "voting"
              ? { ...question, myAnswer: optimisticAnswer }
              : question,
          ),
        },
      };
    });

    const res = withdrawing
      ? await withdrawVote(normalizedCode, questionId, token)
      : await castVote(normalizedCode, questionId, token, target);

    setBusyQuestionIds((prev) => {
      const next = { ...prev };
      delete next[questionId];
      return next;
    });

    if (!res.ok) {
      showToast(res.message);
      await loadRoom(token);
      return;
    }

    setState((prev) => {
      if (prev.kind !== "ready") {
        return prev;
      }
      return {
        kind: "ready",
        data: {
          ...prev.data,
          questions: prev.data.questions.map((question) =>
            question.id === questionId && question.status === "voting"
              ? { ...question, myAnswer: res.data.myAnswer }
              : question,
          ),
        },
      };
    });
  };

  if (state.kind === "loading") {
    return (
      <div className="flex flex-1 flex-col">
        <div className="mb-4 flex items-center">
          <BackButton href="/" preferHistoryBack />
        </div>
        <div className="skeleton mb-6 h-8 w-44" />
        <div className="skeleton h-40 w-full rounded-[20px]" />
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
              void loadRoom(voteToken);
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
      <div className="mb-3 flex items-center justify-between">
        <BackButton href="/" preferHistoryBack />
      </div>

      <h1
        className="stagger-item mb-5 text-[28px] font-bold leading-[1.2] tracking-[-0.015em] wrap-anywhere"
        style={{ ["--i" as string]: 0 }}
      >
        {room.name}
      </h1>

      {closed ? (
        <Banner tone="neutral" className="stagger-item mb-5" >
          房間已關閉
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

            const busy = Boolean(busyQuestionIds[question.id]);
            const yesPicked = question.myAnswer === "yes";
            const noPicked = question.myAnswer === "no";

            return (
              <article
                key={question.id}
                className="glow-frame stagger-item rounded-[var(--r-card)] border border-[var(--line)] bg-[var(--surface)] p-5"
                style={{ ["--i" as string]: index + 1 }}
              >
                <h2 className="mb-5 text-[20px] font-bold leading-[1.35] text-[var(--text)] wrap-anywhere">
                  {question.text}
                </h2>
                <div className="flex gap-2.5" role="group" aria-label={question.text}>
                  <button
                    type="button"
                    disabled={closed || busy}
                    aria-pressed={yesPicked}
                    onClick={() =>
                      void handleVote(question.id, question.myAnswer, "yes")
                    }
                    className={`vote-choice ${yesPicked ? "vote-choice--picked" : ""}`}
                  >
                    <span>要</span>
                    {yesPicked ? (
                      <CheckIcon className="h-[18px] w-[18px] text-[var(--muted)] check-draw" />
                    ) : null}
                  </button>
                  <button
                    type="button"
                    disabled={closed || busy}
                    aria-pressed={noPicked}
                    onClick={() =>
                      void handleVote(question.id, question.myAnswer, "no")
                    }
                    className={`vote-choice ${noPicked ? "vote-choice--picked" : ""}`}
                  >
                    <span>不要</span>
                    {noPicked ? (
                      <CheckIcon className="h-[18px] w-[18px] text-[var(--muted)] check-draw" />
                    ) : null}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
