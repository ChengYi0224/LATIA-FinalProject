import { readJsonBody, withAdminAuth } from "@/lib/admin/http";
import { updateQuestionTemplateBodySchema } from "@/lib/validation/admin";
import { isValidUuid } from "@/lib/validation/vote";
import { dbErrorResponse, jsonResponse } from "@/lib/vote/http";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return withAdminAuth(request, async (db) => {
    if (!isValidUuid(id)) {
      return jsonResponse({ error: "not_found" }, 404);
    }

    const bodyCheck = await readJsonBody(request);
    if (!bodyCheck.ok) {
      return bodyCheck.response;
    }

    const parsed = updateQuestionTemplateBodySchema.safeParse(bodyCheck.data);
    if (!parsed.success) {
      return jsonResponse({ error: "invalid_input" }, 400);
    }

    const result = await db.updateTemplate(id, parsed.data);
    if (!result.ok) {
      return dbErrorResponse(result.reason);
    }

    return jsonResponse({ template: result.data });
  });
}
