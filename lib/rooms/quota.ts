import { createHmac } from "node:crypto";
import { isIPv4, isIPv6 } from "node:net";
import type { CreateRoomInput } from "@/lib/db/bill";

/** Vercel 自己填的來源 IP，使用者改不了。 */
const CLIENT_IP_HEADER = "x-vercel-forwarded-for";
const HOUR_MS = 60 * 60 * 1000;
/** 再小的房間也算這麼多筆，否則一題的投票一小時能建 2500 間，把後台清單洗掉。 */
const MIN_ROOM_ROWS = 30;

/** 同一戶會拿到一整段 IPv6，只看前 64 位元，換後半段也算同一個網路。 */
function toNetwork(ip: string): string | null {
  const v4 = ip.replace(/^::ffff:/i, "");
  if (isIPv4(v4)) {
    return v4;
  }
  if (!isIPv6(ip)) {
    return null;
  }
  const [head, tail] = ip
    .split("::")
    .map((part) => part.split(":").filter(Boolean));
  const zeros = tail ? Array<string>(8 - head.length - tail.length).fill("0") : [];
  return [...head, ...zeros, ...(tail ?? [])]
    .slice(0, 4)
    .map((group) => parseInt(group, 16).toString(16))
    .join(":");
}

/** 把來源網路換成每小時不同的雜湊，IP 本身不存。不在 Vercel 上執行時回傳 null。 */
export function hashClientNetwork(request: Request, now = Date.now()): string | null {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const network = toNetwork(request.headers.get(CLIENT_IP_HEADER)?.trim() ?? "");
  if (!secret || !network) {
    return null;
  }
  return createHmac("sha256", secret)
    .update(`room-quota:${Math.floor(now / HOUR_MS)}:${network}`)
    .digest("hex");
}

type RoomRows = Record<"members" | "items" | "questions", readonly unknown[]>;

function countRows({ members, items, questions }: RoomRows): number {
  return 1 + members.length + items.length * (1 + members.length) + questions.length;
}

/** 建這個房間要扣多少額度：會寫入的資料筆數，最少 30。 */
export function countRoomRows(
  input: Pick<CreateRoomInput, "members" | "items" | "questions">,
): number {
  return Math.max(MIN_ROOM_ROWS, countRows(input));
}

/** 編輯要扣多少額度：比原本多寫的筆數。沒算的話，先建小房間再改大就能繞過上限。 */
export function countAddedRows(before: RoomRows, after: RoomRows): number {
  return Math.max(0, countRows(after) - countRows(before));
}
