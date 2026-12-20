import { castVote, withdrawVote } from "@/lib/db/vote";
import { castVoteBodySchema, isValidUuid } from "@/lib/validation/vote";
import {
  dbErrorResponse,
  jsonResponse,
  readRequiredVoteTokenHash,
  resolveRoom,
} from "@/lib/vote/http";

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ code: string; id: string }> },
) {
  const { code, id } = await params;

  const tokenCheck = readRequiredVoteTokenHash(request);
  if (!tokenCheck.ok) {
    return tokenCheck.response;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "invalid_input" }, 400);
  }

  const parsedBody = castVoteBodySchema.safeParse(body);
  if (!parsedBody.success) {
    return jsonResponse({ error: "invalid_input" }, 400);
  }

  if (!isValidUuid(id)) {
    return jsonResponse({ error: "not_found" }, 404);
  }

  const roomCheck = await resolveRoom(code);
  if (!roomCheck.ok) {
    return roomCheck.response;
  }

  const result = await castVote(
    roomCheck.room.id,
    id,
    tokenCheck.tokenHash,
    parsedBody.data.answer,
  );
  if (!result.ok) {
    return dbErrorResponse(result.reason);
  }

  return jsonResponse({ status: "ok", myAnswer: parsedBody.data.answer });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ code: string; id: string }> },
) {
  const { code, id } = await params;

  const tokenCheck = readRequiredVoteTokenHash(request);
  if (!tokenCheck.ok) {
    return tokenCheck.response;
  }

  if (!isValidUuid(id)) {
    return jsonResponse({ error: "not_found" }, 404);
  }

  const roomCheck = await resolveRoom(code);
  if (!roomCheck.ok) {
    return roomCheck.response;
  }

  const result = await withdrawVote(roomCheck.room.id, id, tokenCheck.tokenHash);
  if (!result.ok) {
    return dbErrorResponse(result.reason);
  }

  return jsonResponse({ status: "ok", myAnswer: null });
}
