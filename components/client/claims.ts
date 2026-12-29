import type {
  PublicBillDto,
  PublicBillItemDto,
  PublicBillMemberDto,
} from "@/components/client/api";
import { SHARE_WEIGHT_MAX } from "@/lib/validation/room";

function sumClaimed(item: PublicBillItemDto): number {
  return Object.values(item.weights).reduce((sum, weight) => sum + weight, 0);
}

/** 讓大家認領的品項還有幾個沒有人認領。這些先算付款人的。 */
export function countUnclaimed(item: PublicBillItemDto): number {
  return item.claimable ? Math.max(item.quantity - sumClaimed(item), 0) : 0;
}

/** 已收到款項的人金額不能再變。付款人的金額本來就跟著別人變，不算在內。 */
function isSettled(member: PublicBillMemberDto): boolean {
  return member.paidAt !== null && !member.isPayer;
}

/** 這個人現在能不能認領品項。伺服器會再檢查一次。 */
export function canClaimItems(
  bill: PublicBillDto,
  member: PublicBillMemberDto,
  roomOpen: boolean,
): boolean {
  return roomOpen && !isSettled(member) && bill.items.some((item) => item.claimable);
}

/** 認領這個品項、而且已經收到款項的人。 */
export function findSettledClaimers(
  bill: PublicBillDto,
  item: PublicBillItemDto,
): PublicBillMemberDto[] {
  return bill.members.filter(
    (entry) => isSettled(entry) && (item.weights[entry.id] ?? 0) > 0,
  );
}

/**
 * 這個人可以認領幾個。有人已經付款時，只能動還沒有人認領的，付過的金額才不會變。
 * 認領的總數已經超過數量時，任何改動都會影響別人，所以固定在現在的個數。
 */
export function getClaimRange(
  bill: PublicBillDto,
  item: PublicBillItemDto,
  memberId: string,
): { min: number; max: number } {
  if (findSettledClaimers(bill, item).length === 0) {
    return { min: 0, max: SHARE_WEIGHT_MAX };
  }
  const mine = item.weights[memberId] ?? 0;
  const claimed = sumClaimed(item);
  return claimed > item.quantity
    ? { min: mine, max: mine }
    : { min: 0, max: item.quantity - claimed + mine };
}

/** 這個人認領 count 個時要付多少，不含服務費。 */
export function getClaimAmount(
  item: PublicBillItemDto,
  memberId: string,
  count: number,
): number {
  const total = sumClaimed(item) - (item.weights[memberId] ?? 0) + count;
  return (item.price * count) / Math.max(item.quantity, total);
}
