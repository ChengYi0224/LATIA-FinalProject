"use client";

import { useCallback, useEffect, useState } from "react";
import type {
  ManageQuestionDto,
  PublicQuestionDto,
  RevealedQuestionDto,
} from "@/components/client/api";
import { EggCat, prefersReducedMotion } from "@/components/egg-cat";
import { Mascot } from "@/components/mascot";

/** 貓沒演完也一定要看得到結果。 */
const HOLD_LIMIT_MS = 5000;

const performed = new Set<string>();

/** 分辨哪些題目是開著頁面時揭曉的，重新整理後看到的不算。 */
export function useWatchedQuestions(questions: (PublicQuestionDto | ManageQuestionDto)[]) {
  const [watched, setWatched] = useState<string[]>([]);
  const fresh = questions
    .filter((question) => question.status === "voting" && !watched.includes(question.id))
    .map((question) => question.id);
  if (fresh.length > 0) {
    setWatched([...watched, ...fresh]);
  }
  return watched;
}

interface QuestionRevealCardProps {
  question: RevealedQuestionDto;
  /** 同一頁有多題時縮小一點。 */
  compact: boolean;
  /** 剛剛在眼前揭曉的，由貓把結果吐出來。 */
  live?: boolean;
  /** 控制交錯動畫順序。 */
  index?: number;
}

/**
 * 揭曉後的結果卡片：只顯示題目、成立或不成立與台詞，不顯示任何人數或自己的答案。
 */
export function QuestionRevealCard({
  question,
  compact,
  live = false,
  index = 0,
}: QuestionRevealCardProps) {
  const [performing] = useState(
    () => live && !performed.has(question.id) && !prefersReducedMotion(),
  );
  const [held, setHeld] = useState(performing);
  const passed = question.outcome === "passed";
  const outcomeLabel = passed ? "成立" : "不成立";

  const show = useCallback(() => {
    performed.add(question.id);
    setHeld(false);
  }, [question.id]);

  useEffect(() => {
    if (!held) {
      return;
    }
    // 不想等的人點一下就看到結果
    const timer = window.setTimeout(show, HOLD_LIMIT_MS);
    window.addEventListener("pointerdown", show);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", show);
    };
  }, [held, show]);

  const tone = held
    ? "bg-[var(--surface)]"
    : passed
      ? "glow-frame--ok bg-[var(--ok-bg)]"
      : "glow-frame--bad bg-[var(--bad-bg)]";
  const catSize = compact ? "w-[104px]" : "w-[126px]";

  return (
    <div className="relative">
      <article
        data-cat="card"
        className={`glow-frame reveal-card rounded-[var(--r-card)] border border-[var(--line)] px-6 transition-colors duration-300 ${
          compact ? "py-7" : "py-11"
        } ${tone}`}
        style={{ animationDelay: performing ? undefined : `${index * 90}ms` }}
      >
        {held ? null : (
          <div
            aria-hidden="true"
            className="reveal-ring"
            style={{
              boxShadow: passed
                ? "inset 0 0 40px var(--ok-glow)"
                : "inset 0 0 40px var(--bad-glow)",
            }}
          />
        )}
        <p className="mb-3 text-[14px] text-[var(--faint)] wrap-anywhere">
          {question.text}
        </p>
        <div className="flex items-center justify-between gap-2">
          <h2
            data-cat-look="word"
            className={`shrink-0 font-bold leading-[1.1] tracking-[-0.02em] ${
              compact ? "text-[36px]" : "text-[46px]"
            } ${passed ? "text-[var(--ok)]" : "text-[var(--bad)]"} ${
              held ? "invisible" : performing ? "reveal-word--landing" : ""
            }`}
          >
            {outcomeLabel}
          </h2>
          {performing ? (
            <div
              data-cat="stage"
              data-cat-edge="bottom"
              data-cat-lift="14"
              className={`-mr-3 aspect-[160/130] min-w-0 ${catSize}`}
            />
          ) : (
            <Mascot
              pose={passed ? "passed" : "failed"}
              className={`-mr-3 min-w-0 shrink! ${catSize}`}
            />
          )}
        </div>
        {question.closingText ? (
          <p
            key={held ? "held" : "shown"}
            className={`mt-3 text-[20px] leading-[1.5] text-[var(--text)] wrap-anywhere ${
              held ? "invisible" : "reveal-phrase"
            }`}
          >
            {question.closingText}
          </p>
        ) : null}
      </article>
      {performing ? (
        <EggCat kind="none" cue={passed ? "passed" : "failed"} onLand={show} />
      ) : null}
    </div>
  );
}
