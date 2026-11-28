import { storage } from "@/lib/storage";
import { bulkCreateGuestsSchema, formatZodError } from "@/lib/validation";

import { apiError, apiOk, parseJsonBody } from "../../_utils";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const json = await parseJsonBody(request);
  if (!json.ok) {
    return json.response;
  }

  const parsed = bulkCreateGuestsSchema.safeParse(json.body);
  if (!parsed.success) {
    return apiError(formatZodError(parsed.error), 400, parsed.error.issues);
  }

  try {
    const result = await storage.bulkCreateGuests(
      parsed.data.eventId,
      parsed.data.guests,
    );
    return apiOk(result, 201);
  } catch (err) {
    if (err instanceof Error && err.message === "EVENT_NOT_FOUND") {
      return apiError("المناسبة المحددة غير موجودة", 404);
    }
    console.error("POST /api/guests/bulk failed:", err);
    return apiError("حدث خطأ أثناء إضافة قائمة الضيوف", 500);
  }
}
