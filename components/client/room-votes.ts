import type { PublicQuestionDto } from "@/components/client/api";
import type { VoteAnswer } from "@/lib/validation/vote";

/**
 * 投票前就發出的更新，可能在投票後才帶著「還沒投」回來。
 * 票投了就不能收回，所以這台裝置投過的題目不退回未投票。
 */
export function keepLocalVotes(
  questions: PublicQuestionDto[],
  localVotes: ReadonlyMap<string, VoteAnswer>,
): PublicQuestionDto[] {
  return questions.map((question) => {
    const answer = localVotes.get(question.id);
    return question.status === "voting" && question.myAnswer === null && answer
      ? { ...question, myAnswer: answer }
      : question;
  });
}
