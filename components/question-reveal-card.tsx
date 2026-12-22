import type { RevealedQuestionDto } from "@/components/client/api";
import { Mascot } from "@/components/mascot";

interface QuestionRevealCardProps {
  question: RevealedQuestionDto;
  /** 單題時隱藏題目標題以保持結果舞台純粹；多題時顯示對應題目。 */
  showQuestionText: boolean;
  /** 控制交錯動畫順序。 */
  index?: number;
}

/**
 * 揭曉後的結果卡片：只顯示成立或不成立與台詞，不顯示任何人數或自己的答案。
 */
export function QuestionRevealCard({
  question,
  showQuestionText,
  index = 0,
}: QuestionRevealCardProps) {
  const passed = question.outcome === "passed";
  const outcomeLabel = passed ? "成立" : "不成立";

  return (
    <article
      className={`glow-frame reveal-card rounded-[var(--r-card)] border border-[var(--line)] px-6 ${
        showQuestionText ? "py-7" : "py-11"
      } ${
        passed
          ? "glow-frame--ok bg-[var(--ok-bg)]"
          : "glow-frame--bad bg-[var(--bad-bg)]"
      }`}
      style={{ animationDelay: `${index * 90}ms` }}
    >
      <div
        aria-hidden="true"
        className="reveal-ring"
        style={{
          boxShadow: passed
            ? "inset 0 0 40px var(--ok-glow)"
            : "inset 0 0 40px var(--bad-glow)",
        }}
      />
      {showQuestionText ? (
        <p className="mb-3 text-[14px] text-[var(--faint)] wrap-anywhere">
          {question.text}
        </p>
      ) : null}
      <div className="flex items-center justify-between gap-2">
        <h2
          className={`shrink-0 font-bold leading-[1.1] tracking-[-0.02em] ${
            showQuestionText ? "text-[36px]" : "text-[46px]"
          } ${passed ? "text-[var(--ok)]" : "text-[var(--bad)]"}`}
        >
          {outcomeLabel}
        </h2>
        <Mascot
          pose={passed ? "passed" : "failed"}
          className={`-mr-3 min-w-0 shrink! ${showQuestionText ? "w-[104px]" : "w-[126px]"}`}
        />
      </div>
      {question.closingText ? (
        <p className="reveal-phrase mt-3 text-[20px] leading-[1.5] text-[var(--text)] wrap-anywhere">
          {question.closingText}
        </p>
      ) : null}
    </article>
  );
}
