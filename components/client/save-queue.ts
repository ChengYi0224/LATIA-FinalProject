import type { ApiResult } from "@/components/client/api";

/**
 * 同一筆連改好幾次時一次只送一個，前一次結束後若後面又改過就接著存最後改的那次。
 * 不然先後送出的兩次到伺服器時可能顛倒，留下舊的，或前一次失敗時把後改的丟掉。
 */
export function createSaveQueue<T>() {
  const wanted = new Map<string, T>();

  return {
    /** 回傳最後一次的結果。前一次還在存時回傳 null，由前一次接著存。 */
    async save<R>(
      id: string,
      value: T,
      send: (value: T) => Promise<ApiResult<R>>,
    ): Promise<ApiResult<R> | null> {
      const saving = wanted.has(id);
      wanted.set(id, value);
      if (saving) {
        return null;
      }
      for (;;) {
        const current = wanted.get(id)!;
        const res = await send(current);
        if (wanted.get(id) === current) {
          wanted.delete(id);
          return res;
        }
      }
    },
  };
}
