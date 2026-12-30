import { buildPublicBillDto } from "@/lib/bill/http";
import { getBillByRoom } from "@/lib/db/bill";
import { getMyVote, getQuestionsByRoom } from "@/lib/db/vote";
import { isTripOwnerRequest, loadPublicTrip } from "@/lib/trip/http";
import type { VoteAnswer } from "@/lib/validation/vote";
import {
  dbErrorResponse,
  jsonResponse,
  readOptionalVoteTokenHash,
  resolveRoom,
  toPublicRoomDto,
} from "@/lib/vote/http";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code } = await params;
  const tokenCheck = readOptionalVoteTokenHash(request);
  if (!tokenCheck.ok) {
    return tokenCheck.response;
  }

  const roomCheck = await resolveRoom(code);
  if (!roomCheck.ok) {
    return roomCheck.response;
  }

  const questionsRes = await getQuestionsByRoom(roomCheck.room.id);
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
    } else {
      questions.push({
        id: question.id,
        text: question.text,
        status: question.status,
        myAnswer,
      });
    }
  }

  if (roomCheck.room.type === "bill") {
    const billRes = await getBillByRoom(roomCheck.room.id);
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
      room: toPublicRoomDto(roomCheck.room),
      questions,
      bill,
    });
  }

  if (roomCheck.room.type === "trip") {
    const isOwner = isTripOwnerRequest(request, roomCheck.room);
    const tripRes = await loadPublicTrip(roomCheck.room.id, isOwner);
    if (!tripRes.ok) {
      return dbErrorResponse(tripRes.reason);
    }
    return jsonResponse({
      room: toPublicRoomDto(roomCheck.room),
      questions,
      trip: tripRes.trip,
    });
  }

  return jsonResponse({
    room: toPublicRoomDto(roomCheck.room),
    questions,
  });
}
