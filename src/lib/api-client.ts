import type {
  ApiResponse,
  BulkCreateGuestsResult,
  BulkGuestItemInput,
  CheckInInput,
  CheckInResult,
  CreateEventInput,
  CreateGuestInput,
  CreateGuestResult,
  EventWithStats,
  GuestListFilter,
  GuestRecord,
  PassLookupResult,
  RecentScanItem,
  UpdateEventInput,
  UpdateGuestInput,
} from "./types";

export class ApiClientError extends Error {
  status?: number;
  details?: unknown;

  constructor(message: string, status?: number, details?: unknown) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.details = details;
  }
}

function getFallbackStatusMessage(status: number): string {
  if (status === 400) return "البيانات المُدخلة غير مكتملة أو غير صالحة";
  if (status === 404) return "العنصر المطلوب غير موجود";
  if (status === 409) return "يوجد تعارض في البيانات المطلوبة";
  if (status >= 500) return "حدث خطأ غير متوقع في الخادم، يرجى المحاولة مرة أخرى";
  return `تعذر تنفيذ الطلب (رمز ${status})`;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set("Accept", "application/json");
  if (init?.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers,
      cache: "no-store",
    });
  } catch {
    throw new ApiClientError(
      "تعذر الاتصال بالخادم، يرجى التحقق من اتصال الشبكة والمحاولة مرة أخرى",
    );
  }

  let rawText = "";
  try {
    rawText = await response.text();
  } catch {
    throw new ApiClientError(getFallbackStatusMessage(response.status), response.status);
  }

  let parsed: unknown = null;
  if (rawText.trim().length > 0) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new ApiClientError(
        response.ok
          ? "استجابة غير صالحة من الخادم"
          : getFallbackStatusMessage(response.status),
        response.status,
      );
    }
  }

  if (parsed && typeof parsed === "object" && "ok" in parsed) {
    const envelope = parsed as ApiResponse<T>;
    if (envelope.ok === true && response.ok) {
      return envelope.data;
    }
    if (envelope.ok === false) {
      const msg =
        typeof envelope.error === "string" && envelope.error.trim().length > 0
          ? envelope.error.trim()
          : getFallbackStatusMessage(response.status);
      throw new ApiClientError(msg, response.status, envelope.details);
    }
  }

  throw new ApiClientError(getFallbackStatusMessage(response.status), response.status);
}

export async function apiListEvents(): Promise<EventWithStats[]> {
  return requestJson<EventWithStats[]>("/api/events", { method: "GET" });
}

export async function apiGetEvent(id: string): Promise<EventWithStats> {
  return requestJson<EventWithStats>(`/api/events/${encodeURIComponent(id)}`, {
    method: "GET",
  });
}

export async function apiCreateEvent(
  input: CreateEventInput,
): Promise<EventWithStats> {
  return requestJson<EventWithStats>("/api/events", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function apiUpdateEvent(
  id: string,
  patch: UpdateEventInput,
): Promise<EventWithStats> {
  return requestJson<EventWithStats>(`/api/events/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export async function apiDeleteEvent(
  id: string,
): Promise<{ deleted: true; id: string }> {
  return requestJson<{ deleted: true; id: string }>(
    `/api/events/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
    },
  );
}

export async function apiListGuests(
  eventId: string,
  filter?: GuestListFilter,
): Promise<GuestRecord[]> {
  const params = new URLSearchParams();
  params.set("eventId", eventId);
  if (filter?.search && filter.search.trim().length > 0) {
    params.set("search", filter.search.trim());
  }
  if (filter?.status && filter.status !== "all") {
    params.set("status", filter.status);
  }
  if (
    filter?.category &&
    filter.category.trim().length > 0 &&
    filter.category !== "all" &&
    filter.category !== "الكل"
  ) {
    params.set("category", filter.category.trim());
  }

  return requestJson<GuestRecord[]>(`/api/guests?${params.toString()}`, {
    method: "GET",
  });
}

export async function apiGetGuest(id: string): Promise<GuestRecord> {
  return requestJson<GuestRecord>(`/api/guests/${encodeURIComponent(id)}`, {
    method: "GET",
  });
}

export async function apiCreateGuest(
  input: CreateGuestInput,
): Promise<CreateGuestResult> {
  return requestJson<CreateGuestResult>("/api/guests", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function apiBulkCreateGuests(
  eventId: string,
  guests: BulkGuestItemInput[],
): Promise<BulkCreateGuestsResult> {
  return requestJson<BulkCreateGuestsResult>("/api/guests/bulk", {
    method: "POST",
    body: JSON.stringify({ eventId, guests }),
  });
}

export async function apiUpdateGuest(
  id: string,
  patch: UpdateGuestInput,
): Promise<CreateGuestResult> {
  return requestJson<CreateGuestResult>(`/api/guests/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export async function apiDeleteGuest(
  id: string,
): Promise<{ deleted: true; id: string }> {
  return requestJson<{ deleted: true; id: string }>(
    `/api/guests/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
    },
  );
}

export async function apiUndoCheckIn(id: string): Promise<GuestRecord> {
  return requestJson<GuestRecord>(
    `/api/guests/${encodeURIComponent(id)}/undo-checkin`,
    {
      method: "POST",
    },
  );
}

export async function apiCheckIn(input: CheckInInput): Promise<CheckInResult> {
  return requestJson<CheckInResult>("/api/checkin", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function apiGetRecentScans(
  eventId?: string,
  limit = 30,
): Promise<RecentScanItem[]> {
  const params = new URLSearchParams();
  if (eventId && eventId.trim().length > 0) {
    params.set("eventId", eventId.trim());
  }
  if (limit > 0) {
    params.set("limit", String(limit));
  }
  const query = params.toString();
  return requestJson<RecentScanItem[]>(
    query ? `/api/scans?${query}` : "/api/scans",
    { method: "GET" },
  );
}

export interface StorageStatusResponse {
  mode: "supabase" | "local_fallback";
  supabaseConfigured: boolean;
  tablesReady: boolean;
  projectHost: string | null;
  migrationPath: string;
  hintAr: string;
  migrationSql: string;
}

export async function apiLookupPass(
  code: string,
  sig?: string,
): Promise<PassLookupResult> {
  const params = new URLSearchParams();
  if (sig && sig.trim().length > 0) {
    params.set("sig", sig.trim());
  }
  const query = params.toString();
  const url = `/api/pass/${encodeURIComponent(code)}${query ? `?${query}` : ""}`;
  return requestJson<PassLookupResult>(url, { method: "GET" });
}

export async function apiGetStorageStatus(): Promise<StorageStatusResponse> {
  return requestJson<StorageStatusResponse>("/api/storage-status", {
    method: "GET",
  });
}
