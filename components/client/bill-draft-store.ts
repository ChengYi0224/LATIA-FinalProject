import { createDefaultBillDraft, type BillDraft } from "@/components/client/bill-form";
import { clearBillDraft, readBillDraft, saveBillDraft } from "@/components/client/storage";

const SERVER_DRAFT: BillDraft = createDefaultBillDraft();

/** 分帳草稿，改了就存進瀏覽器。建房和編輯各用一份，editCode 是正在編輯的房間。 */
export function createBillDraftStore(editCode?: string) {
  let draft: BillDraft | null = null;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  const get = (): BillDraft => {
    draft ??= readBillDraft(undefined, editCode) ?? createDefaultBillDraft();
    return draft;
  };

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get,
    getServer: (): BillDraft => SERVER_DRAFT,
    set(nextOrUpdater: BillDraft | ((prev: BillDraft) => BillDraft)): void {
      const prev = get();
      const next =
        typeof nextOrUpdater === "function" ? nextOrUpdater(prev) : nextOrUpdater;
      if (next === prev) {
        return;
      }
      draft = next;
      saveBillDraft(next, undefined, editCode);
      notify();
    },
    reset(): void {
      draft = createDefaultBillDraft();
      clearBillDraft(undefined, editCode);
      notify();
    },
  };
}

export type BillDraftStore = ReturnType<typeof createBillDraftStore>;
