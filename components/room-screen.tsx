"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { BackButton } from "@/components/back-button";
import { Banner } from "@/components/banner";
import { BillItemsTable, BillPaymentInfo } from "@/components/bill-view";
import {
  castVote,
  claimItems,
  fetchRoom,
  type ItemClaim,
  type RoomResponseDto,
} from "@/components/client/api";
import { canClaimItems } from "@/components/client/claims";
import { createLoadGuard } from "@/components/client/load-guard";
import { useRoomRevealSync } from "@/components/client/realtime";
import { keepLocalVotes } from "@/components/client/room-votes";
import {
  getOrCreateVoteToken,
  pushRecentRoom,
  readSelectedMember,
  saveSelectedMember,
} from "@/components/client/storage";
import { ClaimPicker } from "@/components/claim-picker";
import { EggCat } from "@/components/egg-cat";
import { EmptyState } from "@/components/empty-state";
import { CheckIcon } from "@/components/icons";
import { QuestionRevealCard, useWatchedQuestions } from "@/components/question-reveal-card";
import { useToast } from "@/components/toast";
import { isValidRoomCode, normalizeRoomCode } from "@/lib/rooms/code";
import type { VoteAnswer } from "@/lib/validation/vote";

interface RoomScreenProps {
  code: string;
}

/** 分帳房間的畫面：選身分、認領品項、帳單。 */
type BillView = "pick" | "claim" | "bill";

interface BillHistoryState {
  billView?: BillView;
  /** 這一頁是從這個畫面換過來的，退回去還在房間裡。 */
  pushed?: boolean;
  /** 從帳單頁進來改認領的，改完退回原本那一頁。 */
  fromBill?: boolean;
}

function readHistoryState(): BillHistoryState {
  return (window.history.state as BillHistoryState | null) ?? {};
}

/** 在瀏覽器紀錄留下目前的畫面，手機返回鍵才回得到上一個。 */
function pushBillView(current: BillView, next: BillView): void {
  window.history.replaceState({ ...window.history.state, billView: current }, "");
  window.history.pushState(
    { billView: next, pushed: true, fromBill: current === "bill" },
    "",
  );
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
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [billView, setBillView] = useState<BillView>("bill");
  const [claiming, setClaiming] = useState(false);
  // 貓只需要知道投了哪一題，不給牠答案
  const [lastVote, setLastVote] = useState({ questionId: "", count: 0 });
  const selectedMemberIdRef = useRef<string | null>(null);
  const roleInitializedRef = useRef(false);
  const loadGuardRef = useRef(createLoadGuard());
  /** 已經在退回帳單了，不要再退一次。 */
  const leavingClaimRef = useRef(false);
  const localVotesRef = useRef(new Map<string, VoteAnswer>());

  useEffect(() => {
    selectedMemberIdRef.current = selectedMemberId;
  }, [selectedMemberId]);

  const watchedQuestions = useWatchedQuestions(
    state.kind === "ready" ? state.data.questions : [],
  );

  const loadRoom = useCallback(
    async (token: string | null) => {
      if (!validCode) {
        setState({ kind: "not_found" });
        return;
      }

      const ticket = loadGuardRef.current.startLoad();
      const res = await fetchRoom(normalizedCode, token);
      if (!loadGuardRef.current.finishLoad(ticket)) {
        return;
      }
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
      if (res.data.room.type === "bill" && res.data.bill) {
        const members = res.data.bill.members;
        const storedId = readSelectedMember(res.data.room.code);
        const validStored =
          storedId && members.some((member) => member.id === storedId)
            ? storedId
            : null;

        if (!roleInitializedRef.current) {
          roleInitializedRef.current = true;
          setSelectedMemberId(validStored);
          setBillView(
            validStored === null
              ? "pick"
              : readHistoryState().billView === "claim"
                ? "claim"
                : "bill",
          );
        } else if (
          selectedMemberIdRef.current &&
          !members.some((member) => member.id === selectedMemberIdRef.current)
        ) {
          setSelectedMemberId(null);
          setBillView("pick");
        }
      }
      setState({
        kind: "ready",
        data: {
          ...res.data,
          questions: keepLocalVotes(res.data.questions, localVotesRef.current),
        },
      });
    },
    [normalizedCode, validCode],
  );

  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      leavingClaimRef.current = false;
      const view = (event.state as BillHistoryState | null)?.billView;
      if (view) {
        setBillView(view);
      }
    };
    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  }, []);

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
  const isBillRoom =
    state.kind === "ready" && state.data.room.type === "bill";

  useRoomRevealSync({
    code: normalizedCode,
    enabled: validCode && (isRoomOpen || isBillRoom),
    connectedPollMs: 5_000,
    onRefresh: handleRefresh,
  });

  const handleSelectMember = (memberId: string) => {
    saveSelectedMember(normalizedCode, memberId);
    setSelectedMemberId(memberId);
    const bill = state.kind === "ready" ? state.data.bill : undefined;
    const member = bill?.members.find((entry) => entry.id === memberId);
    const next =
      bill && member && canClaimItems(bill, member, isRoomOpen) ? "claim" : "bill";
    pushBillView("pick", next);
    setBillView(next);
  };

  const handleClaim = async (memberId: string, claims: ItemClaim[]) => {
    if (claiming) {
      return;
    }
    setClaiming(true);
    // 儲存途中回來的查詢是舊的，丟掉才不會蓋回還沒選的樣子
    loadGuardRef.current.startWrite();
    const res = await claimItems(normalizedCode, memberId, claims);
    loadGuardRef.current.finishWrite();
    await loadRoom(voteToken);
    setClaiming(false);
    if (!res.ok) {
      showToast(res.message);
      return;
    }
    // 儲存的時候已經退回去，或換了身分，就留在他現在的畫面
    if (
      readHistoryState().billView !== "claim" ||
      selectedMemberIdRef.current !== memberId
    ) {
      return;
    }
    if (readHistoryState().fromBill) {
      leavingClaimRef.current = true;
      window.history.back();
      return;
    }
    pushBillView("claim", "bill");
    setBillView("bill");
  };

  const claimEnded =
    state.kind === "ready" &&
    billView === "claim" &&
    !claiming &&
    state.data.bill !== undefined &&
    state.data.bill.members.some(
      (member) =>
        member.id === selectedMemberId && !canClaimItems(state.data.bill!, member, isRoomOpen),
    );

  // 停在「我的品項」時房主勾了已收到，或關了房間，畫面會變成帳單。瀏覽器紀錄也要跟著換，
  // 不然按上一頁會退到同樣的帳單，看起來像沒反應
  useEffect(() => {
    if (!claimEnded || leavingClaimRef.current || readHistoryState().billView !== "claim") {
      return;
    }
    if (readHistoryState().fromBill) {
      leavingClaimRef.current = true;
      window.history.back();
      return;
    }
    window.history.replaceState({ ...window.history.state, billView: "bill" }, "");
    const timer = window.setTimeout(() => setBillView("bill"), 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [claimEnded]);

  const handleEditClaims = () => {
    pushBillView("bill", "claim");
    setBillView("claim");
  };

  const handleBackToPicker = () => {
    if (readHistoryState().pushed) {
      window.history.back();
      return;
    }
    setBillView("pick");
  };

  const handleVote = async (questionId: string, target: VoteAnswer) => {
    if (
      state.kind !== "ready" ||
      state.data.room.status !== "open" ||
      busyQuestionIds[questionId]
    ) {
      return;
    }

    const current = state.data.questions.find((q) => q.id === questionId);
    if (!current || current.status !== "voting" || current.myAnswer !== null) {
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

    localVotesRef.current.set(questionId, target);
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
              ? { ...question, myAnswer: target }
              : question,
          ),
        },
      };
    });

    const res = await castVote(normalizedCode, questionId, token, target);

    setBusyQuestionIds((prev) => {
      const next = { ...prev };
      delete next[questionId];
      return next;
    });

    if (!res.ok) {
      localVotesRef.current.delete(questionId);
      showToast(res.message);
      await loadRoom(token);
      return;
    }

    setLastVote((prev) => ({ questionId, count: prev.count + 1 }));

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

  const { room, questions, bill } = state.data;
  const closed = room.status === "closed";
  const multipleQuestions = questions.length > 1;
  const allRevealed =
    questions.length > 0 && questions.every((q) => q.status === "revealed");

  const hasBill = room.type === "bill" && Boolean(bill);
  const selectedMember =
    hasBill && bill && selectedMemberId
      ? (bill.members.find((member) => member.id === selectedMemberId) ?? null)
      : null;

  if (hasBill && bill && (billView === "pick" || !selectedMember)) {
    return (
      <div className="relative flex flex-1 flex-col page-enter">
        <EggCat kind="peek" />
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
          <Banner tone="neutral" className="stagger-item mb-5">
            房間已關閉
          </Banner>
        ) : null}

        {bill.members.length === 0 ? (
          <EmptyState title="沒有名單" />
        ) : (
          <div
            className="stagger-item divide-y divide-[var(--line)] border-t border-b border-[var(--line)]"
            style={{ ["--i" as string]: 1 }}
            data-cat="home"
            role="radiogroup"
            aria-label="選擇身分"
          >
            {bill.members.map((member) => {
              const isSelected = selectedMemberId === member.id;
              return (
                <button
                  key={member.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => handleSelectMember(member.id)}
                  className="flex min-h-[54px] w-full items-center justify-between gap-3 py-2 text-left transition-colors hover:bg-[var(--surface)]/70 active:scale-[0.995]"
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    <span
                      className={`min-w-0 text-[16px] wrap-anywhere ${
                        isSelected
                          ? "font-semibold text-[var(--text)]"
                          : "text-[var(--text)]"
                      }`}
                    >
                      {member.name}
                    </span>
                    {member.isPayer ? (
                      <span className="shrink-0 text-[12px] text-[var(--faint)]">
                        付款
                      </span>
                    ) : null}
                    {member.paidAt ? (
                      <span className="shrink-0 text-[12px] text-[var(--ok)]">
                        已收到
                      </span>
                    ) : null}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`h-[20px] w-[20px] shrink-0 rounded-full border-[1.5px] transition-all duration-150 ${
                      isSelected
                        ? "border-[var(--text)] bg-[var(--text)] shadow-[inset_0_0_0_4px_var(--bg)]"
                        : "border-[var(--faint)]"
                    }`}
                  />
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  const canClaim =
    hasBill && bill && selectedMember
      ? canClaimItems(bill, selectedMember, !closed)
      : false;

  if (bill && selectedMember && billView === "claim" && canClaim) {
    return (
      <div className="relative flex flex-1 flex-col page-enter">
        <EggCat kind="peek" />
        <div className="mb-3 flex items-center justify-between">
          <BackButton onClick={handleBackToPicker} />
          <span className="text-[14px] text-[var(--muted)]">{selectedMember.name}</span>
        </div>

        <h1
          className="stagger-item mb-5 text-[28px] font-bold leading-[1.2] tracking-[-0.015em]"
          style={{ ["--i" as string]: 0 }}
        >
          我的品項
        </h1>

        <ClaimPicker
          key={selectedMember.id}
          bill={bill}
          member={selectedMember}
          busy={claiming}
          onSubmit={(claims) => void handleClaim(selectedMember.id, claims)}
        />
      </div>
    );
  }

  const catQuestionId = (
    questions.find((q) => q.status === "voting" && q.id === lastVote.questionId) ??
    questions.find((q) => q.status === "voting")
  )?.id;
  const paidMembers = bill
    ? bill.members.filter((member) => member.paidAt !== null)
    : [];

  return (
    <div className="relative flex flex-1 flex-col page-enter">
      <EggCat kind="peek" cue="gulp" cueKey={lastVote.count} />
      <div className="mb-3 flex items-center justify-between">
        {hasBill ? (
          <BackButton onClick={handleBackToPicker} />
        ) : (
          <BackButton href="/" preferHistoryBack />
        )}
        {selectedMember ? (
          <span className="text-[14px] text-[var(--muted)]">
            {selectedMember.name}
            {selectedMember.paidAt ? (
              <span className="ml-2 text-[12px] text-[var(--ok)]">已收到</span>
            ) : null}
          </span>
        ) : null}
      </div>

      <h1
        className="stagger-item mb-5 text-[28px] font-bold leading-[1.2] tracking-[-0.015em] wrap-anywhere"
        style={{ ["--i" as string]: 0 }}
      >
        {room.name}
      </h1>

      {closed ? (
        <Banner tone="neutral" className="stagger-item mb-5">
          房間已關閉
        </Banner>
      ) : null}

      {hasBill && bill && selectedMember ? (
        <div className="stagger-item space-y-7" style={{ ["--i" as string]: 1 }}>
          <BillItemsTable
            bill={bill}
            selectedMember={selectedMember}
            onClaim={canClaim ? handleEditClaims : undefined}
          />
          <BillPaymentInfo payment={bill.payment} />
          {paidMembers.length > 0 ? (
            <section aria-label="已收到款項" className="border-t border-[var(--line)] pt-4">
              <div className="flex items-baseline justify-between gap-3 text-[13px]">
                <span className="shrink-0 text-[var(--faint)]">已收到</span>
                <span className="text-right text-[var(--muted)] wrap-anywhere">
                  {paidMembers.map((member) => member.name).join("、")}
                </span>
              </div>
            </section>
          ) : null}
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

            const busy = Boolean(busyQuestionIds[question.id]);
            const hasVoted = question.myAnswer !== null;

            return (
              <article
                key={question.id}
                data-cat={question.id === catQuestionId ? "home" : undefined}
                className="glow-frame stagger-item rounded-[var(--r-card)] border border-[var(--line)] bg-[var(--surface)] p-5"
                style={{ ["--i" as string]: index + 1 }}
              >
                <div className="flex items-center justify-between gap-3">
                  <h2 className="min-w-0 flex-1 text-[20px] font-bold leading-[1.35] text-[var(--text)] wrap-anywhere">
                    {question.text}
                  </h2>
                  {hasVoted ? (
                    <span
                      role="img"
                      aria-label="已投票"
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--line-bright)] bg-[var(--control)] text-[var(--muted)]"
                    >
                      <CheckIcon className="h-[18px] w-[18px] check-draw" />
                    </span>
                  ) : null}
                </div>
                {hasVoted ? null : (
                  <div className="mt-5 flex gap-2.5" role="group" aria-label={question.text}>
                    <button
                      type="button"
                      disabled={closed || busy}
                      onClick={() => void handleVote(question.id, "yes")}
                      className="vote-choice"
                    >
                      <span>要</span>
                    </button>
                    <button
                      type="button"
                      disabled={closed || busy}
                      onClick={() => void handleVote(question.id, "no")}
                      className="vote-choice"
                    >
                      <span>不要</span>
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
