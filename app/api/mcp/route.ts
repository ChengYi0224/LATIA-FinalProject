import { createMcpHandler } from "@modelcontextprotocol/server";
import { resolveTripAiLink } from "@/lib/db/trip";
import { createTripMcpServer, INVALID_AI_LINK_MESSAGE } from "@/lib/trip/mcp";
import { isValidAiToken } from "@/lib/validation/room";
import { hashAiToken } from "@/lib/vote/crypto";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function mcpErrorResponse(status: number, code: number, message: string): Response {
  return Response.json(
    { jsonrpc: "2.0", error: { code, message }, id: null },
    { status, headers: NO_STORE_HEADERS },
  );
}

/** 連結無效時直接回覆工具錯誤，避免參數驗證先擋下而漏掉重新產生的提示。 */
async function invalidToolCallResponse(request: Request): Promise<Response | null> {
  if (request.method !== "POST") {
    return null;
  }
  try {
    const body = (await request.clone().json()) as { id?: unknown; method?: unknown } | null;
    if (
      body &&
      body.method === "tools/call" &&
      (typeof body.id === "string" || typeof body.id === "number")
    ) {
      return Response.json(
        {
          jsonrpc: "2.0",
          id: body.id,
          result: {
            content: [{ type: "text", text: INVALID_AI_LINK_MESSAGE }],
            isError: true,
          },
        },
        { status: 200, headers: NO_STORE_HEADERS },
      );
    }
  } catch {
    // 無法解析的內容交回 MCP handler 照原本的格式回錯誤
  }
  return null;
}

function readAiToken(request: Request): string | null {
  try {
    const values = new URL(request.url).searchParams.getAll("ai");
    if (values.length !== 1) {
      return null;
    }
    const token = values[0].trim();
    return isValidAiToken(token) ? token : null;
  } catch {
    return null;
  }
}

/** 讓 AI 工具透過個人專屬網址（/api/mcp?ai=...）查詢和記錄旅行房間花費。每個請求各自獨立。 */
async function handle(request: Request): Promise<Response> {
  const aiToken = readAiToken(request);
  let identity = null;
  if (aiToken) {
    const resolved = await resolveTripAiLink(hashAiToken(aiToken));
    if (!resolved.ok) {
      return mcpErrorResponse(500, -32603, "暫時連不上，晚點再試。");
    }
    identity = resolved.link;
  }

  if (!identity) {
    const toolError = await invalidToolCallResponse(request);
    if (toolError) {
      return toolError;
    }
  }

  try {
    const response = await createMcpHandler(() =>
      createTripMcpServer(request, identity),
    ).fetch(request);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch {
    // 錯誤物件可能夾帶請求網址，不把內容寫進紀錄
    console.error("[mcp] handler error");
    return mcpErrorResponse(500, -32603, "暫時連不上，晚點再試。");
  }
}

export { handle as GET, handle as POST, handle as DELETE };
