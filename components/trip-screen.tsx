"use client";

import { useEffect, useState } from "react";
import { BackButton } from "@/components/back-button";
import { Banner } from "@/components/banner";
import { BottomBar } from "@/components/bottom-bar";
import type {
  PublicRoomDto,
  PublicTripDto,
  PublicTripItemDto,
  PublicTripMemberDto,
} from "@/components/client/api";
import { CopyLinkItem } from "@/components/copy-link-item";
import { EggCat } from "@/components/egg-cat";
import { ChevronDownIcon, MoreIcon } from "@/components/icons";
import { PageTitle } from "@/components/page-title";
import { Popover } from "@/components/popover";
import { TripItemModal } from "@/components/trip-item-modal";
import { TripItemsTable, TripMembersTable, TripTransfers } from "@/components/trip-view";

interface TripScreenProps {
  room: PublicRoomDto;
  trip: PublicTripDto;
  member: PublicTripMemberDto;
  /** 正在看全部人的結算。 */
  settling: boolean;
  onOpenSettle: () => void;
  onBack: () => void;
  /** 花費有變動之後，重新讀取房間。 */
  onRefresh: () => Promise<void>;
}

/** 旅行房間。開房的人和朋友用同一頁，大家都能記花費。 */
export function TripScreen({
  room,
  trip,
  member,
  settling,
  onOpenSettle,
  onBack,
  onRefresh,
}: TripScreenProps) {
  /**
   * 正在新增或編輯的花費，item 為 null 是新增。
   * 存打開當下的內容，花費在別處被刪掉時視窗才不會自己關掉。
   */
  const [editing, setEditing] = useState<{ item: PublicTripItemDto | null } | null>(null);
  const closed = room.status === "closed";

  // 打開視窗時多留一筆瀏覽器紀錄，手機返回鍵才會關視窗，而不是離開房間
  const openItem = (item: PublicTripItemDto | null) => {
    window.history.pushState({ ...window.history.state, tripItem: true }, "");
    setEditing({ item });
  };
  const closeItem = () => {
    if (window.history.state?.tripItem) {
      window.history.back();
    }
    setEditing(null);
  };

  useEffect(() => {
    const handlePopState = () => setEditing(null);
    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  }, []);

  if (settling) {
    return (
      <div key="settle" className="relative flex flex-1 flex-col page-enter">
        <EggCat kind="peek" />
        <div className="mb-3 flex items-center">
          <BackButton onClick={onBack} />
        </div>
        <PageTitle>結算</PageTitle>
        <div className="stagger-item space-y-7" style={{ ["--i" as string]: 1 }}>
          <TripTransfers trip={trip} memberId={member.id} />
          <TripMembersTable trip={trip} />
        </div>
      </div>
    );
  }

  return (
    <div key="items" className="relative flex flex-1 flex-col page-enter">
      <EggCat kind="peek" />
      <div className="mb-3 flex items-center justify-between gap-3">
        <BackButton onClick={onBack} />
        <div className="flex min-w-0 items-center gap-1">
          <span className="min-w-0 truncate text-[14px] text-[var(--muted)]">{member.name}</span>
          <Popover trigger={<MoreIcon />} triggerAriaLabel="更多">
            {(closeMenu) => <CopyLinkItem code={room.code} closeMenu={closeMenu} />}
          </Popover>
        </div>
      </div>

      <PageTitle>{room.name}</PageTitle>

      {closed ? (
        <Banner tone="neutral" className="stagger-item mb-5">
          房間已關閉
        </Banner>
      ) : null}

      <div className="stagger-item space-y-7 pb-10" style={{ ["--i" as string]: 1 }}>
        {trip.items.length > 0 ? (
          <section>
            <button
              type="button"
              onClick={onOpenSettle}
              className="-mx-2 -mt-2 inline-flex items-center gap-0.5 rounded-[8px] px-2 py-2 transition-colors hover:bg-[var(--surface)]"
            >
              <span className="text-[13px] text-[var(--muted)]">結算</span>
              <ChevronDownIcon className="h-3.5 w-3.5 -rotate-90 text-[var(--muted)]" />
            </button>
            <TripTransfers trip={trip} memberId={member.id} onlyMine />
          </section>
        ) : null}
        <TripItemsTable
          trip={trip}
          member={member}
          onSelectItem={closed ? undefined : openItem}
        />
      </div>

      {closed ? null : (
        <>
          <div className="flex-1" />
          <BottomBar>
            <button
              type="button"
              onClick={() => openItem(null)}
              className="btn-base btn-primary w-full"
            >
              新增花費
            </button>
          </BottomBar>
        </>
      )}

      {editing ? (
        <TripItemModal
          code={room.code}
          trip={trip}
          editorId={member.id}
          item={editing.item}
          onClose={closeItem}
          onRefresh={onRefresh}
        />
      ) : null}
    </div>
  );
}
