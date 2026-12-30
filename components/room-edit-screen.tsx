"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { BackButton, canUseHistoryBack } from "@/components/back-button";
import { BillRoomFlow, type BillStep } from "@/components/bill-room-flow";
import {
  fetchEditRoom,
  ROOM_REPLACED_MESSAGE,
  updateRoom,
  type EditRoomDto,
  type EditRoomPayload,
} from "@/components/client/api";
import { createBillDraftStore } from "@/components/client/bill-draft-store";
import {
  buildEditBillRoomPayload,
  createBillDraftFromRoom,
  isBillStep,
  refreshBillDraft,
  splitRepayMembers,
} from "@/components/client/bill-form";
import {
  buildEditQuestionPayload,
  createQuestionDraftFromRoom,
  restoreLockedQuestions,
} from "@/components/client/signal-form";
import { clearBillDraft, readBillDraft, savePayment } from "@/components/client/storage";
import { useBillSteps } from "@/components/client/use-bill-steps";
import { EmptyState } from "@/components/empty-state";
import { ManageForbiddenScreen } from "@/components/manage-forbidden-screen";
import { Modal } from "@/components/modal";
import {
  SignalRoomForm,
  useSignalRoomForm,
  type SignalRoomValues,
} from "@/components/signal-room-form";
import { useToast } from "@/components/toast";
import { normalizeRoomCode } from "@/lib/rooms/code";
import { editPath, managePath } from "@/lib/rooms/link";

type LoadState =
  | { kind: "loading" }
  | { kind: "forbidden" }
  | { kind: "error"; message: string }
  /** 每次重新載入編號都不同，讓表單從頭開始。 */
  | { kind: "ready"; type: "bill" | "signal"; loadId: number };

function createSignalValues({ room, expectedTotal, questions }: EditRoomDto): SignalRoomValues {
  return {
    name: room.name,
    expectedTotal,
    questions: questions.map((question) => createQuestionDraftFromRoom(question, expectedTotal)),
  };
}

/** 房主編輯已經建好的房間，畫面和建房時一樣。 */
export function RoomEditScreen({ code: rawCode }: { code: string }) {
  const code = normalizeRoomCode(rawCode);
  const router = useRouter();
  const searchParams = useSearchParams();
  const { showToast } = useToast();
  const ownerKey = searchParams.get("k")?.trim() ?? "";
  const rawStep = searchParams.get("step");
  const step: BillStep = isBillStep(rawStep) ? rawStep : "bill-items";

  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [store] = useState(() => createBillDraftStore(code));
  const signalForm = useSignalRoomForm();
  /** 匿名投票房間打開編輯時的版本。分帳的跟著草稿存。 */
  const signalVersionRef = useRef("");
  const cameFromManageRef = useRef(false);
  const leavingRef = useRef(false);
  /** 改完金額會變動、已收到要取消的人，等房主確認。 */
  const [repay, setRepay] = useState<{
    members: Array<{ id: string; name: string }>;
    payload: EditRoomPayload;
  } | null>(null);
  const [confirming, setConfirming] = useState(false);

  const { navigate, finish } = useBillSteps({
    step,
    getUrl: (next) =>
      next === "type" ? managePath(code, ownerKey) : editPath(code, ownerKey, next),
  });

  // 中途用瀏覽器的上一頁、下一頁跳過步驟，步數會少算，還在編輯頁就繼續往回退
  useEffect(() => {
    const keepLeaving = () => {
      if (leavingRef.current && window.location.pathname.endsWith("/edit")) {
        window.history.back();
      }
    };
    window.addEventListener("popstate", keepLeaving);
    return () => {
      window.removeEventListener("popstate", keepLeaving);
    };
  }, []);

  const applyRoom = useEffectEvent((data: EditRoomDto) => {
    if (data.bill) {
      // 改到一半重新整理時接著改
      const saved = readBillDraft(undefined, code);
      const refreshed = saved && refreshBillDraft(saved, data, data.bill);
      store.set(refreshed ?? createBillDraftFromRoom(data, data.bill));
      if (saved && !refreshed) {
        showToast(ROOM_REPLACED_MESSAGE);
      }
    } else {
      signalVersionRef.current = data.version;
      signalForm.reset(createSignalValues(data));
    }
    setState({ kind: "ready", type: data.room.type, loadId: Date.now() });
  });

  useEffect(() => {
    let active = true;
    cameFromManageRef.current = canUseHistoryBack();
    leavingRef.current = false;
    void fetchEditRoom(code, ownerKey).then((res) => {
      if (!active) {
        return;
      }
      if (!res.ok) {
        setState(
          res.status === 403
            ? { kind: "forbidden" }
            : { kind: "error", message: res.message },
        );
        return;
      }
      if (res.data.room.status === "closed") {
        setState({ kind: "error", message: "房間已關閉" });
        return;
      }
      applyRoom(res.data);
    });
    return () => {
      active = false;
      // 離開後畫面會被留著，下次進來要重新讀
      setState({ kind: "loading" });
    };
  }, [code, ownerKey]);

  /** 回房主頁。從房主頁進來的就往回退，返回鍵才不會又回到編輯。 */
  const leave = (steps: number) => {
    if (cameFromManageRef.current) {
      leavingRef.current = true;
      window.history.go(-steps);
      return;
    }
    router.replace(managePath(code, ownerKey), { transitionTypes: ["nav-back"] });
  };

  /**
   * 編輯到一半有人投票或改了認領，換成最新的，其他改過的留著，就能再存一次。
   * 別台裝置存過時，整份換成房間現在的內容，回傳 true。
   */
  const refreshFromRoom = async (): Promise<boolean> => {
    const res = await fetchEditRoom(code, ownerKey);
    if (!res.ok) {
      return false;
    }
    const { version, bill, questions, expectedTotal } = res.data;
    if (bill) {
      const refreshed = refreshBillDraft(store.get(), res.data, bill);
      store.set(refreshed ?? createBillDraftFromRoom(res.data, bill));
      return refreshed === null;
    }
    if (version !== signalVersionRef.current) {
      signalVersionRef.current = version;
      signalForm.reset(createSignalValues(res.data));
      return true;
    }
    signalForm.setValues((prev) => ({
      ...prev,
      questions: restoreLockedQuestions(prev.questions, questions, expectedTotal),
    }));
    return false;
  };

  const save = async (payload: EditRoomPayload): Promise<string | null> => {
    const res = await updateRoom(code, ownerKey, payload);
    if (!res.ok) {
      if (res.error === "paid_changed") {
        // 確認的時候又有別人被勾已收到，視窗換成新的名單再問一次
        setRepay({ members: res.members ?? [], payload });
        return null;
      }
      setRepay(null);
      if (["question_locked", "conflict", "gone"].includes(res.error)) {
        if (await refreshFromRoom()) {
          return ROOM_REPLACED_MESSAGE;
        }
      }
      return res.message;
    }
    setRepay(null);
    if (payload.type === "bill" && payload.payment) {
      savePayment(payload.payment);
    }
    // 只清掉暫存。換頁動畫還沒開始前仍然看得到這一頁，清空草稿會閃過空白的表單
    clearBillDraft(undefined, code);
    showToast("已儲存");
    // 沒按過下一步時，步驟紀錄是空的，但也是往前走了一頁
    leave(Math.max(1, finish()));
    return null;
  };

  const handleConfirmRepay = async () => {
    if (!repay || confirming) {
      return;
    }
    setConfirming(true);
    const error = await save({
      ...repay.payload,
      unpaidMemberIds: repay.members.map((member) => member.id),
    });
    setConfirming(false);
    if (error) {
      showToast(error);
    }
  };

  const { collect, refund } = repay
    ? splitRepayMembers(repay.members, repay.payload)
    : { collect: [], refund: [] };
  const repayGroups = [
    { label: "重新收款", names: collect },
    { label: "退款", names: refund },
  ].filter((group) => group.names.length > 0);

  const handleSaveSignal = (values: SignalRoomValues) =>
    save({
      type: "signal",
      version: signalVersionRef.current,
      name: values.name.trim(),
      expectedTotal: values.expectedTotal,
      questions: values.questions.map((question) =>
        buildEditQuestionPayload(question, values.expectedTotal),
      ),
      unpaidMemberIds: [],
    });

  if (state.kind === "loading") {
    return (
      <div className="flex flex-1 flex-col">
        <div className="mb-4 flex items-center">
          <BackButton onClick={() => leave(1)} />
        </div>
        <div className="skeleton mb-6 h-8 w-44" />
        <div className="skeleton h-28 w-full rounded-[20px]" />
      </div>
    );
  }

  if (state.kind === "forbidden") {
    return <ManageForbiddenScreen />;
  }

  if (state.kind === "error") {
    return (
      <div className="flex flex-1 flex-col">
        <div className="mb-4 flex items-center">
          <BackButton onClick={() => leave(1)} />
        </div>
        <div className="flex flex-1 flex-col justify-center">
          <EmptyState
            title={state.message}
            action={
              <Link
                href={managePath(code, ownerKey)}
                prefetch={false}
                transitionTypes={["nav-back"]}
                className="btn-base"
              >
                回房主頁
              </Link>
            }
          />
        </div>
      </div>
    );
  }

  return (
    <>
      {state.type === "signal" ? (
        <SignalRoomForm
          key={state.loadId}
          form={signalForm}
          onBack={() => leave(1)}
          onSubmit={handleSaveSignal}
        />
      ) : (
        <BillRoomFlow
          key={state.loadId}
          step={step}
          store={store}
          onNavigateStep={(next, mode) => {
            if (next === "type") {
              leave(1);
              return;
            }
            navigate(next, mode);
          }}
          onSubmit={(draft) => save(buildEditBillRoomPayload(draft))}
        />
      )}
      <Modal
        // 名單變了就當成新的確認，位置重新避開剛才按的「儲存」
        key={[...collect, "/", ...refund].join("、")}
        open={repay !== null}
        confirm
        title={collect.length > 0 ? "重新收款確認" : "退款確認"}
        onClose={() => {
          if (!confirming) {
            setRepay(null);
          }
        }}
        actions={
          <>
            <button
              type="button"
              disabled={confirming}
              onClick={() => setRepay(null)}
              className="btn-base flex-1"
            >
              取消
            </button>
            <button
              type="button"
              disabled={confirming}
              onClick={() => void handleConfirmRepay()}
              className="btn-base btn-primary flex-1"
            >
              {confirming ? "儲存中" : "儲存"}
            </button>
          </>
        }
      >
        <dl className="space-y-2">
          {repayGroups.map(({ label, names }) => (
            <div key={label} className="flex items-baseline justify-between gap-3">
              <dt className="shrink-0 text-[13px] text-[var(--faint)]">{label}</dt>
              <dd className="text-right text-[var(--text)] wrap-anywhere">{names.join("、")}</dd>
            </div>
          ))}
        </dl>
      </Modal>
    </>
  );
}
