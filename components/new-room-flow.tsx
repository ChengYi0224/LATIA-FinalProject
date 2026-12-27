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
import { CrumpledPaper } from "@/components/crumpled-paper";
import { EggCat } from "@/components/egg-cat";
import { BillRoomFlow, type BillStep } from "@/components/bill-room-flow";
import {
  isBillStep,
  resolveBillNavigation,
  syncBillStepStackOnPopState,
  type BillNavStep,
} from "@/components/client/bill-form";
import {
  createSignalRoom,
  fetchRoom,
  fetchTemplates,
  type PublicRoomDto,
  type QuestionTemplateDto,
} from "@/components/client/api";
import {
  buildSignalQuestionPayload,
  createDraftQuestion,
  validateSignalDraft,
  type QuestionDraft,
  type SignalFieldErrors,
} from "@/components/client/signal-form";
import {
  pushRecentRoom,
  readOwnerKey,
  saveOwnerKey,
} from "@/components/client/storage";
import { Copyable } from "@/components/copyable";
import { EmptyState } from "@/components/empty-state";
import { QrCode } from "@/components/qr-code";
import { QuestionDraftList } from "@/components/question-draft-list";
import { Stepper } from "@/components/stepper";
import { useToast } from "@/components/toast";
import { isValidRoomCode, normalizeRoomCode } from "@/lib/rooms/code";
import { managePath } from "@/lib/rooms/link";
import {
  EXPECTED_TOTAL_MAX,
  MAX_ROOM_QUESTIONS,
  MIN_SIGNAL_MEMBERS,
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

export function NewRoomFlow() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { showToast } = useToast();

  const rawStep = searchParams.get("step");
  const step: "type" | "signal" | "share" | BillStep =
    rawStep === "signal" || rawStep === "share"
      ? rawStep
      : isBillStep(rawStep)
        ? rawStep
        : "type";
  const shareCodeParam = normalizeRoomCode(searchParams.get("code") ?? "");

  const nextIdRef = useRef(2);
  const pushedInternalStepRef = useRef(false);
  const billStepStackRef = useRef<BillNavStep[]>([]);

  const [name, setName] = useState("");
  const [expectedTotal, setExpectedTotal] = useState(6);
  const [questions, setQuestions] = useState<QuestionDraft[]>([
    createDraftQuestion("q-1"),
  ]);
  const [templates, setTemplates] = useState<QuestionTemplateDto[]>([]);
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

  useEffect(() => {
    const handlePopState = () => {
      const params = new URLSearchParams(window.location.search);
      const poppedRaw = params.get("step");
      const poppedStep: BillNavStep | null = isBillStep(poppedRaw)
        ? poppedRaw
        : poppedRaw === null
          ? "type"
          : null;
      billStepStackRef.current = syncBillStepStackOnPopState(
        billStepStackRef.current,
        poppedStep,
      );
      if (poppedStep === "type") {
        pushedInternalStepRef.current = false;
      }
    };
    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  }, []);

  const handleBillClick = () => {
    billStepStackRef.current = ["type", "bill-items"];
    router.push("/new?step=bill-items", { transitionTypes: ["nav-forward"] });
  };

  const handleBillNavigate = useCallback(
    (next: BillStep | "type", mode: "forward" | "back") => {
      const targetUrl = next === "type" ? "/new" : `/new?step=${next}`;
      const currentStep: BillNavStep = isBillStep(step) ? step : "type";
      const nav = resolveBillNavigation(
        billStepStackRef.current,
        currentStep,
        next,
        mode,
      );
      billStepStackRef.current = nav.nextStack;
      if (nav.method === "push") {
        router.push(targetUrl, { transitionTypes: ["nav-forward"] });
        return;
      }
      if (nav.method === "back") {
        router.back();
        return;
      }
      router.replace(targetUrl, { transitionTypes: ["nav-back"] });
    },
    [router, step],
  );

  const handleRoomCreated = useCallback(
    (room: PublicRoomDto, ownerKey: string) => {
      saveOwnerKey(room.code, ownerKey);
      pushRecentRoom(room.code);
      setCreatedRoom({ code: room.code, name: room.name, ownerKey });
      billStepStackRef.current = [];
      showToast("已儲存");
      router.replace(`/new?step=share&code=${encodeURIComponent(room.code)}`, {
        transitionTypes: ["nav-forward"],
      });
    },
    [router, setCreatedRoom, showToast],
  );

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
    setName("");
    setExpectedTotal(6);
    nextIdRef.current = 2;
    setQuestions([createDraftQuestion("q-1")]);
    setOpenThresholdIds({});
    setFieldErrors({ questions: {} });
    setSubmitError(null);
    handleRoomCreated(room, ownerKey);
  };

  if (step === "type") {
    return (
      <div className="relative flex flex-1 flex-col">
        <EggCat kind="paper" first={[6, 11]} />
        <div className="relative z-10 flex items-center">
          <BackButton href="/" preferHistoryBack />
        </div>

        <div className="flex flex-1 flex-col gap-[min(24dvh,160px)] pl-12">
          <button
            type="button"
            onClick={handleBillClick}
            data-cat="slip"
            data-cat-edge="bottom"
            className="slip stagger-item mr-4 max-h-[440px] flex-1 transition-transform duration-200 active:scale-[0.985]"
            style={{ ["--i" as string]: 0 }}
          >
            <span className="text-[52px]">分帳</span>
          </button>

          <button
            type="button"
            onClick={handleGoToSignal}
            data-cat="home"
            data-cat-edge="bottom"
            data-cat-lift="18"
            className="crumple stagger-item mb-4 flex items-center gap-5 self-start py-4 pr-2 text-left transition-transform duration-200 active:scale-[0.97]"
            style={{ ["--i" as string]: 1 }}
          >
            <CrumpledPaper className="w-[124px]" />
            <span className="text-[30px] font-bold leading-none tracking-[-0.02em] whitespace-nowrap text-[var(--text)]">
              匿名投票
            </span>
          </button>
        </div>
      </div>
    );
  }

  if (isBillStep(step)) {
    return (
      <BillRoomFlow
        step={step}
        onNavigateStep={handleBillNavigate}
        onCreated={handleRoomCreated}
      />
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
    const ownerPath = ownerKey ? managePath(shareCode, ownerKey) : null;
    const ownerUrl = ownerPath && origin ? `${origin}${ownerPath}` : ownerPath;

    return (
      <div className="relative flex flex-1 flex-col page-enter">
        <EggCat kind="peek" first={[4, 8]} />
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
          <div data-cat="home">
            <QrCode value={roomUrl} ariaLabel="房間 QR code" />
          </div>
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
              // 網址帶著房主金鑰，按下去才送出
              prefetch={false}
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
    <form onSubmit={handleSubmit} noValidate className="relative flex flex-1 flex-col page-enter">
      <EggCat />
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
