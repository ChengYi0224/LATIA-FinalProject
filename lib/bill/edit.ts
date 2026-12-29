import { buildPublicBillDto } from "@/lib/bill/http";
import type { BillDataRecord, MemberRecord } from "@/lib/db/bill";
import type { UpdateRoomInput } from "@/lib/db/edit";

type EditedBill = Pick<
  UpdateRoomInput,
  "members" | "payerIndex" | "items" | "serviceFeePct"
>;

/** 房主把認領的品項改回自己分，但照著算的認領已經不是現在存的。 */
export function hasStaleSplit(
  before: BillDataRecord,
  items: Array<EditedBill["items"][number] & { seenClaims?: number[] }>,
  members: EditedBill["members"],
): boolean {
  const claimable = new Set(
    before.items.filter((item) => item.claimable).map((item) => item.id),
  );
  return items.some(
    (item) =>
      item.id &&
      !item.claimable &&
      claimable.has(item.id) &&
      item.seenClaims?.some(
        (seen, index) =>
          members[index]?.id &&
          seen !==
            (before.shares.find(
              (share) => share.itemId === item.id && share.memberId === members[index].id,
            )?.weight ?? 0),
      ),
  );
}

/** 房主沒改過的認領，換成現在存的個數。其他的照房主送來的。 */
export function fillKeptClaims<
  Item extends EditedBill["items"][number] & { keepClaims: number[] },
>(before: BillDataRecord, items: Item[], members: EditedBill["members"]): Item[] {
  const claimable = new Set(
    before.items.filter((item) => item.claimable).map((item) => item.id),
  );
  return items.map((item) => {
    if (!item.claimable || !item.id || !claimable.has(item.id)) {
      return item;
    }
    return {
      ...item,
      weights: item.weights.map((weight, index) =>
        item.keepClaims.includes(index)
          ? (before.shares.find(
              (share) => share.itemId === item.id && share.memberId === members[index].id,
            )?.weight ?? 0)
          : weight,
      ),
    };
  });
}

/** 編輯後的帳單會長什麼樣子。 */
function applyEdit(before: BillDataRecord, edit: EditedBill): BillDataRecord {
  const memberIds = edit.members.map((member, index) => member.id ?? `new-${index}`);
  const items = edit.items.map((item, index) => ({
    ...item,
    id: item.id ?? `new-${index}`,
    roomId: "",
    sortOrder: index,
  }));
  return {
    ...before,
    serviceFeePct: edit.serviceFeePct,
    payerMemberId: edit.payerIndex === null ? null : memberIds[edit.payerIndex],
    members: edit.members.map((member, index) => ({
      id: memberIds[index],
      roomId: "",
      name: member.name,
      roundUp: Boolean(member.roundUp) && index !== edit.payerIndex,
      paidAt: null,
    })),
    items,
    shares: items.flatMap((item) =>
      memberIds.map((memberId, index) => ({
        itemId: item.id,
        memberId,
        weight: item.weights[index],
      })),
    ),
  };
}

/** 已收到款項，但改完要重新收的人：金額變了、不在名單上了，或付款人換人了。 */
export function findRepayMembers(
  before: BillDataRecord,
  edit: EditedBill,
): MemberRecord[] {
  const oldAmounts = new Map(
    buildPublicBillDto(before).members.map((member) => [member.id, member.amount]),
  );
  const after = applyEdit(before, edit);
  const newAmounts = new Map(
    buildPublicBillDto(after).members.map((member) => [member.id, member.amount]),
  );
  return before.members.filter(
    (member) =>
      member.paidAt !== null &&
      member.id !== before.payerMemberId &&
      (after.payerMemberId !== before.payerMemberId ||
        newAmounts.get(member.id) !== oldAmounts.get(member.id)),
  );
}
