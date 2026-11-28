import type { NextRequest } from "next/server";

import { storage } from "@/lib/storage";

import { apiError, apiOk } from "../_utils";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const eventId = searchParams.get("eventId")?.trim() || undefined;
  const rawLimit = searchParams.get("limit");

  let limit = 30;
  if (rawLimit !== null && rawLimit.trim() !== "") {
    const parsedLimit = Number.parseInt(rawLimit, 10);
    if (!Number.isFinite(parsedLimit) || parsedLimit < 1) {
      return apiError("قيمة limit يجب أن تكون رقماً موجباً", 400);
    }
    limit = Math.min(200, parsedLimit);
  }

  try {
    const scans = await storage.getRecentScans(eventId, limit);
    return apiOk(scans);
  } catch (err) {
    console.error("GET /api/scans failed:", err);
    return apiError("حدث خطأ أثناء تحميل سجل المسح", 500);
  }
}
