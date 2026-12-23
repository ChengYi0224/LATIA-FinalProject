import { describe, expect, it } from "vitest";
import type { PublicQuestionDto } from "@/components/client/api";
import { keepLocalVotes } from "@/components/client/room-votes";

const voting = (id: string, myAnswer: "yes" | "no" | null): PublicQuestionDto => ({
  id,
  text: "該散了嗎",
  status: "voting",
  myAnswer,
});

describe("keepLocalVotes", () => {
  it("剛投完票時，投票前發出的舊資料不會把小勾變回按鈕", () => {
    const result = keepLocalVotes([voting("q1", null)], new Map([["q1", "yes"]]));

    expect(result).toEqual([voting("q1", "yes")]);
  });

  it("只補投過的那一題，其他題照伺服器的資料", () => {
    const result = keepLocalVotes(
      [voting("q1", null), voting("q2", null)],
      new Map([["q2", "no"]]),
    );

    expect(result).toEqual([voting("q1", null), voting("q2", "no")]);
  });

  it("伺服器已經有答案時，以伺服器為準", () => {
    const result = keepLocalVotes([voting("q1", "no")], new Map([["q1", "yes"]]));

    expect(result).toEqual([voting("q1", "no")]);
  });

  it("已揭曉的題目不會被改回投票中", () => {
    const revealed: PublicQuestionDto = {
      id: "q1",
      text: "該散了嗎",
      status: "revealed",
      outcome: "passed",
      closingText: "可以散了",
      myAnswer: null,
    };

    expect(keepLocalVotes([revealed], new Map([["q1", "yes"]]))).toEqual([revealed]);
  });
});
