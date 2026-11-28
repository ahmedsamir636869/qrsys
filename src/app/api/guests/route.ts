import type { NextRequest } from "next/server";

import { storage } from "@/lib/storage";
import type { GuestListFilter } from "@/lib/types";
import { createGuestSchema, formatZodError } from "@/lib/validation";

import { apiError, apiOk, parseJsonBody } from "../_utils";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const eventId = searchParams.get("eventId")?.trim();

  if (!eventId) {
    return apiError("معرف المناسبة (eventId) مطلوب", 400);
  }

  const rawStatus = searchParams.get("status")?.trim();
  const status: GuestListFilter["status"] =
    rawStatus === "checked_in" || rawStatus === "pending" ? rawStatus : "all";

  const filter: GuestListFilter = {
    search: searchParams.get("search") ?? undefined,
    status,
    category: searchParams.get("category") ?? undefined,
  };

  try {
    const guests = await storage.listGuests(eventId, filter);
    return apiOk(guests);
  } catch (err) {
    console.error("GET /api/guests failed:", err);
    return apiError("حدث خطأ أثناء تحميل قائمة الضيوف", 500);
  }
}

export async function POST(request: Request) {
  const json = await parseJsonBody(request);
  if (!json.ok) {
    return json.response;
  }

  const parsed = createGuestSchema.safeParse(json.body);
  if (!parsed.success) {
    return apiError(formatZodError(parsed.error), 400, parsed.error.issues);
  }

  try {
    const result = await storage.createGuest(parsed.data);
    return apiOk(result, 201);
  } catch (err) {
    if (err instanceof Error && err.message === "EVENT_NOT_FOUND") {
      return apiError("المناسبة المحددة غير موجودة", 404);
    }
    console.error("POST /api/guests failed:", err);
    return apiError("حدث خطأ أثناء إضافة الضيف", 500);
  }
}
