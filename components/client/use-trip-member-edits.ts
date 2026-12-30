"use client";

import { useCallback, useRef, useState } from "react";
import {
  updateTripMember,
  type PublicTripDto,
  type UpdateTripMemberPayload,
} from "@/components/client/api";
import { createSaveQueue } from "@/components/client/save-queue";
import { useToast } from "@/components/toast";

type MemberEdits = Readonly<Record<string, UpdateTripMemberPayload>>;

/** 還在存的改名和停用先蓋在查到的名單上，畫面才不會跳回舊的。 */
export function applyMemberEdits(trip: PublicTripDto, edits: MemberEdits): PublicTripDto {
  return {
    ...trip,
    members: trip.members.map((member) => ({ ...member, ...edits[member.id] })),
  };
}

/** 改名、停用和重新啟用。放在房間頁，離開名單頁也會存完並顯示結果。 */
export function useTripMemberEdits(code: string, onRefresh: () => Promise<void>) {
  const { showToast } = useToast();
  const [edits, setEdits] = useState<MemberEdits>({});
  const editsRef = useRef<MemberEdits>({});
  const queueRef = useRef(createSaveQueue<UpdateTripMemberPayload>());
  const seqRef = useRef(new Map<string, number>());

  const showEdits = useCallback((next: MemberEdits) => {
    editsRef.current = next;
    setEdits(next);
  }, []);

  // 名字和停用分開排隊與送出，一邊失敗不會擋住另一邊
  const saveField = useCallback(
    async <K extends keyof UpdateTripMemberPayload>(
      memberId: string,
      field: K,
      value: NonNullable<UpdateTripMemberPayload[K]>,
    ) => {
      const key = `${memberId}:${field}`;
      const setField = (next: UpdateTripMemberPayload[K]) => {
        const current = { ...editsRef.current[memberId] };
        if (next === undefined) {
          delete current[field];
        } else {
          current[field] = next;
        }
        const rest = { ...editsRef.current };
        if (Object.keys(current).length === 0) {
          delete rest[memberId];
        } else {
          rest[memberId] = current;
        }
        showEdits(rest);
      };

      seqRef.current.set(key, (seqRef.current.get(key) ?? 0) + 1);
      setField(value);
      const res = await queueRef.current.save(key, { [field]: value }, (patch) =>
        updateTripMember(code, memberId, patch),
      );
      if (!res) {
        return;
      }
      if (!res.ok) {
        // 沒有網路時重新查詢也會失敗，所以只換回這個欄位原本的樣子
        setField(undefined);
        showToast(res.message);
        await onRefresh();
        return;
      }
      const savedSeq = seqRef.current.get(key);
      if (field === "name") {
        showToast("已儲存");
      }
      await onRefresh();
      // 重新查詢的時候又改了這個欄位，就留著那一次的
      if (seqRef.current.get(key) === savedSeq) {
        setField(undefined);
      }
    },
    [code, onRefresh, showEdits, showToast],
  );

  const editMember = useCallback(
    async (memberId: string, patch: UpdateTripMemberPayload) => {
      const tasks: Promise<void>[] = [];
      if (patch.name !== undefined) {
        tasks.push(saveField(memberId, "name", patch.name));
      }
      if (patch.isActive !== undefined) {
        tasks.push(saveField(memberId, "isActive", patch.isActive));
      }
      await Promise.all(tasks);
    },
    [saveField],
  );

  return { edits, editMember };
}
