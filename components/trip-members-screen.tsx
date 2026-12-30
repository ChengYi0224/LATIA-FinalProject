"use client";

import { useState } from "react";
import { BackButton } from "@/components/back-button";
import { Banner } from "@/components/banner";
import { BillMemberEditor } from "@/components/bill-row-editor";
import {
  addTripMember,
  type PublicTripDto,
  type UpdateTripMemberPayload,
} from "@/components/client/api";
import { EggCat } from "@/components/egg-cat";
import { EditIcon } from "@/components/icons";
import { List, ListFull, ListRow } from "@/components/list";
import {
  MemberNameError,
  MemberNameInput,
  useMemberNameInput,
} from "@/components/member-name-input";
import { PageTitle } from "@/components/page-title";
import { RowIconButton } from "@/components/row-icon-button";
import { TextButton } from "@/components/text-button";
import { useToast } from "@/components/toast";
import { getMemberTag, sortTripMembers } from "@/components/trip-view";

interface TripMembersScreenProps {
  code: string;
  trip: PublicTripDto;
  closed: boolean;
  onBack: () => void;
  onRefresh: () => Promise<void>;
  onEditMember: (memberId: string, patch: UpdateTripMemberPayload) => void;
}

/** 旅行房間的名單頁：拿到連結的人都能加人、改名、停用和重新啟用。 */
export function TripMembersScreen({
  code,
  trip,
  closed,
  onBack,
  onRefresh,
  onEditMember,
}: TripMembersScreenProps) {
  const { showToast } = useToast();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const clearEditingId = (id: string) => {
    setEditingId((prev) => (prev === id ? null : prev));
  };

  const sortedMembers = sortTripMembers(trip.members);

  const memberInput = useMemberNameInput({
    members: trip.members,
    disabled: adding || closed,
    onAdd: async (name, clear) => {
      setAdding(true);
      const res = await addTripMember(code, name);
      setAdding(false);
      if (!res.ok) {
        // 儲存時可能已經離開這一頁，用通知才看得到
        showToast(res.message);
        void onRefresh();
        return;
      }
      clear();
      showToast("已新增");
      await onRefresh();
    },
  });

  return (
    <div key="members" className="relative flex flex-1 flex-col page-enter">
      <EggCat kind="peek" />
      <div className="mb-3 flex items-center">
        <BackButton onClick={onBack} />
      </div>
      <PageTitle>名單</PageTitle>

      {closed ? (
        <Banner tone="neutral" className="stagger-item mb-5">
          房間已關閉
        </Banner>
      ) : null}

      <div className="stagger-item pb-10" style={{ ["--i" as string]: 1 }}>
        <List label="名單" trail={!closed}>
          {sortedMembers.map((member) => {
            if (!closed && editingId === member.id) {
              return (
                <ListFull key={member.id}>
                  <BillMemberEditor
                    member={member}
                    others={trip.members.filter((entry) => entry.id !== member.id)}
                    onSave={(name) => {
                      clearEditingId(member.id);
                      onEditMember(member.id, { name });
                    }}
                    onCancel={() => clearEditingId(member.id)}
                    action={
                      <TextButton
                        ariaLabel={`${member.isActive ? "停用" : "啟用"} ${member.name}`}
                        onClick={() => {
                          clearEditingId(member.id);
                          onEditMember(member.id, { isActive: !member.isActive });
                        }}
                      >
                        {member.isActive ? "停用" : "啟用"}
                      </TextButton>
                    }
                  />
                </ListFull>
              );
            }
            return (
              <ListRow
                key={member.id}
                name={member.name}
                tag={getMemberTag(member)}
                dim={!member.isActive}
                actions={
                  closed ? undefined : (
                    <RowIconButton
                      ariaLabel={`編輯 ${member.name}`}
                      onClick={() => setEditingId(member.id)}
                    >
                      <EditIcon className="h-4 w-4" />
                    </RowIconButton>
                  )
                }
              />
            );
          })}
          {closed ? null : (
            <ListFull>
              <MemberNameInput {...memberInput.inputProps} />
            </ListFull>
          )}
        </List>
        <MemberNameError message={closed ? null : memberInput.error} />
      </div>
    </div>
  );
}
