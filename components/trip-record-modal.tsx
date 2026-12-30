"use client";

import { useState, type ReactNode } from "react";
import {
  fetchRoom,
  type ApiResult,
  type PublicTripDto,
  type PublicTripMemberDto,
} from "@/components/client/api";
import { ChevronDownIcon } from "@/components/icons";
import { List, ListRow } from "@/components/list";
import { Modal } from "@/components/modal";
import { RadioDot } from "@/components/radio-dot";
import { useToast } from "@/components/toast";
import { getMemberTag, getTripMemberName, sortTripMembers } from "@/components/trip-view";

/** 展開的名單。勾選框的點擊範圍比圖示大，左右要留空間，不然會變成可以左右捲。 */
export const SCROLL_LIST =
  "-mx-2.5 max-h-[34dvh] divide-y-0! overflow-y-auto overscroll-contain px-2.5";
/** 展開的名單和上面那一列之間的線，貼齊那一列的下緣。 */
export const PANEL = "-mt-2 border-t border-[var(--line)] pt-1";

/** 「小華 ⌄」：這一列目前的內容，和展開的箭頭。 */
export function RowValue({ text, open }: { text: string; open?: boolean }) {
  return (
    <span className="flex items-center gap-3">
      <span data-col="value-0" className="text-right text-[15px] text-[var(--text)] wrap-anywhere">
        {text}
      </span>
      <span className="flex w-[22px] shrink-0 justify-end">
        {open === undefined ? null : (
          <ChevronDownIcon
            className={`h-4 w-4 text-[var(--muted)] transition-transform duration-200 ${
              open ? "rotate-180" : ""
            }`}
          />
        )}
      </span>
    </span>
  );
}

interface TripMemberRowProps {
  /** 例如「付款人」。 */
  label: string;
  members: PublicTripMemberDto[];
  selected: PublicTripMemberDto | undefined;
  open: boolean;
  /** 不傳就只顯示，不能換人。 */
  onToggle?: () => void;
  onPick: (memberId: string) => void;
}

/** 車票上選一個人的那一列，點開是名單。 */
export function TripMemberRow({
  label,
  members,
  selected,
  open,
  onToggle,
  onPick,
}: TripMemberRowProps) {
  const name = selected?.name ?? "";
  return (
    <ListRow
      name={label}
      tone="muted"
      ariaLabel={`${label} ${name}`}
      trail={<RowValue text={name} open={onToggle ? open : undefined} />}
      expand={
        onToggle && {
          open,
          onToggle,
          hideArrow: true,
          children: (
            <div className={PANEL}>
              <List trail dense role="radiogroup" label={label} className={SCROLL_LIST}>
                {sortTripMembers(members).map((member) => (
                  <ListRow
                    key={member.id}
                    name={member.name}
                    tag={getMemberTag(member)}
                    dim={!member.isActive}
                    role="radio"
                    checked={member.id === selected?.id}
                    trail={
                      <span className="flex w-[22px] justify-end">
                        <RadioDot checked={member.id === selected?.id} />
                      </span>
                    }
                    onClick={() => onPick(member.id)}
                  />
                ))}
              </List>
            </div>
          ),
        }
      }
    />
  );
}

interface TripRecordOptions {
  code: string;
  ownerKey: string | null;
  isNew: boolean;
  /** 新增時斷線，不知道存進去沒有。 */
  unsureMessage?: string;
  /** 別人剛改過，把表單換成最新的內容。這筆已經不在就回傳要顯示的文字。 */
  showLatest: (trip: PublicTripDto) => string | void;
  onBusyChange: (busy: boolean) => void;
  onClose: () => void;
  onRefresh: () => Promise<void>;
}

type RunOptions = {
  /** 成功後的通知文字。不傳就照 save／delete 預設。 */
  toast?: string;
  onSaved?: () => void;
  /** 衝突但伺服器上已經是要存的內容，就當作已儲存。 */
  isAlreadySaved?: (trip: PublicTripDto) => boolean;
};

/** 儲存和刪除旅行花費、付款紀錄或收款帳號的流程。 */
export function useTripRecord({
  code,
  ownerKey,
  isNew,
  unsureMessage,
  showLatest,
  onBusyChange,
  onClose,
  onRefresh,
}: TripRecordOptions) {
  const { showToast } = useToast();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [confirming, setConfirming] = useState(false);

  const finish = async (kind: "save" | "delete", options?: RunOptions) => {
    options?.onSaved?.();
    await onRefresh();
    onBusyChange(false);
    showToast(options?.toast ?? (kind === "save" ? "已儲存" : "已刪除"));
    onClose();
  };

  const run = async (kind: "save" | "delete", action: () => Promise<ApiResult<unknown>>, options?: RunOptions) => {
    if (busy) {
      return;
    }
    setBusy(kind);
    onBusyChange(true);
    setError(null);
    const res = await action();
    if (res.ok) {
      return finish(kind, options);
    }
    if (res.error === "conflict") {
      // 名單可能也變了，連整間房一起換成最新的
      const [latest] = await Promise.all([fetchRoom(code, null, ownerKey), onRefresh()]);
      if (latest.ok && latest.data.trip && options?.isAlreadySaved?.(latest.data.trip)) {
        return finish(kind, options);
      }
      setError(
        !latest.ok
          ? latest.message
          : (latest.data.trip && showLatest(latest.data.trip)) || "內容已變更，請重新確認",
      );
    } else if (isNew && unsureMessage && (res.error === "network_error" || res.error === "internal_error")) {
      // 可能已經存進去，只是沒收到結果，直接再存會多一筆
      setError(unsureMessage);
    } else {
      setError(res.message);
    }
    setBusy(null);
    onBusyChange(false);
    setConfirming(false);
    if (res.error !== "conflict") {
      void onRefresh();
    }
  };

  return { error, setError, busy, confirming, setConfirming, run };
}

interface TripRecordModalProps {
  record: ReturnType<typeof useTripRecord>;
  title: string;
  /** 票頭：左邊名稱，右邊金額。 */
  header: ReactNode;
  /** 最後編輯的人。 */
  editorName?: string;
  onSave: () => void;
  onClose: () => void;
  /** 已經存過的才能刪。 */
  remove?: { title: string; row: ReactNode; action: () => Promise<ApiResult<unknown>> };
  children: ReactNode;
}

/** 新增或編輯花費、付款紀錄的視窗，整張是車票，含刪除確認。 */
export function TripRecordModal({
  record,
  title,
  header,
  editorName,
  onSave,
  onClose,
  remove,
  children,
}: TripRecordModalProps) {
  const { error, setError, busy, confirming, setConfirming, run } = record;
  const disabled = busy !== null;

  if (remove && confirming) {
    const back = () => setConfirming(false);
    return (
      <Modal
        key="delete"
        open
        confirm
        title={remove.title}
        onClose={() => {
          if (!disabled) {
            back();
          }
        }}
        actions={
          <>
            <button type="button" disabled={disabled} onClick={back} className="btn-base flex-1">
              取消
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => void run("delete", remove.action)}
              className="btn-base btn-danger flex-1"
            >
              {busy === "delete" ? "刪除中" : "刪除"}
            </button>
          </>
        }
      >
        <List values={1} dense>
          {remove.row}
        </List>
        <p className="mt-2">刪除後無法復原</p>
      </Modal>
    );
  }

  return (
    <Modal
      key="edit"
      open
      title={title}
      hideTitle
      onClose={() => {
        if (!disabled) {
          onClose();
        }
      }}
      actions={
        <>
          {remove ? (
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                setError(null);
                setConfirming(true);
              }}
              className="btn-base btn-danger w-[104px]"
            >
              刪除
            </button>
          ) : (
            <button type="button" disabled={disabled} onClick={onClose} className="btn-base flex-1">
              取消
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            onClick={onSave}
            className="btn-base btn-primary flex-1"
          >
            {busy === "save" ? "儲存中" : "儲存"}
          </button>
        </>
      }
    >
      <div className="ticket-sheet">
        <header>{header}</header>
        <List trail dense>
          {children}
          {editorName ? (
            <ListRow name="最後編輯" tone="muted" trail={<RowValue text={editorName} />} />
          ) : null}
        </List>
      </div>
      {error ? (
        <p className="mt-3 text-[13px] text-[var(--bad)]" role="alert">
          {error}
        </p>
      ) : null}
    </Modal>
  );
}

/** 最後編輯的人的名字。還沒存過的沒有。 */
export function getEditorName(
  trip: PublicTripDto,
  record: { editorMemberId: string | null } | null,
): string | undefined {
  return record?.editorMemberId ? getTripMemberName(trip, record.editorMemberId) : undefined;
}
