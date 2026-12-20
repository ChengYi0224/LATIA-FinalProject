import { readJsonBody, withAdminAuth } from "@/lib/admin/http";
import {
  createClosingPhraseBodySchema,
  parsePhrasesFilter,
} from "@/lib/validation/admin";
import { dbErrorResponse, jsonResponse } from "@/lib/vote/http";

export async function GET(request: Request) {
  return withAdminAuth(request, async (db) => {
    const filterCheck = parsePhrasesFilter(new URL(request.url));
    if (!filterCheck.ok) {
      return jsonResponse({ error: "invalid_input" }, 400);
    }

    const result = await db.listPhrases(filterCheck.filter);
    if (!result.ok) {
      return dbErrorResponse(result.reason);
    }

    return jsonResponse({ phrases: result.data });
  });
}

export async function POST(request: Request) {
  return withAdminAuth(request, async (db) => {
    const bodyCheck = await readJsonBody(request);
    if (!bodyCheck.ok) {
      return bodyCheck.response;
    }

    const parsed = createClosingPhraseBodySchema.safeParse(bodyCheck.data);
    if (!parsed.success) {
      return jsonResponse({ error: "invalid_input" }, 400);
    }

    const result = await db.createPhrase(parsed.data);
    if (!result.ok) {
      return dbErrorResponse(result.reason);
    }

    return jsonResponse({ phrase: result.data }, 201);
  });
}
