import { storage } from "@/lib/storage";
import { checkInSchema, formatZodError } from "@/lib/validation";

import { apiError, apiOk, parseJsonBody } from "../_utils";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const json = await parseJsonBody(request);
  if (!json.ok) {
    return json.response;
  }

  const parsed = checkInSchema.safeParse(json.body);
  if (!parsed.success) {
    return apiError(formatZodError(parsed.error), 400, parsed.error.issues);
  }

  try {
    const result = await storage.processCheckIn(parsed.data);
    return apiOk(result);
  } catch (err) {
    console.error("POST /api/checkin failed:", err);
    return apiError("حدث خطأ أثناء معالجة تسجيل الدخول", 500);
  }
}
