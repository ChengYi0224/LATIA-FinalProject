"use client";

import { useState } from "react";
import type { QuestionTemplateDto } from "@/components/client/api";
import {
  applyTemplateToDraft,
  filterTemplates,
  type QuestionDraft,
} from "@/components/client/signal-form";
import { Collapsible } from "@/components/collapsible";
import { ChevronDownIcon, CloseIcon } from "@/components/icons";
import { Popover } from "@/components/popover";
import { Stepper } from "@/components/stepper";
import {
  calculateRequiredVotes,
  MAX_ROOM_QUESTIONS,
  MIN_SIGNAL_MEMBERS,
  QUESTION_TEXT_MAX_LENGTH,
} from "@/lib/validation/room";

function TemplatePickerMenu({
  templates,
  selectedId,
  onSelectTemplate,
  onSelectCustom,
}: {
  templates: QuestionTemplateDto[];
  selectedId: string | null;
  onSelectTemplate: (template: QuestionTemplateDto) => void;
  onSelectCustom: () => void;
}) {
  const [query, setQuery] = useState("");
  const [isComposing, setIsComposing] = useState(false);
  const filtered = filterTemplates(templates, query);

  return (
    <div className="p-1">
      <input
        type="text"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onCompositionStart={() => setIsComposing(true)}
        onCompositionEnd={() => setIsComposing(false)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            if (!isComposing && filtered.length > 0) {
              onSelectTemplate(filtered[0]);
            }
          }
        }}
        placeholder="篩選"
        aria-label="篩選模板"
        className="mb-1 h-9 w-full rounded-[8px] border border-[var(--line)] bg-[var(--bg)] px-2.5 text-[14px] text-[var(--text)] outline-none placeholder:text-[var(--faint)] focus:border-[var(--accent)]"
      />
      <div className="max-h-[200px] divide-y divide-[var(--line)] overflow-y-auto">
        {filtered.map((template) => (
          <button
            key={template.id}
            type="button"
            role="menuitem"
            onClick={() => onSelectTemplate(template)}
            className={`flex min-h-[38px] w-full items-center justify-between gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[14px] transition-colors hover:bg-[var(--surface-raised)] ${
              selectedId === template.id
                ? "font-semibold text-[var(--text)]"
                : "text-[var(--muted)]"
            }`}
          >
            <span className="min-w-0 flex-1 wrap-anywhere">{template.text}</span>
            <span className="shrink-0 text-[12px] text-[var(--faint)]">
              {template.defaultThresholdPct}%
            </span>
          </button>
        ))}
        {filtered.length === 0 ? (
          <p className="px-2.5 py-3 text-center text-[13px] text-[var(--faint)]">
            找不到
          </p>
        ) : null}
        <button
          type="button"
          role="menuitem"
          onClick={onSelectCustom}
          className={`flex min-h-[38px] w-full items-center rounded-[6px] px-2.5 py-1.5 text-left text-[14px] transition-colors hover:bg-[var(--surface-raised)] ${
            selectedId === null ? "text-[var(--text)]" : "text-[var(--muted)]"
          }`}
        >
          自訂
        </button>
      </div>
    </div>
  );
}

interface QuestionDraftListProps {
  questions: QuestionDraft[];
  expectedTotal: number;
  templates: QuestionTemplateDto[];
  openThresholdIds: Record<string, boolean>;
  onToggleThreshold: (id: string, open: boolean) => void;
  questionErrors: Record<string, { text?: string; threshold?: string }>;
  formError?: string;
  onAddQuestion: () => void;
  onRemoveQuestion: (id: string) => void;
  onUpdateQuestion: (
    id: string,
    updater: (prev: QuestionDraft) => QuestionDraft,
  ) => void;
}

/**
 * 題目草稿編輯清單，供匿名投票建房與分帳額外選項共用。
 */
export function QuestionDraftList({
  questions,
  expectedTotal,
  templates,
  openThresholdIds,
  onToggleThreshold,
  questionErrors,
  formError,
  onAddQuestion,
  onRemoveQuestion,
  onUpdateQuestion,
}: QuestionDraftListProps) {
  const [openTemplateQuestionId, setOpenTemplateQuestionId] = useState<string | null>(null);
  const safeExpected =
    expectedTotal >= MIN_SIGNAL_MEMBERS ? expectedTotal : MIN_SIGNAL_MEMBERS;

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-[13px] text-[var(--faint)]">題目</span>
        {questions.length < MAX_ROOM_QUESTIONS ? (
          <button
            type="button"
            onClick={onAddQuestion}
            className="text-[14px] font-medium text-[var(--muted)] transition-colors hover:text-[var(--text)]"
          >
            加一題
          </button>
        ) : null}
      </div>
      {formError ? (
        <p className="text-[13px] text-[var(--bad)]" role="alert">
          {formError}
        </p>
      ) : null}

      <div className="space-y-3">
        {questions.map((question, index) => {
          const qError = questionErrors[question.id];
          const canPickTemplate = templates.length > 0 && !question.locked;
          const computedVotes =
            question.thresholdMode === "pct"
              ? calculateRequiredVotes(
                  safeExpected,
                  Math.max(1, Math.min(100, question.thresholdPct || 1)),
                )
              : question.requiredVotes;
          const thresholdSummary =
            question.thresholdMode === "pct"
              ? `${question.thresholdPct}%  ${computedVotes} 人`
              : `${question.requiredVotes} 人`;

          return (
            <div
              key={question.id}
              className={`glow-frame glow-frame--subtle rounded-[var(--r-card)] border border-[var(--line)] bg-[var(--surface)] p-4 ${
                openTemplateQuestionId === question.id ? "z-30" : "z-0"
              }`}
            >
              <div className="flex items-center gap-2">
                <span className="w-4 shrink-0 text-[13px] font-medium text-[var(--faint)]">
                  {index + 1}
                </span>
                <div className="relative flex min-w-0 flex-1 items-center">
                  <input
                    type="text"
                    value={question.text}
                    maxLength={QUESTION_TEXT_MAX_LENGTH}
                    onChange={(event) =>
                      onUpdateQuestion(question.id, (prev) => ({
                        ...prev,
                        templateId: null,
                        templateDefaultPct: null,
                        text: event.target.value,
                      }))
                    }
                    placeholder="問題"
                    disabled={question.locked}
                    aria-label={`題目 ${index + 1}`}
                    aria-invalid={qError?.text ? true : undefined}
                    className={`input-field h-11 w-full bg-[var(--bg)]/60 ${
                      canPickTemplate ? "pr-10" : ""
                    }`}
                  />
                  {canPickTemplate ? (
                    <div className="absolute right-1 flex items-center">
                      <Popover
                        trigger={<ChevronDownIcon className="h-4 w-4" />}
                        triggerAriaLabel={`選擇題目 ${index + 1} 模板`}
                        widthClassName="w-[220px]"
                        onOpenChange={(nextOpen) => {
                          setOpenTemplateQuestionId((prev) =>
                            nextOpen
                              ? question.id
                              : prev === question.id
                                ? null
                                : prev,
                          );
                        }}
                      >
                        {(close) => (
                          <TemplatePickerMenu
                            templates={templates}
                            selectedId={question.templateId}
                            onSelectTemplate={(template) => {
                              onUpdateQuestion(question.id, (prev) =>
                                applyTemplateToDraft(prev, template),
                              );
                              close();
                            }}
                            onSelectCustom={() => {
                              onUpdateQuestion(question.id, (prev) => ({
                                ...prev,
                                templateId: null,
                                templateDefaultPct: null,
                              }));
                              close();
                            }}
                          />
                        )}
                      </Popover>
                    </div>
                  ) : null}
                </div>
                {questions.length > 1 && !question.locked ? (
                  <button
                    type="button"
                    onClick={() => onRemoveQuestion(question.id)}
                    aria-label={`移除題目 ${index + 1}`}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--faint)] transition-colors hover:bg-[var(--control)] hover:text-[var(--text)]"
                  >
                    <CloseIcon className="h-4 w-4" />
                  </button>
                ) : null}
              </div>
              {qError?.text ? (
                <p
                  className="mt-1.5 pl-6 text-[13px] text-[var(--bad)]"
                  role="alert"
                >
                  {qError.text}
                </p>
              ) : null}

              {question.locked ? (
                <p className="mt-2.5 pl-6 text-[13px] text-[var(--faint)]">
                  有人投過了
                </p>
              ) : (
                <Collapsible
                  label="門檻"
                  summary={thresholdSummary}
                  open={Boolean(openThresholdIds[question.id])}
                  onOpenChange={(nextOpen) => onToggleThreshold(question.id, nextOpen)}
                  className="mt-2.5 border-t border-[var(--line)] pt-1"
                >
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <div className="inline-flex shrink-0 rounded-[var(--r-sm)] bg-[var(--bg)] p-0.5">
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateQuestion(question.id, (prev) => ({
                            ...prev,
                            thresholdMode: "pct",
                          }))
                        }
                        className={`rounded-[8px] px-2.5 py-1 text-[13px] font-medium transition-colors ${
                          question.thresholdMode === "pct"
                            ? "bg-[var(--control)] text-[var(--text)]"
                            : "text-[var(--faint)] hover:text-[var(--muted)]"
                        }`}
                      >
                        百分比
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateQuestion(question.id, (prev) => ({
                            ...prev,
                            thresholdMode: "votes",
                            requiredVotes: Math.max(
                              1,
                              Math.min(safeExpected, computedVotes),
                            ),
                          }))
                        }
                        className={`rounded-[8px] px-2.5 py-1 text-[13px] font-medium transition-colors ${
                          question.thresholdMode === "votes"
                            ? "bg-[var(--control)] text-[var(--text)]"
                            : "text-[var(--faint)] hover:text-[var(--muted)]"
                        }`}
                      >
                        人數
                      </button>
                    </div>

                    {question.thresholdMode === "pct" ? (
                      <Stepper
                        value={question.thresholdPct}
                        min={1}
                        max={100}
                        editable
                        suffix="%"
                        ariaLabel={`題目 ${index + 1} 門檻百分比`}
                        onChange={(next) =>
                          onUpdateQuestion(question.id, (prev) => ({
                            ...prev,
                            thresholdPct: next,
                          }))
                        }
                      />
                    ) : (
                      <Stepper
                        value={question.requiredVotes}
                        min={1}
                        max={safeExpected}
                        editable
                        suffix="人"
                        ariaLabel={`題目 ${index + 1} 門檻人數`}
                        onChange={(next) =>
                          onUpdateQuestion(question.id, (prev) => ({
                            ...prev,
                            requiredVotes: next,
                          }))
                        }
                      />
                    )}
                  </div>
                  {qError?.threshold ? (
                    <p
                      className="mt-1.5 text-[13px] text-[var(--bad)]"
                      role="alert"
                    >
                      {qError.threshold}
                    </p>
                  ) : null}
                </Collapsible>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
