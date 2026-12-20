import { listActiveTemplates } from "@/lib/db/templates";
import { dbErrorResponse, jsonResponse } from "@/lib/vote/http";

export async function GET(request: Request) {
  // 讀取請求 URL 以在執行期處理，避免建置時期觸發資料庫查詢
  void request.url;

  const result = await listActiveTemplates();
  if (!result.ok) {
    return dbErrorResponse(result.reason);
  }

  return jsonResponse({ templates: result.templates });
}
