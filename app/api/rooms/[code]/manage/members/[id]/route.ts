import { buildPublicBillDto } from "@/lib/bill/http";
import { getBillByRoom, setMemberPaid } from "@/lib/db/bill";
import { updateMemberPaidBodySchema } from "@/lib/validation/room";
import { isValidUuid } from "@/lib/validation/vote";
import {
  dbErrorResponse,
  jsonResponse,
  resolveAuthorizedRoom,
} from "@/lib/vote/http";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ code: string; id: string }> },
) {
  const { code, id } = await params;
  const authCheck = await resolveAuthorizedRoom(request, code);
  if (!authCheck.ok) {
    return authCheck.response;
  }

  if (!isValidUuid(id)) {
    return jsonResponse({ error: "not_found" }, 404);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "invalid_input" }, 400);
  }

  const parsed = updateMemberPaidBodySchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "invalid_input" }, 400);
  }

  const { paid, amount } = parsed.data;

  const findCurrent = async () => {
    const billRes = await getBillByRoom(authCheck.room.id);
    return billRes.ok
      ? {
          ok: true as const,
          member: buildPublicBillDto(billRes.bill).members.find((member) => member.id === id),
        }
      : billRes;
  };

  // 別的裝置已經勾過的不重勾，金額對不上時也不能取消那一次
  if (paid && amount !== undefined) {
    const before = await findCurrent();
    if (!before.ok) {
      return dbErrorResponse(before.reason);
    }
    if (before.member?.paidAt) {
      const { name, paidAt } = before.member;
      return before.member.amount === amount
        ? jsonResponse({ id, name, paidAt })
        : dbErrorResponse("amount_changed");
    }
  }

  const updateRes = await setMemberPaid(authCheck.room.id, id, paid);
  if (!updateRes.ok) {
    return dbErrorResponse(updateRes.reason);
  }

  // 勾了「已收到」之後金額就不會再變，這時才比對。和房主看到的不同就取消勾選
  if (paid && amount !== undefined) {
    const current = await findCurrent();
    if (!current.ok || current.member?.amount !== amount) {
      await setMemberPaid(authCheck.room.id, id, false);
      return dbErrorResponse(current.ok ? "amount_changed" : current.reason);
    }
  }

  return jsonResponse({
    id: updateRes.member.id,
    name: updateRes.member.name,
    paidAt: updateRes.member.paidAt,
  });
}
