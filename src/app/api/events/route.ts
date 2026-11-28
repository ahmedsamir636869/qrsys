import { storage } from "@/lib/storage";
import { createEventSchema, formatZodError } from "@/lib/validation";

import { apiError, apiOk, parseJsonBody } from "../_utils";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const events = await storage.listEvents();
    return apiOk(events);
  } catch (err) {
    console.error("GET /api/events failed:", err);
    return apiError("حدث خطأ أثناء تحميل قائمة المناسبات", 500);
  }
}

export async function POST(request: Request) {
  const json = await parseJsonBody(request);
  if (!json.ok) {
    return json.response;
  }

  const parsed = createEventSchema.safeParse(json.body);
  if (!parsed.success) {
    return apiError(formatZodError(parsed.error), 400, parsed.error.issues);
  }

  try {
    const created = await storage.createEvent(parsed.data);
    return apiOk(created, 201);
  } catch (err) {
    console.error("POST /api/events failed:", err);
    return apiError("حدث خطأ أثناء إنشاء المناسبة", 500);
  }
}
