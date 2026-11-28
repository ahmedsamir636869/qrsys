import type { NextRequest } from "next/server";

import { storage } from "@/lib/storage";

import { apiError, apiOk } from "../../_utils";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ code: string }>;
}

export async function GET(request: NextRequest, context: RouteContext) {
  const { code } = await context.params;
  if (!code || !code.trim()) {
    return apiError("رمز الدعوة مطلوب", 400);
  }

  const sig =
    request.nextUrl.searchParams.get("sig") ??
    request.nextUrl.searchParams.get("signature") ??
    undefined;

  let decodedCode = code;
  try {
    decodedCode = decodeURIComponent(code);
  } catch {
    return apiError("رمز الدعوة غير صالح", 400);
  }

  try {
    const result = await storage.lookupPass(decodedCode, sig);
    if (!result) {
      return apiError("بطاقة الدعوة غير موجودة", 404);
    }
    return apiOk(result);
  } catch (err) {
    console.error("GET /api/pass/[code] failed:", err);
    return apiError("حدث خطأ أثناء تحميل بطاقة الدعوة", 500);
  }
}
