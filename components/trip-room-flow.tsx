"use client";

import { useState, type FormEvent } from "react";
import { BackButton } from "@/components/back-button";
import { Banner } from "@/components/banner";
import { BottomBar } from "@/components/bottom-bar";
import { createTripRoom, type PublicRoomDto } from "@/components/client/api";
import type { BillMemberDraft } from "@/components/client/bill-form";
import { EggCat } from "@/components/egg-cat";
import { CloseIcon } from "@/components/icons";
import { List, ListFull, ListRow } from "@/components/list";
import {
  MemberNameError,
  MemberNameInput,
  useMemberNameInput,
} from "@/components/member-name-input";
import { PageTitle } from "@/components/page-title";
import { RoomNameField } from "@/components/room-name-field";
import { RowIconButton } from "@/components/row-icon-button";
import {
  MIN_BILL_MEMBERS,
} from "@/lib/validation/room";

interface TripRoomFlowProps {
  onBack: () => void;
  onCreated: (room: PublicRoomDto, ownerKey: string) => void;
}

/** 建立旅行房間：只填名稱和名單，花費之後在房間頁加。 */
export function TripRoomFlow({ onBack, onCreated }: TripRoomFlowProps) {
  const [name, setName] = useState("");
  const [members, setMembers] = useState<BillMemberDraft[]>([]);
  const [nameError, setNameError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const commitMember = (memberName: string): BillMemberDraft[] => {
    // 名字不重複，直接當代號
    const next = [...members, { id: memberName, name: memberName }];
    setMembers(next);
    return next;
  };

  const memberInput = useMemberNameInput({
    members,
    onAdd: (memberName, clear) => {
      commitMember(memberName);
      clear();
    },
  });

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) {
      return;
    }
    const trimmed = name.trim();
    setNameError(trimmed ? null : "填房間名稱");
    // 打了名字但沒按新增，也算進名單
    let finalMembers = members;
    if (memberInput.value.trim()) {
      const validName = memberInput.validate();
      if (!validName) {
        return;
      }
      finalMembers = commitMember(validName);
      memberInput.clear();
    }
    if (finalMembers.length < MIN_BILL_MEMBERS) {
      memberInput.setError(`至少 ${MIN_BILL_MEMBERS} 人`);
      return;
    }
    if (!trimmed) {
      return;
    }

    setSubmitError(null);
    setSubmitting(true);
    const res = await createTripRoom({
      type: "trip",
      name: trimmed,
      members: finalMembers.map((member) => ({ name: member.name })),
    });
    // 成功時不解除，不然換頁前再按一次會多建一間
    if (!res.ok) {
      setSubmitting(false);
      setSubmitError(res.message);
      return;
    }
    onCreated(res.data.room, res.data.ownerKey);
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="page-enter relative flex flex-1 flex-col">
      <EggCat />
      <div className="mb-2 flex items-center">
        <BackButton onClick={onBack} />
      </div>
      <PageTitle>旅行</PageTitle>

      <div className="stagger-item space-y-6 pb-20" style={{ ["--i" as string]: 1 }}>
        <RoomNameField
          value={name}
          placeholder="花蓮三天兩夜"
          error={nameError}
          onChange={(next) => {
            setName(next);
            setNameError(null);
          }}
        />

        <div>
          <h2 className="mb-1.5 text-[13px] text-[var(--faint)]">名單</h2>
          <List trail>
            {members.map((member) => (
              <ListRow
                key={member.id}
                name={member.name}
                actions={
                  <RowIconButton
                    onClick={() =>
                      setMembers((prev) => prev.filter((entry) => entry.id !== member.id))
                    }
                    ariaLabel={`移除 ${member.name}`}
                  >
                    <CloseIcon className="h-4 w-4" />
                  </RowIconButton>
                }
              />
            ))}
            <ListFull>
              <MemberNameInput {...memberInput.inputProps} />
            </ListFull>
          </List>
          <MemberNameError message={memberInput.error} />
        </div>
      </div>

      <div className="flex-1" />

      <BottomBar>
        {submitError ? (
          <Banner tone="error" className="mb-3">
            {submitError}
          </Banner>
        ) : null}
        <button type="submit" disabled={submitting} className="btn-base btn-primary w-full">
          {submitting ? "儲存中" : "儲存"}
        </button>
      </BottomBar>
    </form>
  );
}
