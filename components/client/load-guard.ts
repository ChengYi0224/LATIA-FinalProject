export interface LoadTicket {
  seq: number;
  writes: number;
}

/**
 * 頁面會定期重新查詢。查詢送出之後使用者又改了東西，或比較晚送出的查詢先回來，
 * 這次查到的就是舊的，不能拿來蓋掉畫面。
 */
export function createLoadGuard() {
  let started = 0;
  let applied = 0;
  let writes = 0;
  let writing = 0;

  return {
    /** 送出查詢前呼叫。 */
    startLoad(): LoadTicket {
      started += 1;
      return { seq: started, writes };
    },
    /** 查詢回來後呼叫，回傳 false 就丟掉這次的結果。 */
    finishLoad(ticket: LoadTicket): boolean {
      if (ticket.seq < applied || writing > 0 || ticket.writes !== writes) {
        return false;
      }
      applied = ticket.seq;
      return true;
    },
    /** 開始儲存。 */
    startWrite(): void {
      writes += 1;
      writing += 1;
    },
    /** 儲存完成。回傳 true 代表沒有其他還在儲存的，可以重新查詢一次。 */
    finishWrite(): boolean {
      writes += 1;
      writing -= 1;
      return writing === 0;
    },
  };
}
