"use client";

import { useState } from "react";

/** 清單的選取模式：勾了哪些列，null 是沒在選取。品項頁和分帳頁共用。 */
export function usePickedIds() {
  const [ids, setIds] = useState<ReadonlySet<string> | null>(null);
  return {
    ids,
    /** 開始選取，或把勾的都清掉。 */
    start: () => setIds(new Set()),
    stop: () => setIds(null),
    setAll: (all: Iterable<string>) => setIds(new Set(all)),
    toggle: (id: string) =>
      setIds((prev) => {
        const next = new Set(prev);
        if (!next.delete(id)) {
          next.add(id);
        }
        return next;
      }),
  };
}
