import { fillKeptClaims, findRepayMembers, hasStaleSplit } from "@/lib/bill/edit";
import { buildPublicBillDto } from "@/lib/bill/http";
import { getBillByRoom, takeRoomQuota } from "@/lib/db/bill";
import {
  getRoomEditVersion,
  getRoomFingerprint,
  getRoomThresholds,
  updateRoom,
  type UpdateRoomInput,
} from "@/lib/db/edit";
import { getQuestionsByRoom, getQuestionTurnout } from "@/lib/db/vote";
import { countAddedRows, hashClientNetwork } from "@/lib/rooms/quota";
import { editRoomBodySchema } from "@/lib/validation/room";
import {
  dbErrorResponse,
  jsonResponse,
  resolveAuthorizedRoom,
  toPublicRoomDto,
} from "@/lib/vote/http";

/** 讀完帳單到寫入之間，有人改了認領就重算，最多試這麼多次。 */
const MAX_UPDATE_ATTEMPTS = 5;

type RouteContext = { params: Promise<{ code: string }> };

export async function GET(request: Request, { params }: RouteContext) {
  const authCheck = await resolveAuthorizedRoom(request, (await params).code);
  if (!authCheck.ok) {
    return authCheck.response;
  }
  const { room } = authCheck;
  // 旅行房間的花費在房間頁直接改，沒有編輯頁
  if (room.type === "trip") {
    return dbErrorResponse("not_found");
  }

  // 版本要在讀內容之前拿，讀到一半有人存過，儲存時才會被擋下
  const versionRes = await getRoomEditVersion(room.id);
  if (!versionRes.ok) {
    return dbErrorResponse(versionRes.reason);
  }

  const [questionsRes, thresholdsRes] = await Promise.all([
    getQuestionsByRoom(room.id),
    getRoomThresholds(room.id),
  ]);
  if (!questionsRes.ok) {
    return dbErrorResponse(questionsRes.reason);
  }
  if (!thresholdsRes.ok) {
    return dbErrorResponse(thresholdsRes.reason);
  }

  const requiredVotes = new Map(
    thresholdsRes.questions.map((question) => [question.id, question.requiredVotes]),
  );
  const questions = [];
  for (const question of questionsRes.questions) {
    let locked = question.status === "revealed";
    if (!locked) {
      const turnoutRes = await getQuestionTurnout(room.id, question.id);
      if (!turnoutRes.ok && turnoutRes.reason === "not_found") {
        // 剛剛在別台裝置刪掉了
        continue;
      }
      if (!turnoutRes.ok) {
        return dbErrorResponse(turnoutRes.reason);
      }
      locked = turnoutRes.turnout > 0;
    }
    questions.push({
      id: question.id,
      text: question.text,
      requiredVotes: requiredVotes.get(question.id) ?? 1,
      locked,
    });
  }

  const body = {
    version: versionRes.version,
    room: { ...toPublicRoomDto(room), name: thresholdsRes.name },
    expectedTotal: thresholdsRes.expectedTotal,
    questions,
  };
  if (room.type !== "bill") {
    return jsonResponse(body);
  }

  const billRes = await getBillByRoom(room.id);
  if (!billRes.ok) {
    return dbErrorResponse(billRes.reason);
  }
  return jsonResponse({ ...body, bill: buildPublicBillDto(billRes.bill) });
}

export async function PUT(request: Request, { params }: RouteContext) {
  const { code } = await params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "invalid_input" }, 400);
  }

  const authCheck = await resolveAuthorizedRoom(request, code);
  if (!authCheck.ok) {
    return authCheck.response;
  }
  const { room } = authCheck;
  if (room.type === "trip") {
    return dbErrorResponse("not_found");
  }

  const parsed = editRoomBodySchema.safeParse(body);
  if (!parsed.success || parsed.data.type !== room.type) {
    return jsonResponse({ error: "invalid_input" }, 400);
  }
  const data = parsed.data;
  const wanted: Omit<UpdateRoomInput, "fingerprint" | "unpaidMemberIds"> =
    data.type === "signal"
      ? {
          name: data.name,
          expectedTotal: data.expectedTotal,
          serviceFeePct: 0,
          paymentBankCode: null,
          paymentAccount: null,
          members: [],
          payerIndex: null,
          items: [],
          questions: data.questions,
        }
      : {
          name: data.name,
          expectedTotal: data.members.length,
          serviceFeePct: data.serviceFeePct,
          paymentBankCode: data.payment?.bankCode ?? null,
          paymentAccount: data.payment?.account ?? null,
          members: data.members,
          payerIndex: data.payerIndex,
          items: data.items,
          questions: data.questions,
        };

  const clientHash = hashClientNetwork(request);
  let charged = false;

  for (let attempt = 0; attempt < MAX_UPDATE_ATTEMPTS; attempt += 1) {
    // 指紋要在讀帳單之前拿，中間有變動時寫入才會被擋下
    const fingerprintRes = await getRoomFingerprint(room.id);
    if (!fingerprintRes.ok) {
      return dbErrorResponse(fingerprintRes.reason);
    }

    const versionRes = await getRoomEditVersion(room.id);
    if (!versionRes.ok) {
      return dbErrorResponse(versionRes.reason);
    }
    if (versionRes.version !== data.version) {
      return dbErrorResponse("conflict");
    }

    let edit = wanted;
    let unpaidMemberIds: string[] = [];
    let before = { members: [] as unknown[], items: [] as unknown[] };
    if (data.type === "bill") {
      const billRes = await getBillByRoom(room.id);
      if (!billRes.ok) {
        return dbErrorResponse(billRes.reason);
      }
      if (hasStaleSplit(billRes.bill, data.items, data.members)) {
        return dbErrorResponse("conflict");
      }
      edit = { ...wanted, items: fillKeptClaims(billRes.bill, data.items, data.members) };
      const repay = findRepayMembers(billRes.bill, edit);
      unpaidMemberIds = repay.map((member) => member.id);
      if (unpaidMemberIds.some((id) => !data.unpaidMemberIds.includes(id))) {
        return jsonResponse(
          { error: "paid_changed", members: repay.map(({ id, name }) => ({ id, name })) },
          409,
        );
      }
      before = billRes.bill;
    }

    if (clientHash && !charged) {
      // 題目只算新加的
      const added = countAddedRows(
        { ...before, questions: [] },
        { ...edit, questions: edit.questions.filter((question) => !question.id) },
      );
      if (added > 0 && !(await takeRoomQuota(clientHash, added))) {
        return jsonResponse({ error: "too_many_rooms" }, 429);
      }
      charged = true;
    }

    const result = await updateRoom(room.id, {
      ...edit,
      fingerprint: fingerprintRes.fingerprint,
      unpaidMemberIds,
    });
    if (result.ok) {
      return jsonResponse({ status: "ok" });
    }
    if (result.reason !== "stale") {
      return dbErrorResponse(result.reason);
    }
  }

  return dbErrorResponse("conflict");
}
