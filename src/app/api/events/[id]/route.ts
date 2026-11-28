import { storage } from "@/lib/storage";
import { formatZodError, updateEventSchema } from "@/lib/validation";

import { apiError, apiOk, parseJsonBody } from "../../_utils";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_request: Request, context: RouteContext) {
  const { id } = await context.params;
  if (!id || !id.trim()) {
    return apiError("معرف المناسبة مطلوب", 400);
  }

  try {
    const event = await storage.getEvent(id.trim());
    if (!event) {
      return apiError("المناسبة غير موجودة", 404);
    }
    return apiOk(event);
  } catch (err) {
    console.error("GET /api/events/[id] failed:", err);
    return apiError("حدث خطأ أثناء تحميل بيانات المناسبة", 500);
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  const { id } = await context.params;
  if (!id || !id.trim()) {
    return apiError("معرف المناسبة مطلوب", 400);
  }

  const json = await parseJsonBody(request);
  if (!json.ok) {
    return json.response;
  }

  const parsed = updateEventSchema.safeParse(json.body);
  if (!parsed.success) {
    return apiError(formatZodError(parsed.error), 400, parsed.error.issues);
  }

  try {
    const updated = await storage.updateEvent(id.trim(), parsed.data);
    if (!updated) {
      return apiError("المناسبة غير موجودة", 404);
    }
    return apiOk(updated);
  } catch (err) {
    console.error("PATCH /api/events/[id] failed:", err);
    return apiError("حدث خطأ أثناء تحديث بيانات المناسبة", 500);
  }
}

export async function DELETE(_request: Request, context: RouteContext) {
  const { id } = await context.params;
  if (!id || !id.trim()) {
    return apiError("معرف المناسبة مطلوب", 400);
  }

  try {
    const deleted = await storage.deleteEvent(id.trim());
    if (!deleted) {
      return apiError("المناسبة غير موجودة", 404);
    }
    return apiOk({ deleted: true, id: id.trim() });
  } catch (err) {
    console.error("DELETE /api/events/[id] failed:", err);
    return apiError("حدث خطأ أثناء حذف المناسبة", 500);
  }
}
