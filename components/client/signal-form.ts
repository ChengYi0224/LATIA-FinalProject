import type {
  CreateSignalRoomQuestionPayload,
  EditableQuestionDto,
  QuestionTemplateDto,
} from "@/components/client/api";
import {
  EXPECTED_TOTAL_MAX,
  MAX_ROOM_QUESTIONS,
  MIN_SIGNAL_MEMBERS,
  QUESTION_TEXT_MAX_LENGTH,
  ROOM_NAME_MAX_LENGTH,
} from "@/lib/validation/room";
import { uuidSchema } from "@/lib/validation/vote";

export type ThresholdMode = "pct" | "votes";

export interface QuestionDraft {
  id: string;
  templateId: string | null;
  templateDefaultPct: number | null;
  text: string;
  thresholdMode: ThresholdMode;
  thresholdPct: number;
  requiredVotes: number;
  /** 編輯房間時，有人投過或已揭曉的題目不能改也不能刪。 */
  locked?: boolean;
}

export interface SignalFieldErrors {
  name?: string;
  expectedTotal?: string;
  form?: string;
  questions: Record<string, { text?: string; threshold?: string }>;
}

export function createDraftQuestion(id: string): QuestionDraft {
  return {
    id,
    templateId: null,
    templateDefaultPct: null,
    text: "",
    thresholdMode: "pct",
    thresholdPct: 50,
    requiredVotes: 3,
  };
}

/** 把房間現有的題目轉成可以編輯的草稿。 */
export function createQuestionDraftFromRoom(
  question: EditableQuestionDto,
  expectedTotal: number,
): QuestionDraft {
  return {
    ...createDraftQuestion(question.id),
    text: question.text,
    thresholdMode: "votes",
    thresholdPct: Math.max(
      1,
      Math.min(100, Math.round((question.requiredVotes * 100) / expectedTotal)),
    ),
    requiredVotes: question.requiredVotes,
    locked: question.locked,
  };
}

/** 草稿裡有房間已經沒有的東西，在別的裝置刪掉了。 */
export function hasGoneEntry(
  drafts: ReadonlyArray<{ id: string }>,
  saved: ReadonlyArray<{ id: string }>,
): boolean {
  const savedIds = new Set(saved.map((entry) => entry.id));
  return drafts.some(({ id }) => getSavedId(id).id !== undefined && !savedIds.has(id));
}

/** 編輯到一半有人投票時，那一題換回房間上的樣子，刪掉的也補回來。 */
export function restoreLockedQuestions(
  drafts: QuestionDraft[],
  questions: EditableQuestionDto[],
  expectedTotal: number,
): QuestionDraft[] {
  const locked = new Map(
    questions
      .filter((question) => question.locked)
      .map((question) => [
        question.id,
        createQuestionDraftFromRoom(question, expectedTotal),
      ]),
  );
  const kept = drafts.map((draft) => locked.get(draft.id) ?? draft);
  const missing = [...locked.values()].filter(({ id }) => !drafts.some((draft) => draft.id === id));
  return [...kept, ...missing];
}

/** 編輯房間把人數改少時，房間原本就有的題目，門檻最多到全部的人。 */
export function capSavedThreshold(question: QuestionDraft, expectedTotal: number): QuestionDraft {
  return getSavedId(question.id).id && question.requiredVotes > expectedTotal
    ? { ...question, requiredVotes: Math.max(1, expectedTotal) }
    : question;
}

/** 編輯時送出的題目，原本就有的帶 id。 */
export function buildEditQuestionPayload(question: QuestionDraft, expectedTotal: number) {
  return {
    ...getSavedId(question.id),
    ...buildSignalQuestionPayload(capSavedThreshold(question, expectedTotal)),
  };
}

/** 草稿的 id 是資料庫給的才帶上，新加的是畫面自己編的。 */
export function getSavedId(id: string): { id?: string } {
  return uuidSchema.safeParse(id).success ? { id } : {};
}

/** 套用模板至題目草稿，同步帶入模板預設門檻。 */
export function applyTemplateToDraft(
  draft: QuestionDraft,
  template: QuestionTemplateDto,
): QuestionDraft {
  return {
    ...draft,
    templateId: template.id,
    templateDefaultPct: template.defaultThresholdPct,
    text: template.text,
    thresholdMode: "pct",
    thresholdPct: template.defaultThresholdPct,
  };
}

/** 以關鍵字篩選題目模板；未輸入關鍵字時回傳全部。 */
export function filterTemplates(
  templates: QuestionTemplateDto[],
  query: string,
): QuestionTemplateDto[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return templates;
  }
  return templates.filter((item) =>
    item.text.toLowerCase().includes(normalized),
  );
}

/** 驗證匿名投票建房表單。 */
export function validateSignalDraft(
  name: string,
  expectedTotal: number,
  questions: QuestionDraft[],
): SignalFieldErrors | null {
  const errors: SignalFieldErrors = { questions: {} };
  const trimmedName = name.trim();

  if (trimmedName.length === 0) {
    errors.name = "填房間名稱";
  } else if (trimmedName.length > ROOM_NAME_MAX_LENGTH) {
    errors.name = `最多 ${ROOM_NAME_MAX_LENGTH} 字`;
  }

  if (
    !Number.isInteger(expectedTotal) ||
    expectedTotal < MIN_SIGNAL_MEMBERS ||
    expectedTotal > EXPECTED_TOTAL_MAX
  ) {
    errors.expectedTotal = `${MIN_SIGNAL_MEMBERS} 到 ${EXPECTED_TOTAL_MAX} 人`;
  }

  if (questions.length < 1) {
    errors.form = "至少 1 題";
  } else if (questions.length > MAX_ROOM_QUESTIONS) {
    errors.form = `最多 ${MAX_ROOM_QUESTIONS} 題`;
  }

  for (const saved of questions) {
    if (saved.locked) {
      continue;
    }
    const question = capSavedThreshold(saved, expectedTotal);
    const qErr: { text?: string; threshold?: string } = {};
    if (!question.templateId) {
      const trimmedText = question.text.trim();
      if (trimmedText.length === 0) {
        qErr.text = "填題目";
      } else if (trimmedText.length > QUESTION_TEXT_MAX_LENGTH) {
        qErr.text = `最多 ${QUESTION_TEXT_MAX_LENGTH} 字`;
      }
    }

    if (question.thresholdMode === "pct") {
      if (
        !Number.isInteger(question.thresholdPct) ||
        question.thresholdPct < 1 ||
        question.thresholdPct > 100
      ) {
        qErr.threshold = "1 到 100";
      }
    } else if (
      !Number.isInteger(question.requiredVotes) ||
      question.requiredVotes < 1 ||
      question.requiredVotes > expectedTotal
    ) {
      qErr.threshold = `1 到 ${Math.max(1, expectedTotal)} 人`;
    }

    if (qErr.text || qErr.threshold) {
      errors.questions[question.id] = qErr;
    }
  }

  const hasError =
    Boolean(errors.name) ||
    Boolean(errors.expectedTotal) ||
    Boolean(errors.form) ||
    Object.keys(errors.questions).length > 0;

  return hasError ? errors : null;
}

/** 組成符合 POST /api/rooms 規格的題目陣列（templateId 與 text 互斥）。 */
export function buildSignalQuestionPayload(
  question: QuestionDraft,
): CreateSignalRoomQuestionPayload {
  if (question.templateId) {
    if (
      question.thresholdMode === "pct" &&
      question.templateDefaultPct !== null &&
      question.thresholdPct === question.templateDefaultPct
    ) {
      return { templateId: question.templateId };
    }
    if (question.thresholdMode === "pct") {
      return {
        templateId: question.templateId,
        thresholdPct: question.thresholdPct,
      };
    }
    return {
      templateId: question.templateId,
      requiredVotes: question.requiredVotes,
    };
  }

  if (question.thresholdMode === "pct") {
    return {
      text: question.text.trim(),
      thresholdPct: question.thresholdPct,
    };
  }
  return {
    text: question.text.trim(),
    requiredVotes: question.requiredVotes,
  };
}
