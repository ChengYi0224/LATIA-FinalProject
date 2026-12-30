"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { BackButton, markInternalNav } from "@/components/back-button";
import { CrumpledPaper } from "@/components/crumpled-paper";
import { EggCat } from "@/components/egg-cat";
import { BillRoomFlow, type BillStep } from "@/components/bill-room-flow";
import {
  createBillRoom,
  createSignalRoom,
  fetchRoom,
  type PublicRoomDto,
} from "@/components/client/api";
import { createBillDraftStore } from "@/components/client/bill-draft-store";
import {
  buildCreateBillRoomPayload,
  isBillStep,
  type BillDraft,
} from "@/components/client/bill-form";
import { buildSignalQuestionPayload } from "@/components/client/signal-form";
import { useBillSteps } from "@/components/client/use-bill-steps";
import {
  pushRecentRoom,
  readOwnerKey,
  readRoomType,
  saveOwnerKey,
  savePayment,
  saveRoomType,
} from "@/components/client/storage";
import { Copyable } from "@/components/copyable";
import { EmptyState } from "@/components/empty-state";
import { PageTitle } from "@/components/page-title";
import { QrCode } from "@/components/qr-code";
import {
  SignalRoomForm,
  useSignalRoomForm,
  type SignalRoomValues,
} from "@/components/signal-room-form";
import { TripRoomFlow } from "@/components/trip-room-flow";
import { useToast } from "@/components/toast";
import { isValidRoomCode, normalizeRoomCode } from "@/lib/rooms/code";
import { managePath } from "@/lib/rooms/link";

interface CreatedRoomState {
  code: string;
  name: string;
  type: PublicRoomDto["type"];
  ownerKey: string | null;
}

const newBillDraftStore = createBillDraftStore();

const subscribeNoop = () => () => {};

function displayShortUrl(url: string): string {
  return url.replace(/^https?:\/\//, "");
}

export function NewRoomFlow() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { showToast } = useToast();

  const rawStep = searchParams.get("step");
  // 「旅行」還沒放在建立房間頁，和新的建立房間頁一起放。先用 /new?step=trip 打開
  const step: "type" | "signal" | "trip" | "share" | BillStep =
    rawStep === "signal" || rawStep === "trip" || rawStep === "share"
      ? rawStep
      : isBillStep(rawStep)
        ? rawStep
        : "type";
  const shareCodeParam = normalizeRoomCode(searchParams.get("code") ?? "");

  const pushedInternalStepRef = useRef(false);

  const signalForm = useSignalRoomForm();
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
  const storedRoomType = useSyncExternalStore(
    subscribeNoop,
    () => (shareCode ? readRoomType(shareCode) : null),
    () => null,
  );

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

  const handleBackFromForm = useCallback(() => {
    if (pushedInternalStepRef.current) {
      pushedInternalStepRef.current = false;
      router.back();
      return;
    }
    router.replace("/new", { transitionTypes: ["nav-back"] });
  }, [router]);

  const { navigate: navigateBill, finish: finishBill } = useBillSteps({
    step: isBillStep(step) ? step : "type",
    getUrl: (next) => (next === "type" ? "/new" : `/new?step=${next}`),
    onPopToType: () => {
      pushedInternalStepRef.current = false;
    },
  });

  const handleRoomCreated = useCallback(
    // 旅行房間也存房主金鑰給同一頁辨識房主身分，但不另外顯示房主連結或房主頁面
    (room: PublicRoomDto, ownerKey: string | null) => {
      if (ownerKey) {
        saveOwnerKey(room.code, ownerKey);
      }
      saveRoomType(room.code, room.type);
      pushRecentRoom(room.code);
      setCreatedRoom({ code: room.code, name: room.name, type: room.type, ownerKey });
      finishBill();
      showToast("已儲存");
      router.replace(`/new?step=share&code=${encodeURIComponent(room.code)}`, {
        transitionTypes: ["nav-forward"],
      });
    },
    [finishBill, router, setCreatedRoom, showToast],
  );

  const handleCreateBill = async (draft: BillDraft): Promise<string | null> => {
    const payload = buildCreateBillRoomPayload(draft);
    const res = await createBillRoom(payload);
    if (!res.ok) {
      return res.message;
    }
    if (payload.payment) {
      savePayment(payload.payment);
    }
    newBillDraftStore.reset();
    handleRoomCreated(res.data.room, res.data.ownerKey);
    return null;
  };

  const handleCreateSignal = async (values: SignalRoomValues): Promise<string | null> => {
    const res = await createSignalRoom({
      type: "signal",
      name: values.name.trim(),
      expectedTotal: values.expectedTotal,
      questions: values.questions.map(buildSignalQuestionPayload),
    });
    if (!res.ok) {
      return res.message;
    }
    signalForm.reset();
    handleRoomCreated(res.data.room, res.data.ownerKey);
    return null;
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
            onClick={() => navigateBill("bill-items", "forward")}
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

  if (step === "trip") {
    return <TripRoomFlow onBack={handleBackFromForm} onCreated={handleRoomCreated} />;
  }

  if (isBillStep(step)) {
    return (
      <BillRoomFlow
        // 建好一間再開下一間時，步驟裡打到一半的字要清掉
        key={createdRoom?.code}
        step={step}
        store={newBillDraftStore}
        onNavigateStep={navigateBill}
        onSubmit={handleCreateBill}
      />
    );
  }

  if (step === "share") {
    const isTrip =
      createdRoom && createdRoom.code === shareCode
        ? createdRoom.type === "trip"
        : storedRoomType === "trip";
    const ownerKey = isTrip
      ? null
      : createdRoom && createdRoom.code === shareCode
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

        <PageTitle>{title}</PageTitle>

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
            className={`btn-base flex-1 ${ownerPath ? "" : "btn-primary"}`}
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
    <SignalRoomForm
      form={signalForm}
      onBack={handleBackFromForm}
      onSubmit={handleCreateSignal}
      hasTypeStep
    />
  );
}
