"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { BackButton } from "@/components/back-button";
import { Banner } from "@/components/banner";
import { fetchTemplates, type QuestionTemplateDto } from "@/components/client/api";
import {
  createDraftQuestion,
  validateSignalDraft,
  type QuestionDraft,
  type SignalFieldErrors,
} from "@/components/client/signal-form";
import { EggCat } from "@/components/egg-cat";
import { QuestionDraftList } from "@/components/question-draft-list";
import { Stepper } from "@/components/stepper";
import {
  EXPECTED_TOTAL_MAX,
  MAX_ROOM_QUESTIONS,
  MIN_SIGNAL_MEMBERS,
  ROOM_NAME_MAX_LENGTH,
} from "@/lib/validation/room";

export interface SignalRoomValues {
  name: string;
  expectedTotal: number;
  questions: QuestionDraft[];
}

function createDefaultValues(): SignalRoomValues {
  return { name: "", expectedTotal: 6, questions: [createDraftQuestion("q-1")] };
}

/** 填到一半的匿名投票房間。放在外層，換頁再回來時還在。 */
export function useSignalRoomForm() {
  const [values, setValues] = useState(createDefaultValues);
  const nextIdRef = useRef(2);
  return {
    values,
    setValues,
    createQuestionId: () => `q-${nextIdRef.current++}`,
    reset: (next: SignalRoomValues = createDefaultValues()) => setValues(next),
  };
}

interface SignalRoomFormProps {
  form: ReturnType<typeof useSignalRoomForm>;
  onBack: () => void;
  /** 儲存。失敗時回傳要顯示的原因，成功時由外層換頁。 */
  onSubmit: (values: SignalRoomValues) => Promise<string | null>;
  /** 前面有選房間種類那一步時，右上角顯示進度。 */
  hasTypeStep?: boolean;
}

/** 匿名投票房間的表單，建房和編輯房間共用。 */
export function SignalRoomForm({
  form,
  onBack,
  onSubmit,
  hasTypeStep = false,
}: SignalRoomFormProps) {
  const { values, setValues } = form;
  const { name, expectedTotal, questions } = values;
  const [templates, setTemplates] = useState<QuestionTemplateDto[]>([]);
  const [openThresholdIds, setOpenThresholdIds] = useState<Record<string, boolean>>({});
  const [fieldErrors, setFieldErrors] = useState<SignalFieldErrors>({ questions: {} });
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    void fetchTemplates().then((res) => {
      if (active && res.ok && Array.isArray(res.data?.templates)) {
        setTemplates(res.data.templates);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const clearQuestionError = (id: string) => {
    setFieldErrors((prev) => {
      if (!prev.questions[id] && !prev.form) {
        return prev;
      }
      const nextQuestions = { ...prev.questions };
      delete nextQuestions[id];
      return { ...prev, form: undefined, questions: nextQuestions };
    });
  };

  const updateQuestion = (
    id: string,
    updater: (prev: QuestionDraft) => QuestionDraft,
  ) => {
    setValues((prev) => ({
      ...prev,
      questions: prev.questions.map((q) => (q.id === id ? updater(q) : q)),
    }));
    clearQuestionError(id);
  };

  const addQuestion = () => {
    if (questions.length >= MAX_ROOM_QUESTIONS) {
      return;
    }
    const question = createDraftQuestion(form.createQuestionId());
    setValues((prev) => ({ ...prev, questions: [...prev.questions, question] }));
  };

  const removeQuestion = (id: string) => {
    if (questions.length <= 1) {
      return;
    }
    setValues((prev) => ({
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
    clearQuestionError(id);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) {
      return;
    }

    const errors = validateSignalDraft(name, expectedTotal, questions);
    if (errors) {
      setFieldErrors(errors);
      setSubmitError(null);
      const idsWithThresholdError = Object.entries(errors.questions)
        .filter(([, qErr]) => Boolean(qErr.threshold))
        .map(([id]) => id);
      if (idsWithThresholdError.length > 0) {
        setOpenThresholdIds((prev) => {
          const next = { ...prev };
          for (const id of idsWithThresholdError) {
            next[id] = true;
          }
          return next;
        });
      }
      return;
    }

    setFieldErrors({ questions: {} });
    setSubmitError(null);
    setSubmitting(true);

    setSubmitError(await onSubmit(values));
    setSubmitting(false);
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="relative flex flex-1 flex-col page-enter">
      <EggCat />
      <div className="mb-2 flex items-center justify-between">
        <BackButton onClick={onBack} />
        {hasTypeStep ? (
          <div className="flex items-center gap-1.5" aria-hidden="true">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--control)]" />
            <span className="h-1.5 w-4 rounded-full bg-[var(--text)]" />
          </div>
        ) : null}
      </div>

      <h1
        className="stagger-item mb-6 text-[28px] font-bold leading-[1.2] tracking-[-0.015em]"
        style={{ ["--i" as string]: 0 }}
      >
        匿名投票
      </h1>

      <div className="stagger-item space-y-6 pb-20" style={{ ["--i" as string]: 1 }}>
        <div>
          <label
            htmlFor="room-name"
            className="mb-1.5 block text-[13px] text-[var(--faint)]"
          >
            房間名稱
          </label>
          <input
            id="room-name"
            type="text"
            value={name}
            maxLength={ROOM_NAME_MAX_LENGTH}
            onChange={(event) => {
              setValues((prev) => ({ ...prev, name: event.target.value }));
              if (fieldErrors.name) {
                setFieldErrors((prev) => ({ ...prev, name: undefined }));
              }
            }}
            placeholder="週五聚餐"
            aria-invalid={fieldErrors.name ? true : undefined}
            className="w-full border-0 border-b border-[var(--line-bright)] bg-transparent px-0 py-2.5 text-[20px] font-semibold text-[var(--text)] outline-none transition-colors placeholder:font-normal placeholder:text-[var(--faint)] focus:border-[var(--accent)]"
          />
          {fieldErrors.name ? (
            <p className="mt-1.5 text-[13px] text-[var(--bad)]" role="alert">
              {fieldErrors.name}
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-1.5 border-b border-[var(--line)] pb-5">
          <div className="flex items-center justify-between gap-3">
            <span className="text-[15px] text-[var(--text)]">預計人數</span>
            <Stepper
              value={expectedTotal}
              min={MIN_SIGNAL_MEMBERS}
              max={EXPECTED_TOTAL_MAX}
              editable
              ariaLabel="預計人數"
              onChange={(next) => {
                setValues((prev) => ({ ...prev, expectedTotal: next }));
                if (fieldErrors.expectedTotal) {
                  setFieldErrors((prev) => ({
                    ...prev,
                    expectedTotal: undefined,
                  }));
                }
              }}
            />
          </div>
          {fieldErrors.expectedTotal ? (
            <p className="text-right text-[13px] text-[var(--bad)]" role="alert">
              {fieldErrors.expectedTotal}
            </p>
          ) : null}
        </div>

        <QuestionDraftList
          questions={questions}
          expectedTotal={expectedTotal}
          templates={templates}
          openThresholdIds={openThresholdIds}
          onToggleThreshold={(id, nextOpen) =>
            setOpenThresholdIds((prev) => ({
              ...prev,
              [id]: nextOpen,
            }))
          }
          questionErrors={fieldErrors.questions}
          formError={fieldErrors.form}
          onAddQuestion={addQuestion}
          onRemoveQuestion={removeQuestion}
          onUpdateQuestion={updateQuestion}
        />
      </div>

      <div className="flex-1" />

      <div data-cat="home" className="sticky bottom-0 -mx-5 border-t border-[var(--line)]/70 bg-[var(--bg)]/90 px-5 pt-3 pb-[max(16px,env(safe-area-inset-bottom))] backdrop-blur-md">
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
