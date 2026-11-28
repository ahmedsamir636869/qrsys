import { NextResponse } from "next/server";

export function apiOk<T>(data: T, status = 200) {
  return NextResponse.json({ ok: true as const, data }, { status });
}

export function apiError(error: string, status = 400, details?: unknown) {
  return NextResponse.json(
    details !== undefined
      ? { ok: false as const, error, details }
      : { ok: false as const, error },
    { status },
  );
}

export async function parseJsonBody(
  request: Request,
): Promise<{ ok: true; body: unknown } | { ok: false; response: NextResponse }> {
  try {
    const body: unknown = await request.json();
    return { ok: true, body };
  } catch {
    return {
      ok: false,
      response: apiError("صيغة الطلب غير صالحة (JSON غير صحيح)", 400),
    };
  }
}
