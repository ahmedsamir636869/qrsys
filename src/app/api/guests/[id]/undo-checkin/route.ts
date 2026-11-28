import { storage } from "@/lib/storage";

import { apiError, apiOk } from "../../../_utils";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(_request: Request, context: RouteContext) {
  const { id } = await context.params;
  if (!id || !id.trim()) {
    return apiError("معرف الضيف مطلوب", 400);
  }

  try {
    const updated = await storage.undoCheckIn(id.trim());
    if (!updated) {
      return apiError("الضيف غير موجود", 404);
    }
    return apiOk(updated);
  } catch (err) {
    console.error("POST /api/guests/[id]/undo-checkin failed:", err);
    return apiError("حدث خطأ أثناء إلغاء تسجيل الدخول", 500);
  }
}
