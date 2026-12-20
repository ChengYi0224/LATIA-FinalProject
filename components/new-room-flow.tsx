"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { BackButton, markInternalNav } from "@/components/back-button";
import { Banner } from "@/components/banner";
import {
  createSignalRoom,
  fetchRoom,
  fetchTemplates,
  type QuestionTemplateDto,
} from "@/components/client/api";
import {
  applyTemplateToDraft,
  buildSignalQuestionPayload,
  createDraftQuestion,
  filterTemplates,
  validateSignalDraft,
  type QuestionDraft,
  type SignalFieldErrors,
} from "@/components/client/signal-form";
import {
  pushRecentRoom,
  readOwnerKey,
  saveOwnerKey,
} from "@/components/client/storage";
import { Collapsible } from "@/components/collapsible";
import { Copyable } from "@/components/copyable";
import { EmptyState } from "@/components/empty-state";
import { ChevronDownIcon, CloseIcon } from "@/components/icons";
import { Popover } from "@/components/popover";
import { QrCode } from "@/components/qr-code";
import { Stepper } from "@/components/stepper";
import { useToast } from "@/components/toast";
import { isValidRoomCode, normalizeRoomCode } from "@/lib/rooms/code";
import {
  calculateRequiredVotes,
  EXPECTED_TOTAL_MAX,
  MAX_ROOM_QUESTIONS,
  MIN_SIGNAL_MEMBERS,
  QUESTION_TEXT_MAX_LENGTH,
  ROOM_NAME_MAX_LENGTH,
} from "@/lib/validation/room";

interface CreatedRoomState {
  code: string;
  name: string;
  ownerKey: string | null;
}

const subscribeNoop = () => () => {};

function displayShortUrl(url: string): string {
  return url.replace(/^https?:\/\//, "");
}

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
      <div className="max-h-[200px] overflow-y-auto divide-y divide-[var(--line)]">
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

export function NewRoomFlow() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { showToast } = useToast();

  const rawStep = searchParams.get("step");
  const step: "type" | "signal" | "share" =
    rawStep === "signal" || rawStep === "share" ? rawStep : "type";
  const shareCodeParam = normalizeRoomCode(searchParams.get("code") ?? "");

  const nextIdRef = useRef(2);
  const pushedInternalStepRef = useRef(false);

  const [name, setName] = useState("");
  const [expectedTotal, setExpectedTotal] = useState(6);
  const [questions, setQuestions] = useState<QuestionDraft[]>([
    createDraftQuestion("q-1"),
  ]);
  const [templates, setTemplates] = useState<QuestionTemplateDto[]>([]);
  const [openTemplateQuestionId, setOpenTemplateQuestionId] = useState<string | null>(null);
  const [openThresholdIds, setOpenThresholdIds] = useState<Record<string, boolean>>({});
  const [fieldErrors, setFieldErrors] = useState<SignalFieldErrors>({
    questions: {},
  });
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [createdRoom, setCreatedRoom] = useState<CreatedRoomState | null>(null);
  const [fetchedShareNames, setFetchedShareNames] = useState<Record<string, string>>({});

  const origin = useSyncExternalStore(
    subscribeNoop,
    () => window.location.origin,
    () => "",
  );
  const shareCode =
    step === "share"
      ? createdRoom && createdRoom.code === shareCodeParam
        ? createdRoom.code
        : isValidRoomCode(shareCodeParam)
          ? shareCodeParam
          : ""
      : "";
  const storedOwnerKey = useSyncExternalStore(
    subscribeNoop,
    () => (shareCode ? readOwnerKey(shareCode) : null),
    () => null,
  );

  useEffect(() => {
    if (step !== "signal") {
      return;
    }
    let active = true;
    void fetchTemplates().then((res) => {
      if (active && res.ok && Array.isArray(res.data?.templates)) {
        setTemplates(res.data.templates);
      }
    });
    return () => {
      active = false;
    };
  }, [step]);

  useEffect(() => {
    if (step !== "share" || !shareCode) {
      return;
    }
    if (createdRoom && createdRoom.code === shareCode) {
      return;
    }
    let active = true;
    void fetchRoom(shareCode).then((res) => {
      if (active && res.ok) {
        setFetchedShareNames((prev) => ({
          ...prev,
          [shareCode]: res.data.room.name,
        }));
      }
    });
    return () => {
      active = false;
    };
  }, [createdRoom, shareCode, step]);

  const handleGoToSignal = () => {
    pushedInternalStepRef.current = true;
    router.push("/new?step=signal", { transitionTypes: ["nav-forward"] });
  };

  const handleBackFromSignal = useCallback(() => {
    if (pushedInternalStepRef.current) {
      pushedInternalStepRef.current = false;
      router.back();
      return;
    }
    router.replace("/new", { transitionTypes: ["nav-back"] });
  }, [router]);

  const handleBillClick = () => {
    showToast("尚未開放");
  };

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
    setQuestions((prev) => prev.map((q) => (q.id === id ? updater(q) : q)));
    clearQuestionError(id);
  };

  const addQuestion = () => {
    if (questions.length >= MAX_ROOM_QUESTIONS) {
      return;
    }
    const id = `q-${nextIdRef.current++}`;
    setQuestions((prev) => [...prev, createDraftQuestion(id)]);
  };

  const removeQuestion = (id: string) => {
    if (questions.length <= 1) {
      return;
    }
    setQuestions((prev) => prev.filter((q) => q.id !== id));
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

    const res = await createSignalRoom({
      type: "signal",
      name: name.trim(),
      expectedTotal,
      questions: questions.map(buildSignalQuestionPayload),
    });
    setSubmitting(false);

    if (!res.ok) {
      setSubmitError(res.message);
      return;
    }

    const { room, ownerKey } = res.data;
    saveOwnerKey(room.code, ownerKey);
    pushRecentRoom(room.code);
    setCreatedRoom({ code: room.code, name: room.name, ownerKey });
    setName("");
    setExpectedTotal(6);
    nextIdRef.current = 2;
    setQuestions([createDraftQuestion("q-1")]);
    setOpenThresholdIds({});
    setOpenTemplateQuestionId(null);
    setFieldErrors({ questions: {} });
    setSubmitError(null);
    showToast("已儲存");
    router.replace(`/new?step=share&code=${encodeURIComponent(room.code)}`, {
      transitionTypes: ["nav-forward"],
    });
  };

  if (step === "type") {
    return (
      <div className="flex flex-1 flex-col">
        <div className="mb-3 flex items-center">
          <BackButton href="/" preferHistoryBack />
        </div>

        <div className="flex flex-1 flex-col gap-3.5 pb-4">
          <button
            type="button"
            onClick={handleBillClick}
            className="glow-frame glow-frame--subtle stagger-item flex flex-1 flex-col justify-end rounded-[var(--r-card)] border border-[var(--line)] bg-[var(--surface)] p-6 text-left transition-all duration-200 hover:bg-[var(--surface-raised)] active:scale-[0.985]"
            style={{ ["--i" as string]: 0 }}
          >
            <span className="text-[28px] font-bold tracking-[-0.01em] text-[var(--muted)]">
              分帳
            </span>
          </button>

          <button
            type="button"
            onClick={handleGoToSignal}
            className="glow-frame stagger-item flex flex-1 flex-col justify-end rounded-[var(--r-card)] border border-[var(--line)] bg-[var(--surface)] p-6 text-left transition-all duration-200 hover:bg-[var(--surface-raised)] active:scale-[0.985]"
            style={{ ["--i" as string]: 1 }}
          >
            <span className="text-[28px] font-bold tracking-[-0.01em] text-[var(--text)]">
              匿名投票
            </span>
          </button>
        </div>
      </div>
    );
  }

  if (step === "share") {
    const ownerKey =
      createdRoom && createdRoom.code === shareCode
        ? createdRoom.ownerKey
        : storedOwnerKey;
    const title =
      createdRoom && createdRoom.code === shareCode
        ? createdRoom.name
        : fetchedShareNames[shareCode] ?? shareCode;

    if (!shareCode) {
      return (
        <div className="flex flex-1 flex-col">
          <div className="mb-3 flex items-center">
            <BackButton href="/new" />
          </div>
          <div className="flex flex-1 flex-col justify-center">
            <EmptyState
              title="找不到這個房間"
              action={
                <Link href="/new" transitionTypes={["nav-back"]} className="btn-base">
                  重新建立
                </Link>
              }
            />
          </div>
        </div>
      );
    }

    const roomPath = `/r/${shareCode}`;
    const roomUrl = origin ? `${origin}${roomPath}` : roomPath;
    const ownerPath = ownerKey
      ? `/manage/${shareCode}?k=${encodeURIComponent(ownerKey)}`
      : null;
    const ownerUrl = ownerPath && origin ? `${origin}${ownerPath}` : ownerPath;

    return (
      <div className="flex flex-1 flex-col page-enter">
        <div className="mb-3 flex items-center">
          <BackButton href="/new" preferHistoryBack />
        </div>

        <h1
          className="stagger-item mb-6 text-[28px] font-bold leading-[1.2] tracking-[-0.015em] wrap-anywhere"
          style={{ ["--i" as string]: 0 }}
        >
          {title}
        </h1>

        <div
          className="stagger-item mb-7 flex justify-center"
          style={{ ["--i" as string]: 1 }}
        >
          <QrCode value={roomUrl} ariaLabel="房間 QR code" />
        </div>

        <div
          className="stagger-item space-y-2.5"
          style={{ ["--i" as string]: 2 }}
        >
          <Copyable value={shareCode} variant="code" ariaLabel="複製房間代碼" />
          <Copyable
            value={roomUrl}
            label={displayShortUrl(roomUrl)}
            ariaLabel="複製房間連結"
            mono
          />
          {ownerUrl ? (
            <Copyable
              value={ownerUrl}
              label="房主連結"
              ariaLabel="複製房主連結"
            />
          ) : null}
        </div>

        <div className="flex-1" />

        <div
          className="stagger-item mt-7 flex items-center justify-between gap-3 pt-2"
          style={{ ["--i" as string]: 3 }}
        >
          <Link
            href={roomPath}
            transitionTypes={["nav-forward"]}
            onClick={markInternalNav}
            className="btn-base flex-1"
          >
            前往房間
          </Link>
          {ownerPath ? (
            <Link
              href={ownerPath}
              transitionTypes={["nav-forward"]}
              onClick={markInternalNav}
              className="btn-base btn-primary flex-1"
            >
              房主頁面
            </Link>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-1 flex-col page-enter">
      <div className="mb-2 flex items-center justify-between">
        <BackButton onClick={handleBackFromSignal} />
        <div className="flex items-center gap-1.5" aria-hidden="true">
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--control)]" />
          <span className="h-1.5 w-4 rounded-full bg-[var(--text)]" />
        </div>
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
              setName(event.target.value);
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
                setExpectedTotal(next);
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

        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[13px] text-[var(--faint)]">題目</span>
            {questions.length < MAX_ROOM_QUESTIONS ? (
              <button
                type="button"
                onClick={addQuestion}
                className="text-[14px] font-medium text-[var(--muted)] transition-colors hover:text-[var(--text)]"
              >
                加一題
              </button>
            ) : null}
          </div>
          {fieldErrors.form ? (
            <p className="text-[13px] text-[var(--bad)]" role="alert">
              {fieldErrors.form}
            </p>
          ) : null}

          <div className="space-y-3">
            {questions.map((question, index) => {
              const qError = fieldErrors.questions[question.id];
              const safeExpected =
                expectedTotal >= MIN_SIGNAL_MEMBERS
                  ? expectedTotal
                  : MIN_SIGNAL_MEMBERS;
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
                          updateQuestion(question.id, (prev) => ({
                            ...prev,
                            templateId: null,
                            templateDefaultPct: null,
                            text: event.target.value,
                          }))
                        }
                        placeholder="問題"
                        aria-label={`題目 ${index + 1}`}
                        aria-invalid={qError?.text ? true : undefined}
                        className={`input-field h-11 w-full bg-[var(--bg)]/60 ${
                          templates.length > 0 ? "pr-10" : ""
                        }`}
                      />
                      {templates.length > 0 ? (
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
                                  updateQuestion(question.id, (prev) =>
                                    applyTemplateToDraft(prev, template),
                                  );
                                  close();
                                }}
                                onSelectCustom={() => {
                                  updateQuestion(question.id, (prev) => ({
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
                    {questions.length > 1 ? (
                      <button
                        type="button"
                        onClick={() => removeQuestion(question.id)}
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

                  <Collapsible
                    label="門檻"
                    summary={thresholdSummary}
                    open={Boolean(openThresholdIds[question.id])}
                    onOpenChange={(nextOpen) =>
                      setOpenThresholdIds((prev) => ({
                        ...prev,
                        [question.id]: nextOpen,
                      }))
                    }
                    className="mt-2.5 border-t border-[var(--line)] pt-1"
                  >
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <div className="inline-flex shrink-0 rounded-[var(--r-sm)] bg-[var(--bg)] p-0.5">
                        <button
                          type="button"
                          onClick={() =>
                            updateQuestion(question.id, (prev) => ({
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
                            updateQuestion(question.id, (prev) => ({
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
                            updateQuestion(question.id, (prev) => ({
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
                            updateQuestion(question.id, (prev) => ({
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
                </div>
              );
            })}
          </div>
        </section>
      </div>

      <div className="flex-1" />

      <div className="sticky bottom-0 -mx-5 border-t border-[var(--line)]/70 bg-[var(--bg)]/90 px-5 pt-3 pb-[max(16px,env(safe-area-inset-bottom))] backdrop-blur-md">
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
