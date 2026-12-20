import { readJsonBody, withAdminAuth } from "@/lib/admin/http";
import { createQuestionTemplateBodySchema } from "@/lib/validation/admin";
import { dbErrorResponse, jsonResponse } from "@/lib/vote/http";

export async function GET(request: Request) {
  return withAdminAuth(request, async (db) => {
    const result = await db.listTemplates();
    if (!result.ok) {
      return dbErrorResponse(result.reason);
    }
    return jsonResponse({ templates: result.data });
  });
}

export async function POST(request: Request) {
  return withAdminAuth(request, async (db) => {
    const bodyCheck = await readJsonBody(request);
    if (!bodyCheck.ok) {
      return bodyCheck.response;
    }

    const parsed = createQuestionTemplateBodySchema.safeParse(bodyCheck.data);
    if (!parsed.success) {
      return jsonResponse({ error: "invalid_input" }, 400);
    }

    const result = await db.createTemplate(parsed.data);
    if (!result.ok) {
      return dbErrorResponse(result.reason);
    }

    return jsonResponse({ template: result.data }, 201);
  });
}
