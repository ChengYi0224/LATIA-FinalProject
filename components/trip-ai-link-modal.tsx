"use client";

import { useEffect, useState } from "react";
import {
  fetchTripAiLinks,
  fetchTripAiLinkStatus,
  generateTripAiLink,
  revokeTripAiLink,
  type PublicTripDto,
  type PublicTripMemberDto,
} from "@/components/client/api";
import { Copyable } from "@/components/copyable";
import { List, ListRow } from "@/components/list";
import { Modal } from "@/components/modal";
import { TextButton } from "@/components/text-button";
import { useToast } from "@/components/toast";
import { SCROLL_LIST } from "@/components/trip-record-modal";
import { getMemberTag, sortTripMembers } from "@/components/trip-view";

interface TripAiLinkModalProps {
  code: string;
  trip: PublicTripDto;
  member: PublicTripMemberDto;
  closed: boolean;
  /** 開房的人才有，可以停用其他人的。 */
  ownerKey: string | null;
  onBusyChange: (busy: boolean) => void;
  onClose: () => void;
}

/** 畫面上遮掉後面的代號，點了還是複製完整的連結。 */
function maskAiLink(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/\?ai=.*$/, "?ai=…");
}

/** 自己的 AI 連結，加進 AI 工具就能記花費。開房的人可以停用其他人的。 */
export function TripAiLinkModal({
  code,
  trip,
  member,
  closed,
  ownerKey,
  onBusyChange,
  onClose,
}: TripAiLinkModalProps) {
  const { showToast } = useToast();
  /** 自己的有沒有啟用。null 是還沒讀到。 */
  const [active, setActive] = useState<boolean | null>(null);
  const [link, setLink] = useState<string | null>(null);
  /** 其他人裡面有啟用的（以房間名單為準，剛加進來還沒輪詢到的也保留）。 */
  const [otherLinks, setOtherLinks] = useState<Array<{ id: string; name: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const otherIds = new Set(otherLinks.map((entry) => entry.id));
  const knownOthers = trip.members.filter(
    (entry) => otherIds.has(entry.id) && entry.id !== member.id,
  );
  const knownIds = new Set(knownOthers.map((entry) => entry.id));
  const extraOthers = otherLinks
    .filter((entry) => !knownIds.has(entry.id) && entry.id !== member.id)
    .map((entry) => ({ id: entry.id, name: entry.name, isActive: true }));
  const others = sortTripMembers([...knownOthers, ...extraOthers]);

  useEffect(() => {
    let current = true;
    void (async () => {
      const [mine, all] = await Promise.all([
        fetchTripAiLinkStatus(code, member.id),
        ownerKey ? fetchTripAiLinks(code, ownerKey) : null,
      ]);
      if (!current) {
        return;
      }
      if (mine.ok) {
        setActive(mine.data.active);
      }
      if (all?.ok) {
        setOtherLinks(
          all.data.members
            .filter((entry) => entry.aiLinkActive && entry.id !== member.id)
            .map(({ id, name }) => ({ id, name })),
        );
      }
      const failed = [mine, all].find((res) => res && !res.ok);
      setError(failed && !failed.ok ? failed.message : null);
    })();
    return () => {
      current = false;
    };
  }, [code, member.id, ownerKey]);

  const run = async (action: () => Promise<string | null>, done: string, closeConfirm = false) => {
    if (busy) {
      return;
    }
    setBusy(true);
    onBusyChange(true);
    setError(null);
    const message = await action();
    setBusy(false);
    onBusyChange(false);
    if (closeConfirm) {
      setConfirming(false);
    }
    setError(message);
    if (message === null) {
      showToast(done);
    }
  };

  const generate = async () => {
    const res = await generateTripAiLink(code, member.id);
    if (!res.ok) {
      // 沒收到回應時伺服器可能已經換成新的，清掉舊連結並重查狀態
      if (res.error === "network_error" || res.error === "internal_error") {
        setLink(null);
        const latest = await fetchTripAiLinkStatus(code, member.id);
        if (latest.ok) {
          setActive(latest.data.active);
        }
      }
      return res.message;
    }
    setActive(true);
    setLink(res.data.aiLink);
    return null;
  };

  const revoke = async (memberId: string) => {
    const isMine = memberId === member.id;
    const res = await revokeTripAiLink(code, memberId, isMine ? null : ownerKey);
    if (!res.ok) {
      return res.message;
    }
    if (isMine) {
      setActive(false);
      setLink(null);
    } else {
      setOtherLinks((prev) => prev.filter((entry) => entry.id !== memberId));
    }
    return null;
  };

  if (confirming) {
    const back = () => setConfirming(false);
    return (
      <Modal
        key="confirm"
        open
        confirm
        title="重新產生確認"
        onClose={() => {
          if (!busy) {
            back();
          }
        }}
        actions={
          <>
            <button type="button" disabled={busy} onClick={back} className="btn-base flex-1">
              取消
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(generate, "已產生", true)}
              className="btn-base btn-danger flex-1"
            >
              {busy ? "產生中" : "重新產生"}
            </button>
          </>
        }
      >
        <p>現在的連結會失效</p>
      </Modal>
    );
  }

  return (
    <Modal
      key="main"
      open
      title="AI 連結"
      onClose={() => {
        if (!busy) {
          onClose();
        }
      }}
      actions={
        <>
          {active ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(() => revoke(member.id), "已停用")}
              className="btn-base btn-danger w-[104px]"
            >
              停用
            </button>
          ) : (
            <button type="button" disabled={busy} onClick={onClose} className="btn-base flex-1">
              取消
            </button>
          )}
          <button
            type="button"
            disabled={closed || busy || active === null}
            onClick={() => {
              if (active) {
                setError(null);
                setConfirming(true);
              } else {
                void run(generate, "已產生");
              }
            }}
            className="btn-base btn-primary flex-1"
          >
            {active ? "重新產生" : "產生"}
          </button>
        </>
      }
    >
      <div className="space-y-5">
        {link ? (
          <Copyable value={link} label={maskAiLink(link)} ariaLabel="複製 AI 連結" mono />
        ) : active === null && !error ? (
          <div className="skeleton h-6 w-full" />
        ) : active === null ? null : (
          <p>{active ? "已啟用" : "未產生"}</p>
        )}
        {others.length > 0 ? (
          <List dense trail label="其他人" head={["其他人"]} className={SCROLL_LIST}>
            {others.map((entry) => (
              <ListRow
                key={entry.id}
                name={entry.name}
                tag={getMemberTag(entry)}
                dim={!entry.isActive}
                actions={
                  <TextButton
                    ariaLabel={`停用 ${entry.name}`}
                    disabled={busy}
                    onClick={() => void run(() => revoke(entry.id), "已停用")}
                  >
                    停用
                  </TextButton>
                }
              />
            ))}
          </List>
        ) : null}
        {error ? (
          <p className="text-[13px] text-[var(--bad)]" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
