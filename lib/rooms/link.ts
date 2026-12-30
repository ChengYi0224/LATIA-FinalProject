import { isValidRoomCode, normalizeRoomCode } from "@/lib/rooms/code";

const SITE_HOSTS = ["split.cyic.top", "latia-final-project.vercel.app"];

export interface RoomLink {
  code: string;
  /** 房主連結才有。 */
  ownerKey: string | null;
}

/** 解析房間連結或房主連結；不是本站的網址時回傳 null。 */
export function parseRoomLink(text: string, currentHost: string): RoomLink | null {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return null;
  }
  if (url.host !== currentHost && !SITE_HOSTS.includes(url.host)) {
    return null;
  }

  const match = /^\/(r|manage)\/([^/]+)\/?$/.exec(url.pathname);
  if (!match) {
    return null;
  }
  const code = normalizeRoomCode(match[2]);
  if (!isValidRoomCode(code)) {
    return null;
  }
  if (match[1] === "r") {
    return { code, ownerKey: null };
  }
  const ownerKey = url.searchParams.get("k")?.trim();
  return ownerKey ? { code, ownerKey } : null;
}

/** 組合旅行成員的 MCP 專用連結，填入 AI 工具一次即可使用。 */
export function buildTripAiLink(origin: string, aiToken: string): string {
  return `${origin}/api/mcp?ai=${encodeURIComponent(aiToken)}`;
}

/** 房主編輯房間的站內路徑。 */
export function editPath(code: string, ownerKey: string, step?: string): string {
  const query = `k=${encodeURIComponent(ownerKey)}${step ? `&step=${step}` : ""}`;
  return `/manage/${code}/edit?${query}`;
}

/** 房主頁面的站內路徑。 */
export function managePath(code: string, ownerKey: string): string {
  return `/manage/${code}?k=${encodeURIComponent(ownerKey)}`;
}
