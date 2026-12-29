import {
  markSplitByHost,
  type BillDraft,
  type BillItemDraft,
  type BillMemberDraft,
} from "@/components/client/bill-form";
import { SHARE_WEIGHT_MAX } from "@/lib/validation/room";

type Ids = ReadonlySet<string>;

/** 這個品項現在每個人幾份。讓大家認領的品項是先幫人填的個數。 */
export function getItemCounts(item: BillItemDraft): Record<string, number> {
  return item.claimable ? item.claims : item.weights;
}

function setCounts(item: BillItemDraft, counts: Record<string, number>): BillItemDraft {
  return item.claimable ? { ...item, claims: counts } : { ...markSplitByHost(item), weights: counts };
}

function mapItems(
  draft: BillDraft,
  update: (item: BillItemDraft) => BillItemDraft,
  ids?: Ids,
): BillDraft {
  return {
    ...draft,
    items: draft.items.map((item) => (ids && !ids.has(item.id) ? item : update(item))),
  };
}

/** 份數只能是 0 到上限的整數，直接打字可能打出負數或太大的數字。 */
export function clampCount(count: number): number {
  return Math.max(0, Math.min(SHARE_WEIGHT_MAX, Math.round(count)));
}

/** 改一個人在一個品項的份數。 */
export function setItemCount(
  draft: BillDraft,
  itemId: string,
  memberId: string,
  count: number,
): BillDraft {
  const next = clampCount(count);
  return mapItems(
    draft,
    (item) => setCounts(item, { ...getItemCounts(item), [memberId]: next }),
    new Set([itemId]),
  );
}

/** 一次勾選或清掉好幾格。已經有份數的，勾選時不變。沒給品項或人就是全部。 */
export function assignShares(
  draft: BillDraft,
  on: boolean,
  { itemIds, memberIds }: { itemIds?: Ids; memberIds?: Ids } = {},
): BillDraft {
  return mapItems(
    draft,
    (item) => {
      const counts = { ...getItemCounts(item) };
      for (const { id } of draft.members) {
        if (!memberIds || memberIds.has(id)) {
          counts[id] = on ? Math.max(1, counts[id] ?? 0) : 0;
        }
      }
      return setCounts(item, counts);
    },
    itemIds,
  );
}

/** 每個人在這幾個品項是全部都有、都沒有，還是有的有有的沒有。 */
export function getMemberPicks(
  items: ReadonlyArray<BillItemDraft>,
  members: ReadonlyArray<BillMemberDraft>,
): Record<string, boolean | "mixed"> {
  return Object.fromEntries(
    members.map(({ id }) => {
      const picked = items.filter((item) => (getItemCounts(item)[id] ?? 0) > 0).length;
      return [id, picked === 0 ? false : picked === items.length ? true : "mixed"];
    }),
  );
}

/** 每個人在這幾個品項的份數，各個品項不一樣的是 mixed。 */
export function getMemberCounts(
  items: ReadonlyArray<BillItemDraft>,
  members: ReadonlyArray<BillMemberDraft>,
): Record<string, number | "mixed"> {
  return Object.fromEntries(
    members.map(({ id }) => {
      const counts = new Set(items.map((item) => getItemCounts(item)[id] ?? 0));
      return [id, counts.size > 1 ? "mixed" : ([...counts][0] ?? 0)];
    }),
  );
}

/** 這個品項現在是平分。讓大家認領的，先填的個數都不超過 1 就算平分。 */
export function isEqualSplit(item: BillItemDraft): boolean {
  return item.claimable
    ? Object.values(item.claims).every((count) => count <= 1)
    : item.splitMode === "equal";
}

/**
 * 把好幾個品項分給選好的人。mixed 的人維持各個品項原本有沒有分到。
 * 沒指定 toEqual 時，每個品項的比例和分法不變，什麼都沒改到的品項也維持原樣。
 */
export function splitItemsBetween(
  draft: BillDraft,
  itemIds: Ids,
  picks: Record<string, boolean | "mixed">,
  toEqual = false,
): BillDraft {
  return mapItems(
    draft,
    (item) => {
      const before = getItemCounts(item);
      const isPicked = (id: string) =>
        picks[id] === "mixed" ? (before[id] ?? 0) > 0 : Boolean(picks[id]);
      const changed = draft.members.some(({ id }) => isPicked(id) !== (before[id] ?? 0) > 0);
      if (!changed && !toEqual) {
        return item;
      }
      const equal = toEqual || isEqualSplit(item);
      return {
        ...markSplitByHost(item),
        claimable: false,
        splitMode: equal ? "equal" : "ratio",
        weights: Object.fromEntries(
          draft.members.map(({ id }) => [
            id,
            isPicked(id) ? (equal ? 1 : Math.max(1, before[id] ?? 0)) : 0,
          ]),
        ),
      };
    },
    itemIds,
  );
}

/**
 * 一次改好幾個品項的比例。mixed 的人維持各個品項原本的份數。
 * 沒指定 toRatio 時，什麼都沒改到的品項維持原樣。
 */
export function setItemsWeights(
  draft: BillDraft,
  itemIds: Ids,
  counts: Record<string, number | "mixed">,
  toRatio = false,
): BillDraft {
  return mapItems(
    draft,
    (item) => {
      const before = getItemCounts(item);
      const weights = Object.fromEntries(
        draft.members.map(({ id }) => {
          const count = counts[id] ?? 0;
          return [id, count === "mixed" ? (before[id] ?? 0) : clampCount(count)];
        }),
      );
      const changed = draft.members.some(({ id }) => weights[id] !== (before[id] ?? 0));
      return changed || toRatio
        ? { ...markSplitByHost(item), claimable: false, splitMode: "ratio", weights }
        : item;
    },
    itemIds,
  );
}

/** 還是一開始的樣子：全部平分、沒有先幫人填。 */
export function isDefaultSplit(draft: BillDraft): boolean {
  return draft.items.every((item) =>
    item.claimable
      ? Object.values(item.claims).every((count) => count === 0)
      : item.splitMode === "equal" && draft.members.every(({ id }) => item.weights[id] > 0),
  );
}

/** 有沒有任何一個品項分給任何一個人。 */
export function hasAnyShare(items: ReadonlyArray<BillItemDraft>): boolean {
  return items.some((item) => Object.values(getItemCounts(item)).some((count) => count > 0));
}

/** 品項旁邊的字。分給全部的人是預設，不寫。 */
export function getSplitLabel(
  item: BillItemDraft,
  members: ReadonlyArray<BillMemberDraft>,
): string {
  if (item.claimable) {
    return item.quantity > 1 ? `認領 ${item.quantity} 個` : "認領";
  }
  const count = members.filter(({ id }) => (item.weights[id] ?? 0) > 0).length;
  return count === 0 ? "沒人" : count === members.length ? "" : `${count} 人`;
}
