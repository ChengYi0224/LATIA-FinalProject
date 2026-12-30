import { buildPublicBillDto } from "@/lib/bill/http";
import { getBillByRoom } from "@/lib/db/bill";
import {
  getMyVote,
  getQuestionsByRoom,
  getQuestionTurnout,
} from "@/lib/db/vote";
import type { VoteAnswer } from "@/lib/validation/vote";
import {
  dbErrorResponse,
  jsonResponse,
  readOptionalVoteTokenHash,
  resolveAuthorizedRoom,
  toPublicRoomDto,
} from "@/lib/vote/http";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code } = await params;
  const authCheck = await resolveAuthorizedRoom(request, code);
  if (!authCheck.ok) {
    return authCheck.response;
  }

  // 旅行房間大家用同一頁，沒有房主頁
  if (authCheck.room.type === "trip") {
    return dbErrorResponse("not_found");
  }

  const tokenCheck = readOptionalVoteTokenHash(request);
  if (!tokenCheck.ok) {
    return tokenCheck.response;
  }

  const questionsRes = await getQuestionsByRoom(authCheck.room.id);
  if (!questionsRes.ok) {
    return dbErrorResponse(questionsRes.reason);
  }

  const questions = [];
  for (const question of questionsRes.questions) {
    let myAnswer: VoteAnswer | null = null;
    if (tokenCheck.tokenHash !== null) {
      const voteRes = await getMyVote(question.id, tokenCheck.tokenHash);
      if (!voteRes.ok) {
        return dbErrorResponse(voteRes.reason);
      }
      myAnswer = voteRes.answer;
    }

    if (question.status === "revealed") {
      questions.push({
        id: question.id,
        text: question.text,
        status: question.status,
        outcome: question.outcome,
        closingText: question.closingText,
        myAnswer,
      });
      continue;
    }

    const turnoutRes = await getQuestionTurnout(authCheck.room.id, question.id);
    if (!turnoutRes.ok && turnoutRes.reason === "not_found") {
      // 剛剛在別台裝置刪掉了
      continue;
    }
    if (!turnoutRes.ok) {
      return dbErrorResponse(turnoutRes.reason);
    }

    questions.push({
      id: question.id,
      text: question.text,
      status: question.status,
      turnout: turnoutRes.turnout,
      myAnswer,
    });
  }

  if (authCheck.room.type === "bill") {
    const billRes = await getBillByRoom(authCheck.room.id);
    if (!billRes.ok) {
      return dbErrorResponse(billRes.reason);
    }

    let bill;
    try {
      bill = buildPublicBillDto(billRes.bill);
    } catch {
      console.error("[bill:buildPublicBillDto] unexpected error");
      return jsonResponse({ error: "internal_error" }, 500);
    }

    return jsonResponse({
      room: toPublicRoomDto(authCheck.room),
      questions,
      bill,
    });
  }

  return jsonResponse({
    room: toPublicRoomDto(authCheck.room),
    questions,
  });
}
