import type {
  AdminPhraseDto,
  AdminRoomDto,
} from "@/components/client/admin-api";
import type { QuestionOutcome, RoomStatus } from "@/components/client/api";

const TEMPLATE_KEY_PATTERN = /^[a-z0-9_]{1,30}$/;
const PG_INT_MIN = -2147483648;
const PG_INT_MAX = 2147483647;

function codePointLength(value: string): number {
  return Array.from(value).length;
}

export interface TemplateDraft {
  key: string;
  text: string;
  defaultThresholdPct: number;
  sortOrder: number;
  isActive: boolean;
}

export interface TemplateDraftErrors {
  key?: string;
  text?: string;
  defaultThresholdPct?: string;
  sortOrder?: string;
}

/** 驗證題目模板表單欄位，全部合法時回傳 null。 */
export function validateTemplateDraft(
  draft: TemplateDraft,
): TemplateDraftErrors | null {
  const errors: TemplateDraftErrors = {};
  const trimmedKey = draft.key.trim();
  const trimmedText = draft.text.trim();

  if (!TEMPLATE_KEY_PATTERN.test(trimmedKey)) {
    errors.key = "限小寫英文、數字與底線，1 到 30 字";
  }

  const textLen = codePointLength(trimmedText);
  if (textLen < 1 || textLen > 40 || trimmedText.includes("\u0000")) {
    errors.text = "1 到 40 字";
  }

  if (
    !Number.isInteger(draft.defaultThresholdPct) ||
    draft.defaultThresholdPct < 1 ||
    draft.defaultThresholdPct > 100
  ) {
    errors.defaultThresholdPct = "1 到 100";
  }

  if (
    !Number.isInteger(draft.sortOrder) ||
    draft.sortOrder < PG_INT_MIN ||
    draft.sortOrder > PG_INT_MAX
  ) {
    errors.sortOrder = "須為整數";
  }

  return Object.keys(errors).length > 0 ? errors : null;
}

export interface PhraseDraft {
  templateId: string | null;
  outcome: QuestionOutcome;
  text: string;
  isActive: boolean;
}

export interface PhraseDraftErrors {
  text?: string;
}

/** 驗證台詞表單欄位，全部合法時回傳 null。 */
export function validatePhraseDraft(
  draft: PhraseDraft,
): PhraseDraftErrors | null {
  const errors: PhraseDraftErrors = {};
  const trimmedText = draft.text.trim();
  const textLen = codePointLength(trimmedText);

  if (textLen < 1 || textLen > 60 || trimmedText.includes("\u0000")) {
    errors.text = "1 到 60 字";
  }

  return Object.keys(errors).length > 0 ? errors : null;
}

/** 依成立與不成立分組台詞。 */
export function groupPhrasesByOutcome(phrases: AdminPhraseDto[]): {
  passed: AdminPhraseDto[];
  failed: AdminPhraseDto[];
} {
  const passed: AdminPhraseDto[] = [];
  const failed: AdminPhraseDto[] = [];
  for (const phrase of phrases) {
    if (phrase.outcome === "passed") {
      passed.push(phrase);
    } else {
      failed.push(phrase);
    }
  }
  return { passed, failed };
}

export type RoomStatusFilter = "all" | RoomStatus;

/** 依房間狀態篩選清單。 */
export function filterRooms(
  rooms: AdminRoomDto[],
  statusFilter: RoomStatusFilter,
): AdminRoomDto[] {
  if (statusFilter === "all") {
    return rooms;
  }
  return rooms.filter((room) => room.status === statusFilter);
}

/** 將成立率（0 到 1）轉為百分比文字。 */
export function formatPassRate(rate: number | null): string {
  if (rate === null || !Number.isFinite(rate)) {
    return "—";
  }
  const clamped = Math.max(0, Math.min(1, rate));
  return `${Math.round(clamped * 100)}%`;
}

/** 將秒數轉為適合閱讀的中文時長。 */
export function formatDurationSeconds(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) {
    return "—";
  }
  const rounded = Math.round(seconds);
  if (rounded < 60) {
    return `${rounded} 秒`;
  }
  const totalMinutes = Math.round(rounded / 60);
  if (totalMinutes < 60) {
    return `${totalMinutes} 分`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes > 0 ? `${hours} 時 ${minutes} 分` : `${hours} 時`;
}

/** 將 ISO 時間字串轉為簡短日期與時間。 */
export function formatRoomDate(iso: string | null): string {
  if (!iso) {
    return "—";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "—";
  }
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hour = String(date.getHours()).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  return `${month}/${day} ${hour}:${minute}`;
}
