import { getTripAiLinkStatus, revokeTripAiLink, setTripAiLink } from "@/lib/db/trip";
import { generateAiToken } from "@/lib/rooms/generate";
import { buildTripAiLink } from "@/lib/rooms/link";
import { resolveTripRoom } from "@/lib/trip/http";
import { isValidUuid } from "@/lib/validation/vote";
import { hashAiToken } from "@/lib/vote/crypto";
import { dbErrorResponse, jsonResponse, requestOrigin } from "@/lib/vote/http";

type Context = { params: Promise<{ code: string; id: string }> };

/** 查這個成員目前是否有啟用中的 AI 連結。不回傳連結內容或雜湊。 */
export async function GET(request: Request, { params }: Context) {
  const { code, id } = await params;
  const roomCheck = await resolveTripRoom(request, code);
  if (!roomCheck.ok) {
    return roomCheck.response;
  }
  if (!isValidUuid(id)) {
    return jsonResponse({ error: "not_found" }, 404);
  }

  const res = await getTripAiLinkStatus(roomCheck.room.id, id);
  if (!res.ok) {
    return dbErrorResponse(res.reason);
  }
  if (res.active === null) {
    return dbErrorResponse("not_found");
  }
  return jsonResponse({ memberId: id, active: res.active });
}

/** 產生或重新產生這個成員自己的 MCP 專用連結。舊連結會立刻失效，完整連結只回傳這一次。 */
export async function POST(request: Request, { params }: Context) {
  const { code, id } = await params;
  const roomCheck = await resolveTripRoom(request, code);
  if (!roomCheck.ok) {
    return roomCheck.response;
  }
  if (!isValidUuid(id)) {
    return jsonResponse({ error: "not_found" }, 404);
  }

  const aiToken = generateAiToken();
  const res = await setTripAiLink(roomCheck.room.id, id, hashAiToken(aiToken));
  if (!res.ok) {
    return dbErrorResponse(res.reason);
  }

  const origin = requestOrigin(request);
  return jsonResponse(
    {
      memberId: id,
      aiLink: buildTripAiLink(origin, aiToken),
    },
    201,
  );
}

/** 停用這個成員自己的 AI 連結。 */
export async function DELETE(request: Request, { params }: Context) {
  const { code, id } = await params;
  const roomCheck = await resolveTripRoom(request, code);
  if (!roomCheck.ok) {
    return roomCheck.response;
  }
  if (!isValidUuid(id)) {
    return jsonResponse({ error: "not_found" }, 404);
  }

  const res = await revokeTripAiLink(roomCheck.room.id, id);
  return res.ok ? jsonResponse({ status: "ok" }) : dbErrorResponse(res.reason);
}
