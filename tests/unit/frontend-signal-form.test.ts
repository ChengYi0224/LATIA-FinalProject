import { describe, expect, it } from "vitest";
import {
  applyTemplateToDraft,
  buildSignalQuestionPayload,
  createDraftQuestion,
  filterTemplates,
  validateSignalDraft,
} from "@/components/client/signal-form";

const SAMPLE_TEMPLATES = [
  { id: "20000000-0000-0000-0000-000000000001", text: "該散了嗎", defaultThresholdPct: 50 },
  { id: "20000000-0000-0000-0000-000000000002", text: "要續攤嗎", defaultThresholdPct: 60 },
];

describe("匿名投票建房表單與模板邏輯", () => {
  it("套用模板時帶入文字與預設門檻，送出時只傳 templateId", () => {
    const draft = applyTemplateToDraft(createDraftQuestion("q-1"), SAMPLE_TEMPLATES[0]);
    expect(draft.templateId).toBe(SAMPLE_TEMPLATES[0].id);
    expect(draft.text).toBe("該散了嗎");
    expect(draft.thresholdPct).toBe(50);

    expect(buildSignalQuestionPayload(draft)).toEqual({
      templateId: SAMPLE_TEMPLATES[0].id,
    });
  });

  it("模板改用自訂百分比或人數門檻時，會一併送出且不含 text", () => {
    const draft = applyTemplateToDraft(createDraftQuestion("q-1"), SAMPLE_TEMPLATES[1]);
    expect(
      buildSignalQuestionPayload({ ...draft, thresholdPct: 75 }),
    ).toEqual({
      templateId: SAMPLE_TEMPLATES[1].id,
      thresholdPct: 75,
    });

    expect(
      buildSignalQuestionPayload({
        ...draft,
        thresholdMode: "votes",
        requiredVotes: 4,
      }),
    ).toEqual({
      templateId: SAMPLE_TEMPLATES[1].id,
      requiredVotes: 4,
    });
  });

  it("自訂題目送出 trimmed text 與門檻，不含 templateId", () => {
    const draft = {
      ...createDraftQuestion("q-1"),
      text: "  要換店嗎  ",
      thresholdMode: "votes" as const,
      requiredVotes: 4,
    };
    expect(buildSignalQuestionPayload(draft)).toEqual({
      text: "要換店嗎",
      requiredVotes: 4,
    });
  });

  it("模板篩選空白時回全部，有輸入時依文字過濾", () => {
    expect(filterTemplates(SAMPLE_TEMPLATES, "")).toHaveLength(2);
    expect(filterTemplates(SAMPLE_TEMPLATES, "續攤")).toEqual([SAMPLE_TEMPLATES[1]]);
    expect(filterTemplates(SAMPLE_TEMPLATES, "沒有")).toEqual([]);
  });

  it("表單驗證擋下空白名稱、人數越界、空白題目與門檻越界", () => {
    const emptyName = validateSignalDraft("  ", 6, [
      { ...createDraftQuestion("q-1"), text: "該散了嗎" },
    ]);
    expect(emptyName?.name).toBe("填房間名稱");

    const badCount = validateSignalDraft("聚餐", 2, [
      { ...createDraftQuestion("q-1"), text: "該散了嗎" },
    ]);
    expect(badCount?.expectedTotal).toBe("3 到 200 人");

    const badThreshold = validateSignalDraft("聚餐", 6, [
      {
        ...createDraftQuestion("q-1"),
        text: "該散了嗎",
        thresholdMode: "votes",
        requiredVotes: 7,
      },
    ]);
    expect(badThreshold?.questions["q-1"]?.threshold).toBe("1 到 6 人");

    const valid = validateSignalDraft("聚餐", 6, [
      applyTemplateToDraft(createDraftQuestion("q-1"), SAMPLE_TEMPLATES[0]),
    ]);
    expect(valid).toBeNull();
  });

  it("表單驗證擋下題目數量少於 1 題或超過 20 題", () => {
    const emptyQuestions = validateSignalDraft("聚餐", 6, []);
    expect(emptyQuestions?.form).toBe("至少 1 題");

    const tooMany = validateSignalDraft(
      "聚餐",
      6,
      Array.from({ length: 21 }, (_, i) => ({
        ...createDraftQuestion(`q-${i}`),
        text: `題目 ${i + 1}`,
      })),
    );
    expect(tooMany?.form).toBe("最多 20 題");
  });
});
