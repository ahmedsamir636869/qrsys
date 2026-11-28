import { storage } from "@/lib/storage";
import { formatZodError, updateGuestSchema } from "@/lib/validation";

import { apiError, apiOk, parseJsonBody } from "../../_utils";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_request: Request, context: RouteContext) {
  const { id } = await context.params;
  if (!id || !id.trim()) {
    return apiError("معرف الضيف مطلوب", 400);
  }

  try {
    const guest = await storage.getGuest(id.trim());
    if (!guest) {
      return apiError("الضيف غير موجود", 404);
    }
    return apiOk(guest);
  } catch (err) {
    console.error("GET /api/guests/[id] failed:", err);
    return apiError("حدث خطأ أثناء تحميل بيانات الضيف", 500);
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  const { id } = await context.params;
  if (!id || !id.trim()) {
    return apiError("معرف الضيف مطلوب", 400);
  }

  const json = await parseJsonBody(request);
  if (!json.ok) {
    return json.response;
  }

  const parsed = updateGuestSchema.safeParse(json.body);
  if (!parsed.success) {
    return apiError(formatZodError(parsed.error), 400, parsed.error.issues);
  }

  try {
    const updated = await storage.updateGuest(id.trim(), parsed.data);
    if (!updated) {
      return apiError("الضيف غير موجود", 404);
    }
    return apiOk(updated);
  } catch (err) {
    console.error("PATCH /api/guests/[id] failed:", err);
    return apiError("حدث خطأ أثناء تحديث بيانات الضيف", 500);
  }
}

export async function DELETE(_request: Request, context: RouteContext) {
  const { id } = await context.params;
  if (!id || !id.trim()) {
    return apiError("معرف الضيف مطلوب", 400);
  }

  try {
    const deleted = await storage.deleteGuest(id.trim());
    if (!deleted) {
      return apiError("الضيف غير موجود", 404);
    }
    return apiOk({ deleted: true, id: id.trim() });
  } catch (err) {
    console.error("DELETE /api/guests/[id] failed:", err);
    return apiError("حدث خطأ أثناء حذف الضيف", 500);
  }
}
