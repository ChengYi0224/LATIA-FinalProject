"use client";

import { useMemo, useState } from "react";
import {
  closeAdminRoom,
  deleteAdminRoom,
  type AdminRoomDto,
} from "@/components/client/admin-api";
import {
  filterRooms,
  formatRoomDate,
  type RoomStatusFilter,
} from "@/components/client/admin-form";
import type { ApiResult } from "@/components/client/api";
import { Copyable } from "@/components/copyable";
import { EmptyState } from "@/components/empty-state";
import { Modal } from "@/components/modal";
import { useToast } from "@/components/toast";

interface AdminRoomsPanelProps {
  rooms: AdminRoomDto[];
  onRoomsChange: (next: AdminRoomDto[]) => void;
  onAuthFailure: (result: ApiResult<unknown>) => boolean;
}

const ROOM_TYPE_LABELS: Record<AdminRoomDto["type"], string> = {
  bill: "分帳",
  signal: "匿名投票",
  trip: "旅行",
};

const FILTER_OPTIONS: Array<{ value: RoomStatusFilter; label: string }> = [
  { value: "all", label: "全部" },
  { value: "open", label: "進行中" },
  { value: "closed", label: "已關閉" },
];

function RoomStatusBadge({ status }: { status: AdminRoomDto["status"] }) {
  const isOpen = status === "open";
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-medium ${
        isOpen
          ? "bg-[var(--ok-bg)] text-[var(--ok)]"
          : "bg-[var(--control)] text-[var(--muted)]"
      }`}
    >
      <span
        aria-hidden="true"
        className="h-1.5 w-1.5 rounded-full"
        style={{ backgroundColor: isOpen ? "var(--ok)" : "var(--faint)" }}
      />
      {isOpen ? "進行中" : "已關閉"}
    </span>
  );
}

export function AdminRoomsPanel({
  rooms,
  onRoomsChange,
  onAuthFailure,
}: AdminRoomsPanelProps) {
  const { showToast } = useToast();
  const [statusFilter, setStatusFilter] = useState<RoomStatusFilter>("all");
  const [closeTarget, setCloseTarget] = useState<AdminRoomDto | null>(null);
  const [closing, setClosing] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AdminRoomDto | null>(null);
  const [deleting, setDeleting] = useState(false);

  const counts = useMemo(() => {
    const openCount = rooms.filter((room) => room.status === "open").length;
    return {
      all: rooms.length,
      open: openCount,
      closed: rooms.length - openCount,
    };
  }, [rooms]);

  const visibleRooms = useMemo(
    () => filterRooms(rooms, statusFilter),
    [rooms, statusFilter],
  );

  const handleConfirmClose = async () => {
    if (!closeTarget) {
      return;
    }
    setClosing(true);
    const result = await closeAdminRoom(closeTarget.id);
    setClosing(false);

    if (!result.ok) {
      if (onAuthFailure(result)) {
        return;
      }
      showToast(result.message);
      return;
    }

    const closedId = closeTarget.id;
    const nowIso = new Date().toISOString();
    onRoomsChange(
      rooms.map((room) =>
        room.id === closedId
          ? { ...room, status: "closed", closedAt: room.closedAt ?? nowIso }
          : room,
      ),
    );
    setCloseTarget(null);
    showToast("已關閉");
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) {
      return;
    }
    setDeleting(true);
    const result = await deleteAdminRoom(deleteTarget.id);
    setDeleting(false);

    if (!result.ok) {
      if (onAuthFailure(result)) {
        return;
      }
      showToast(result.message);
      return;
    }

    const deletedId = deleteTarget.id;
    onRoomsChange(rooms.filter((room) => room.id !== deletedId));
    setDeleteTarget(null);
    showToast("已刪除");
  };

  return (
    <div className="flex flex-col gap-4">
      <div
        className="stagger-item flex flex-wrap items-center justify-between gap-3"
        style={{ "--i": 1 } as React.CSSProperties}
      >
        <div
          role="tablist"
          aria-label="房間狀態篩選"
          className="flex flex-wrap gap-2"
        >
          {FILTER_OPTIONS.map((option) => {
            const active = statusFilter === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStatusFilter(option.value)}
                className={`rounded-full px-3.5 py-1.5 text-[13px] font-medium transition-all duration-150 active:scale-[0.96] ${
                  active
                    ? "tab-pill-active"
                    : "action-link-muted bg-[var(--surface)] hover:bg-[var(--control)]"
                }`}
              >
                {option.label} {counts[option.value]}
              </button>
            );
          })}
        </div>
      </div>

      {visibleRooms.length === 0 ? (
        <EmptyState title="沒有房間" className="stagger-item" />
      ) : (
        <>
          {/* 桌面版表格 */}
          <div
            className="glow-frame glow-frame--subtle stagger-item hidden overflow-hidden rounded-[var(--r-card)] bg-[var(--surface)] md:block"
            style={{ "--i": 2 } as React.CSSProperties}
          >
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-[var(--line)] text-[12px] font-medium text-[var(--faint)]">
                  <th className="px-4 py-3 font-medium">代碼</th>
                  <th className="px-4 py-3 font-medium">名稱</th>
                  <th className="px-4 py-3 font-medium">類型</th>
                  <th className="px-4 py-3 font-medium">狀態</th>
                  <th className="px-4 py-3 font-medium">已揭曉</th>
                  <th className="px-4 py-3 font-medium">建立</th>
                  <th className="px-4 py-3 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)] text-[14px]">
                {visibleRooms.map((room) => (
                  <tr
                    key={room.id}
                    className="transition-colors hover:bg-[var(--control)]/35"
                  >
                    <td className="px-4 py-3">
                      <Copyable
                        value={room.code}
                        label={room.code}
                        ariaLabel={`複製代碼 ${room.code}`}
                        toastMessage="已複製代碼"
                        mono
                        className="h-8! w-auto! gap-1.5! border-0! bg-transparent! px-1.5! hover:bg-[var(--control)]!"
                      />
                    </td>
                    <td className="max-w-[200px] px-4 py-3 font-medium text-[var(--text)]">
                      <span className="block truncate">{room.name}</span>
                    </td>
                    <td className="px-4 py-3 text-[var(--muted)]">
                      {ROOM_TYPE_LABELS[room.type]}
                    </td>
                    <td className="px-4 py-3">
                      <RoomStatusBadge status={room.status} />
                    </td>
                    <td className="px-4 py-3 text-[var(--muted)]">
                      {room.questionCount > 0
                        ? `${room.revealedCount} / ${room.questionCount} 題`
                        : "—"}
                    </td>
                    <td className="px-4 py-3 text-[13px] text-[var(--faint)]">
                      {formatRoomDate(room.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center justify-end gap-2">
                        {room.status === "open" ? (
                          <button
                            type="button"
                            onClick={() => setCloseTarget(room)}
                            className="btn-base btn-sm h-[30px]! px-3! text-[13px]!"
                          >
                            關閉
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(room)}
                          className="btn-base btn-danger btn-sm h-[30px]! px-3! text-[13px]!"
                        >
                          刪除
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* 手機版緊湊清單 */}
          <ul
            className="stagger-item flex flex-col gap-3 md:hidden"
            style={{ "--i": 2 } as React.CSSProperties}
          >
            {visibleRooms.map((room) => (
              <li
                key={room.id}
                className="rounded-[var(--r-card)] border border-[var(--line)] bg-[var(--surface)] p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[15px] font-semibold text-[var(--text)]">
                      {room.name}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-[var(--muted)]">
                      <Copyable
                        value={room.code}
                        label={room.code}
                        ariaLabel={`複製代碼 ${room.code}`}
                        toastMessage="已複製代碼"
                        mono
                        className="h-7! w-auto! gap-1! border-0! bg-transparent! px-1! hover:bg-[var(--control)]!"
                      />
                      <span>{ROOM_TYPE_LABELS[room.type]}</span>
                      <span>
                        {room.questionCount > 0
                          ? `揭曉 ${room.revealedCount}/${room.questionCount}`
                          : "無題目"}
                      </span>
                    </div>
                  </div>
                  <RoomStatusBadge status={room.status} />
                </div>

                <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--line)] pt-3">
                  <span className="text-[12px] text-[var(--faint)]">
                    {formatRoomDate(room.createdAt)}
                  </span>
                  <div className="flex items-center gap-2">
                    {room.status === "open" ? (
                      <button
                        type="button"
                        onClick={() => setCloseTarget(room)}
                        className="btn-base btn-sm h-[30px]! px-3! text-[13px]!"
                      >
                        關閉
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(room)}
                      className="btn-base btn-danger btn-sm h-[30px]! px-3! text-[13px]!"
                    >
                      刪除
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {/* 關閉房間確認 Modal */}
      <Modal
        open={Boolean(closeTarget)}
        confirm
        title="關閉房間確認"
        onClose={() => {
          if (!closing) {
            setCloseTarget(null);
          }
        }}
        actions={
          <>
            <button
              type="button"
              disabled={closing}
              onClick={() => setCloseTarget(null)}
              className="btn-base flex-1"
            >
              取消
            </button>
            <button
              type="button"
              disabled={closing}
              onClick={() => void handleConfirmClose()}
              className="btn-base btn-primary flex-1"
            >
              {closing ? "關閉中" : "關閉"}
            </button>
          </>
        }
      >
        <p className="wrap-anywhere text-[var(--text)]">
          {closeTarget?.name}
          <span className="ml-2 font-mono text-[13px] text-[var(--muted)]">
            {closeTarget?.code}
          </span>
        </p>
      </Modal>

      {/* 刪除房間確認 Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        confirm
        title="刪除房間確認"
        onClose={() => {
          if (!deleting) {
            setDeleteTarget(null);
          }
        }}
        actions={
          <>
            <button
              type="button"
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
              className="btn-base flex-1"
            >
              取消
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={() => void handleConfirmDelete()}
              className="btn-base btn-danger flex-1"
            >
              {deleting ? "刪除中" : "刪除"}
            </button>
          </>
        }
      >
        <p className="wrap-anywhere text-[var(--text)]">
          {deleteTarget?.name}
          <span className="ml-2 font-mono text-[13px] text-[var(--muted)]">
            {deleteTarget?.code}
          </span>
        </p>
      </Modal>
    </div>
  );
}
