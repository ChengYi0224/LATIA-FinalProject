import type {
  ApiResult,
  QuestionOutcome,
  RoomStatus,
  RoomType,
} from "@/components/client/api";

export interface AdminTemplateDto {
  id: string;
  key: string;
  text: string;
  defaultThresholdPct: number;
  isActive: boolean;
  sortOrder: number;
}

export interface AdminPhraseDto {
  id: string;
  templateId: string | null;
  outcome: QuestionOutcome;
  text: string;
  isActive: boolean;
}

export interface AdminRoomDto {
  id: string;
  code: string;
  name: string;
  type: RoomType;
  status: RoomStatus;
  expectedTotal: number;
  memberCount: number;
  questionCount: number;
  revealedCount: number;
  createdAt: string;
  closedAt: string | null;
}

export interface AdminQuestionStatDto {
  templateId: string | null;
  text: string;
  uses: number;
  revealed: number;
  passRate: number | null;
  avgSecondsToReveal: number | null;
}

export interface AdminStatsDto {
  billRooms: number;
  signalRooms: number;
  tripRooms: number;
  questions: AdminQuestionStatDto[];
}

export interface CreateAdminTemplatePayload {
  key: string;
  text: string;
  defaultThresholdPct: number;
  isActive: boolean;
  sortOrder: number;
}

export interface UpdateAdminTemplatePayload {
  key?: string;
  text?: string;
  defaultThresholdPct?: number;
  isActive?: boolean;
  sortOrder?: number;
}

export interface CreateAdminPhrasePayload {
  templateId: string | null;
  outcome: QuestionOutcome;
  text: string;
  isActive: boolean;
}

export interface UpdateAdminPhrasePayload {
  templateId?: string | null;
  outcome?: QuestionOutcome;
  text?: string;
  isActive?: boolean;
}

const ADMIN_ERROR_MESSAGES: Record<string, string> = {
  unauthorized: "請重新登入",
  forbidden: "沒有權限",
  conflict: "代號重複",
  invalid_input: "內容有誤",
  not_found: "找不到資料",
  internal_error: "暫時連不上，晚點再試",
  network_error: "連不上網路",
};

/** 將後台 API 錯誤代碼轉為白話中文訊息。 */
export function getAdminErrorMessage(code?: string): string {
  if (!code) {
    return ADMIN_ERROR_MESSAGES.internal_error;
  }
  return ADMIN_ERROR_MESSAGES[code] ?? ADMIN_ERROR_MESSAGES.internal_error;
}

async function adminFetch<T>(
  url: string,
  init?: RequestInit,
): Promise<ApiResult<T>> {
  try {
    const response = await fetch(url, {
      ...init,
      cache: "no-store",
    });

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const errorCode =
        payload &&
        typeof payload === "object" &&
        "error" in payload &&
        typeof payload.error === "string"
          ? payload.error
          : response.status === 401
            ? "unauthorized"
            : response.status === 403
              ? "forbidden"
              : response.status === 404
                ? "not_found"
                : response.status === 409
                  ? "conflict"
                  : "internal_error";

      return {
        ok: false,
        status: response.status,
        error: errorCode,
        message: getAdminErrorMessage(errorCode),
      };
    }

    return {
      ok: true,
      status: response.status,
      data: payload as T,
    };
  } catch {
    return {
      ok: false,
      status: 0,
      error: "network_error",
      message: getAdminErrorMessage("network_error"),
    };
  }
}

export function fetchAdminTemplates(): Promise<
  ApiResult<{ templates: AdminTemplateDto[] }>
> {
  return adminFetch<{ templates: AdminTemplateDto[] }>("/api/admin/templates");
}

export function createAdminTemplate(
  payload: CreateAdminTemplatePayload,
): Promise<ApiResult<{ template: AdminTemplateDto }>> {
  return adminFetch<{ template: AdminTemplateDto }>("/api/admin/templates", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function updateAdminTemplate(
  id: string,
  payload: UpdateAdminTemplatePayload,
): Promise<ApiResult<{ template: AdminTemplateDto }>> {
  return adminFetch<{ template: AdminTemplateDto }>(
    `/api/admin/templates/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
}

export function fetchAdminPhrases(filter?: {
  templateId?: string | null;
  outcome?: QuestionOutcome;
}): Promise<ApiResult<{ phrases: AdminPhraseDto[] }>> {
  const params = new URLSearchParams();
  if (filter?.templateId === null) {
    params.set("templateId", "null");
  } else if (filter?.templateId !== undefined) {
    params.set("templateId", filter.templateId);
  }
  if (filter?.outcome) {
    params.set("outcome", filter.outcome);
  }
  const query = params.toString();
  return adminFetch<{ phrases: AdminPhraseDto[] }>(
    `/api/admin/phrases${query ? `?${query}` : ""}`,
  );
}

export function createAdminPhrase(
  payload: CreateAdminPhrasePayload,
): Promise<ApiResult<{ phrase: AdminPhraseDto }>> {
  return adminFetch<{ phrase: AdminPhraseDto }>("/api/admin/phrases", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function updateAdminPhrase(
  id: string,
  payload: UpdateAdminPhrasePayload,
): Promise<ApiResult<{ phrase: AdminPhraseDto }>> {
  return adminFetch<{ phrase: AdminPhraseDto }>(
    `/api/admin/phrases/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
}

export function deleteAdminPhrase(
  id: string,
): Promise<ApiResult<{ status: "ok"; id: string }>> {
  return adminFetch<{ status: "ok"; id: string }>(
    `/api/admin/phrases/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
    },
  );
}

export function fetchAdminRooms(): Promise<
  ApiResult<{ rooms: AdminRoomDto[] }>
> {
  return adminFetch<{ rooms: AdminRoomDto[] }>("/api/admin/rooms");
}

export function closeAdminRoom(
  id: string,
): Promise<ApiResult<{ status: "ok"; id: string; roomStatus: "closed" }>> {
  return adminFetch<{ status: "ok"; id: string; roomStatus: "closed" }>(
    `/api/admin/rooms/${encodeURIComponent(id)}/close`,
    {
      method: "POST",
    },
  );
}

export function deleteAdminRoom(
  id: string,
): Promise<ApiResult<{ status: "ok"; id: string }>> {
  return adminFetch<{ status: "ok"; id: string }>(
    `/api/admin/rooms/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
    },
  );
}

export function fetchAdminStats(): Promise<ApiResult<AdminStatsDto>> {
  return adminFetch<AdminStatsDto>("/api/admin/stats");
}
