import crypto from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { getDefaultDesign, mergeDesignConfig } from "./default-design";
import { formatSeatDisplay, parseQrPayload } from "./qr-payload";
import {
  generateGuestCode,
  signGuestToken,
  verifyGuestSignature,
} from "./qr-token";
import type {
  BulkCreateGuestsResult,
  BulkGuestItemInput,
  CheckInInput,
  CheckInResult,
  CreateEventInput,
  CreateGuestInput,
  CreateGuestResult,
  DesignConfig,
  EventRecord,
  EventStats,
  EventType,
  EventWithStats,
  GuestListFilter,
  GuestRecord,
  PassLookupResult,
  RecentScanItem,
  ScanLogEntry,
  ScanOutcome,
  UpdateEventInput,
  UpdateGuestInput,
} from "./types";

export interface StorageApi {
  listEvents(): Promise<EventWithStats[]>;
  getEvent(id: string): Promise<EventWithStats | null>;
  createEvent(input: CreateEventInput): Promise<EventWithStats>;
  updateEvent(id: string, patch: UpdateEventInput): Promise<EventWithStats | null>;
  deleteEvent(id: string): Promise<boolean>;
  listGuests(eventId: string, filter?: GuestListFilter): Promise<GuestRecord[]>;
  getGuest(id: string): Promise<GuestRecord | null>;
  createGuest(input: CreateGuestInput): Promise<CreateGuestResult>;
  bulkCreateGuests(
    eventId: string,
    items: BulkGuestItemInput[],
  ): Promise<BulkCreateGuestsResult>;
  updateGuest(
    id: string,
    patch: UpdateGuestInput,
  ): Promise<CreateGuestResult | null>;
  deleteGuest(id: string): Promise<boolean>;
  processCheckIn(input: CheckInInput): Promise<CheckInResult>;
  undoCheckIn(guestId: string): Promise<GuestRecord | null>;
  lookupPass(code: string, sig?: string): Promise<PassLookupResult | null>;
  getRecentScans(eventId?: string, limit?: number): Promise<RecentScanItem[]>;
}

export interface StorageStatus {
  mode: "supabase" | "local_fallback";
  supabaseConfigured: boolean;
  tablesReady: boolean;
  projectHost: string | null;
  migrationPath: string;
  hintAr: string;
}

export class SupabaseSchemaNotReadyError extends Error {
  readonly code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.name = "SupabaseSchemaNotReadyError";
    this.code = code;
  }
}

interface PostgrestLikeError {
  code?: string;
  message?: string;
  details?: string | null;
  hint?: string | null;
}

interface DbEventRow {
  id: string;
  event_type: string;
  groom_name: string;
  bride_name: string;
  event_title: string;
  hall_name: string;
  event_date: string;
  event_time: string;
  welcome_note: string;
  design: Partial<DesignConfig> | null;
  created_at: string;
  updated_at: string;
}

interface DbGuestRow {
  id: string;
  event_id: string;
  guest_name: string;
  seat_location: string;
  table_number: string;
  seat_number: string;
  category: string;
  phone: string;
  notes: string;
  code: string;
  signature: string;
  checked_in: boolean;
  checked_in_at: string | null;
  scan_count: number;
  created_at: string;
  updated_at: string;
}

interface DbScanLogRow {
  id: string;
  event_id: string;
  guest_id: string;
  timestamp: string;
  outcome: string;
  note: string;
}

interface AtomicCheckInRpcPayload {
  found?: boolean;
  checked_in_now?: boolean;
  guest?: DbGuestRow | null;
  previous_checked_in_at?: string | null;
}

const SCHEMA_NOT_READY_CODES = new Set(["PGRST205", "42P01", "PGRST202"]);
const MISSING_FUNCTION_CODES = new Set(["PGRST202", "42883"]);
const MAX_SCAN_HISTORY_PER_GUEST = 50;
const SEED_EVENT_ID = "11111111-1111-4111-8111-111111111111";

export function isSupabaseSchemaNotReadyError(error: unknown): boolean {
  if (error instanceof SupabaseSchemaNotReadyError) {
    return true;
  }
  if (!error || typeof error !== "object") {
    return false;
  }
  const pgErr = error as PostgrestLikeError;
  if (pgErr.code && SCHEMA_NOT_READY_CODES.has(pgErr.code)) {
    return true;
  }
  const combined = `${pgErr.message ?? ""} ${pgErr.details ?? ""} ${pgErr.hint ?? ""}`;
  return (
    /Could not find the table/i.test(combined) ||
    /does not exist/i.test(combined) ||
    /schema cache/i.test(combined)
  );
}

function isMissingRpcFunctionError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const pgErr = error as PostgrestLikeError;
  if (pgErr.code && MISSING_FUNCTION_CODES.has(pgErr.code)) {
    return true;
  }
  return /Could not find the function/i.test(pgErr.message ?? "");
}

function throwIfPostgrestError(error: PostgrestLikeError | null, context: string): void {
  if (!error) {
    return;
  }
  if (isSupabaseSchemaNotReadyError(error)) {
    throw new SupabaseSchemaNotReadyError(
      error.message || `Supabase schema not ready during ${context}`,
      error.code,
    );
  }
  throw new Error(`Supabase error (${context}): ${error.message ?? "Unknown error"}`);
}

function normalizeText(value: string | undefined): string {
  return (value ?? "").trim();
}

function normalizeKey(value: string | undefined): string {
  return (value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

export function buildDefaultEventTitle(
  eventType: EventType,
  groomName: string,
  brideName: string,
  eventTitle: string,
): string {
  if (eventTitle) {
    return eventTitle;
  }
  if (groomName && brideName) {
    return eventType === "wedding"
      ? `حفل زفاف ${groomName} و${brideName}`
      : `حفل ${groomName} و${brideName}`;
  }
  if (groomName || brideName) {
    return eventType === "wedding"
      ? `حفل زفاف ${groomName || brideName}`
      : `حفل ${groomName || brideName}`;
  }
  return eventType === "wedding" ? "حفل زفاف" : "حفلة خاصة";
}

export function computeEventStatsFromFlags(
  checkedInFlags: boolean[],
): EventStats {
  const totalGuests = checkedInFlags.length;
  let checkedInCount = 0;
  for (const flag of checkedInFlags) {
    if (flag) {
      checkedInCount += 1;
    }
  }
  const pendingCount = totalGuests - checkedInCount;
  const attendanceRate =
    totalGuests === 0 ? 0 : Math.round((checkedInCount / totalGuests) * 100);

  return {
    totalGuests,
    checkedInCount,
    pendingCount,
    attendanceRate,
  };
}

interface SeatComparable {
  id: string;
  eventId: string;
  guestName: string;
  seatLocation: string;
  tableNumber: string;
  seatNumber: string;
}

export function findSeatConflict<T extends SeatComparable>(
  existingGuests: T[],
  eventId: string,
  seatLocation: string,
  tableNumber: string,
  seatNumber: string,
  excludeGuestId?: string,
): T | undefined {
  const normLoc = normalizeKey(seatLocation);
  const normTable = normalizeKey(tableNumber);
  const normSeat = normalizeKey(seatNumber);

  if (!normLoc && !normTable && !normSeat) {
    return undefined;
  }

  for (const existing of existingGuests) {
    if (existing.eventId !== eventId) {
      continue;
    }
    if (excludeGuestId && existing.id === excludeGuestId) {
      continue;
    }

    const exLoc = normalizeKey(existing.seatLocation);
    const exTable = normalizeKey(existing.tableNumber);
    const exSeat = normalizeKey(existing.seatNumber);

    if (normTable && normSeat && exTable === normTable && exSeat === normSeat) {
      return existing;
    }

    if (!normTable && normSeat && !exTable && exSeat === normSeat && exLoc === normLoc) {
      return existing;
    }

    if (
      !normTable &&
      !normSeat &&
      !exTable &&
      !exSeat &&
      normLoc &&
      exLoc === normLoc &&
      (/[\d٠-٩]/.test(normLoc) || normLoc.includes("مقعد") || normLoc.includes("seat"))
    ) {
      return existing;
    }
  }

  return undefined;
}

export function formatSeatWarning(
  existingGuestName: string,
  tableNumber: string,
  seatNumber: string,
  seatLocation: string,
): string {
  const label = formatSeatDisplay(tableNumber, seatNumber, seatLocation);
  return `تنبيه: المقعد (${label}) محجوز مسبقاً للضيف "${existingGuestName}"`;
}

function mapEventRow(row: DbEventRow): EventRecord {
  const eventType: EventType = row.event_type === "party" ? "party" : "wedding";
  const baseDesign = getDefaultDesign(eventType, row.design?.templateId);
  const design = mergeDesignConfig(baseDesign, row.design ?? undefined);

  return {
    id: row.id,
    eventType,
    groomName: row.groom_name ?? "",
    brideName: row.bride_name ?? "",
    eventTitle: row.event_title ?? "",
    hallName: row.hall_name ?? "",
    eventDate: row.event_date ?? "",
    eventTime: row.event_time ?? "",
    welcomeNote: row.welcome_note ?? "",
    design,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapScanLogRow(row: DbScanLogRow): ScanLogEntry {
  const validOutcomes: ScanOutcome[] = [
    "verified_entry",
    "already_checked_in",
    "invalid_signature",
    "undo_checkin",
  ];
  const outcome: ScanOutcome = validOutcomes.includes(row.outcome as ScanOutcome)
    ? (row.outcome as ScanOutcome)
    : "verified_entry";

  return {
    id: row.id,
    timestamp: row.timestamp,
    outcome,
    note: row.note ?? "",
  };
}

function mapGuestRow(
  row: DbGuestRow,
  scanHistory: ScanLogEntry[] = [],
): GuestRecord {
  return {
    id: row.id,
    eventId: row.event_id,
    guestName: row.guest_name,
    seatLocation: row.seat_location ?? "",
    tableNumber: row.table_number ?? "",
    seatNumber: row.seat_number ?? "",
    category: row.category || "عام",
    phone: row.phone ?? "",
    notes: row.notes ?? "",
    code: row.code,
    signature: row.signature,
    checkedIn: Boolean(row.checked_in),
    checkedInAt: row.checked_in_at ?? null,
    scanCount: Number(row.scan_count ?? 0),
    scanHistory,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function allocateUniqueCode(existingCodes: Set<string>): string {
  for (let i = 0; i < 100; i += 1) {
    const candidate = generateGuestCode();
    if (!existingCodes.has(candidate)) {
      existingCodes.add(candidate);
      return candidate;
    }
  }
  throw new Error("تعذر توليد كود فريد للضيف");
}

export interface SupabaseStorageOptions {
  client: SupabaseClient;
  getSecret: () => Promise<string>;
  autoSeed?: boolean;
}

export interface SupabaseStorageInstance extends StorageApi {
  probeConnection(): Promise<boolean>;
}

export function createSupabaseStorage(
  options: SupabaseStorageOptions,
): SupabaseStorageInstance {
  const { client, getSecret, autoSeed = true } = options;
  let seededCheckDone = !autoSeed;
  let seedInFlight: Promise<void> | null = null;

  async function ensureSeeded(): Promise<void> {
    if (seededCheckDone) {
      return;
    }
    if (seedInFlight) {
      await seedInFlight;
      return;
    }

    seedInFlight = (async () => {
      const { data: existingEvents, error: checkError } = await client
        .from("events")
        .select("id")
        .limit(1);

      throwIfPostgrestError(checkError, "events.seedCheck");

      if (existingEvents && existingEvents.length > 0) {
        seededCheckDone = true;
        return;
      }

      const secret = await getSecret();
      const now = new Date();
      const nowIso = now.toISOString();
      const checkedInIso = new Date(now.getTime() - 35 * 60 * 1000).toISOString();

      const seedEventRow = {
        id: SEED_EVENT_ID,
        event_type: "wedding",
        groom_name: "أحمد محمود",
        bride_name: "سارة عبدالله",
        event_title: "حفل زفاف أحمد وسارة",
        hall_name: "قاعة الماسة الملكية",
        event_date: "2026-12-18",
        event_time: "20:00",
        welcome_note:
          "بحضوركم تكتمل فرحتنا وتزدان ليلتنا، أهلاً وسهلاً بكم في قاعة الماسة الملكية.",
        design: getDefaultDesign("wedding", "royal-gold"),
        created_at: nowIso,
        updated_at: nowIso,
      };

      const { error: eventInsertError } = await client
        .from("events")
        .insert(seedEventRow);

      if (eventInsertError) {
        // Concurrent worker already seeded the deterministic event ID
        if (eventInsertError.code === "23505") {
          seededCheckDone = true;
          return;
        }
        throwIfPostgrestError(eventInsertError, "events.seedInsert");
      }

      const usedCodes = new Set<string>();
      const seedSpecs = [
        {
          guestName: "أ. كريم المنصور",
          seatLocation: "القسم الملكي VIP",
          tableNumber: "1",
          seatNumber: "A1",
          category: "VIP",
          phone: "01012345678",
          notes: "ضيف شرف — الصف الأمامي",
          checkedIn: true,
        },
        {
          guestName: "د. ندى الشريف",
          seatLocation: "القسم الذهبي",
          tableNumber: "2",
          seatNumber: "B2",
          category: "عائلة العروسة",
          phone: "01098765432",
          notes: "",
          checkedIn: false,
        },
        {
          guestName: "م. طارق السعيد",
          seatLocation: "القسم الشرقي",
          tableNumber: "5",
          seatNumber: "C1",
          category: "أصدقاء العريس",
          phone: "01122334455",
          notes: "مرافق شخص واحد",
          checkedIn: false,
        },
        {
          guestName: "الأستاذة ليلى حسن",
          seatLocation: "القسم الملكي VIP",
          tableNumber: "1",
          seatNumber: "A2",
          category: "VIP",
          phone: "01233445566",
          notes: "",
          checkedIn: false,
        },
      ];

      const guestRows: Array<Record<string, unknown>> = [];
      const scanRows: Array<Record<string, unknown>> = [];

      seedSpecs.forEach((spec, idx) => {
        const guestId = crypto.randomUUID();
        const code = allocateUniqueCode(usedCodes);
        const signature = signGuestToken(secret, SEED_EVENT_ID, guestId, code);
        const createdAt = new Date(now.getTime() - (4 - idx) * 60_000).toISOString();

        guestRows.push({
          id: guestId,
          event_id: SEED_EVENT_ID,
          guest_name: spec.guestName,
          seat_location: spec.seatLocation,
          table_number: spec.tableNumber,
          seat_number: spec.seatNumber,
          category: spec.category,
          phone: spec.phone,
          notes: spec.notes,
          code,
          signature,
          checked_in: spec.checkedIn,
          checked_in_at: spec.checkedIn ? checkedInIso : null,
          scan_count: spec.checkedIn ? 1 : 0,
          created_at: createdAt,
          updated_at: spec.checkedIn ? checkedInIso : createdAt,
        });

        if (spec.checkedIn) {
          scanRows.push({
            id: crypto.randomUUID(),
            event_id: SEED_EVENT_ID,
            guest_id: guestId,
            timestamp: checkedInIso,
            outcome: "verified_entry",
            note: "تم التحقق من التوقيع وتسجيل الدخول بنجاح",
          });
        }
      });

      const { error: guestInsertError } = await client
        .from("guests")
        .insert(guestRows);
      throwIfPostgrestError(guestInsertError, "guests.seedInsert");

      if (scanRows.length > 0) {
        const { error: scanInsertError } = await client
          .from("scan_logs")
          .insert(scanRows);
        throwIfPostgrestError(scanInsertError, "scan_logs.seedInsert");
      }

      seededCheckDone = true;
    })();

    try {
      await seedInFlight;
    } finally {
      seedInFlight = null;
    }
  }

  async function fetchScanHistoryForGuest(guestId: string): Promise<ScanLogEntry[]> {
    const { data, error } = await client
      .from("scan_logs")
      .select("id, event_id, guest_id, timestamp, outcome, note")
      .eq("guest_id", guestId)
      .order("timestamp", { ascending: false })
      .limit(MAX_SCAN_HISTORY_PER_GUEST);

    throwIfPostgrestError(error, "scan_logs.byGuest");
    return ((data ?? []) as DbScanLogRow[]).map(mapScanLogRow);
  }

  async function fetchEventStats(eventId: string): Promise<EventStats> {
    const { data, error } = await client
      .from("guests")
      .select("checked_in")
      .eq("event_id", eventId);

    throwIfPostgrestError(error, "guests.eventStats");
    const flags = ((data ?? []) as Array<{ checked_in: boolean }>).map((r) =>
      Boolean(r.checked_in),
    );
    return computeEventStatsFromFlags(flags);
  }

  async function recordScanAttempt(
    guestRow: DbGuestRow,
    outcome: ScanOutcome,
    note: string,
  ): Promise<DbGuestRow> {
    const { data: rpcData, error: rpcError } = await client.rpc(
      "record_guest_scan_attempt",
      {
        p_guest_id: guestRow.id,
        p_outcome: outcome,
        p_note: note,
      },
    );

    if (!rpcError && rpcData) {
      return rpcData as DbGuestRow;
    }

    if (rpcError && !isMissingRpcFunctionError(rpcError)) {
      throwIfPostgrestError(rpcError, "rpc.record_guest_scan_attempt");
    }

    // Fallback when RPC function hasn't been created yet
    const now = new Date().toISOString();
    const { data: updated, error: updateError } = await client
      .from("guests")
      .update({
        scan_count: Number(guestRow.scan_count ?? 0) + 1,
        updated_at: now,
      })
      .eq("id", guestRow.id)
      .select("*")
      .single();

    throwIfPostgrestError(updateError, "guests.recordScanFallback");

    const { error: logError } = await client.from("scan_logs").insert({
      id: crypto.randomUUID(),
      event_id: guestRow.event_id,
      guest_id: guestRow.id,
      timestamp: now,
      outcome,
      note,
    });
    throwIfPostgrestError(logError, "scan_logs.recordScanFallback");

    return updated as DbGuestRow;
  }

  async function atomicCheckInFallback(
    guestRow: DbGuestRow,
    note: string,
  ): Promise<{
    checkedInNow: boolean;
    guest: DbGuestRow;
    previousCheckInAt: string | null;
  }> {
    const now = new Date().toISOString();
    // Conditional atomic update: WHERE id = guest.id AND checked_in = false
    const { data: transitioned, error: transitionError } = await client
      .from("guests")
      .update({
        checked_in: true,
        checked_in_at: now,
        scan_count: Number(guestRow.scan_count ?? 0) + 1,
        updated_at: now,
      })
      .eq("id", guestRow.id)
      .eq("checked_in", false)
      .select("*")
      .maybeSingle();

    throwIfPostgrestError(transitionError, "guests.checkinFallback");

    if (transitioned) {
      const { error: logError } = await client.from("scan_logs").insert({
        id: crypto.randomUUID(),
        event_id: guestRow.event_id,
        guest_id: guestRow.id,
        timestamp: now,
        outcome: "verified_entry",
        note,
      });
      throwIfPostgrestError(logError, "scan_logs.checkinFallback");

      return {
        checkedInNow: true,
        guest: transitioned as DbGuestRow,
        previousCheckInAt: null,
      };
    }

    // Already checked in concurrently
    const { data: current, error: currentError } = await client
      .from("guests")
      .select("*")
      .eq("id", guestRow.id)
      .single();
    throwIfPostgrestError(currentError, "guests.checkinFallbackReload");

    const currentRow = current as DbGuestRow;
    const updatedDuplicate = await recordScanAttempt(
      currentRow,
      "already_checked_in",
      "محاولة دخول مكررة — تم تسجيل الدخول مسبقاً",
    );

    return {
      checkedInNow: false,
      guest: updatedDuplicate,
      previousCheckInAt: currentRow.checked_in_at,
    };
  }

  return {
    async probeConnection(): Promise<boolean> {
      const { error } = await client.from("events").select("id").limit(1);
      if (error) {
        if (isSupabaseSchemaNotReadyError(error)) {
          return false;
        }
        throwIfPostgrestError(error, "events.probe");
      }
      return true;
    },

    async listEvents(): Promise<EventWithStats[]> {
      await ensureSeeded();

      const { data: eventRows, error: eventsError } = await client
        .from("events")
        .select("*")
        .order("created_at", { ascending: false });
      throwIfPostgrestError(eventsError, "events.list");

      const { data: guestStatRows, error: guestsError } = await client
        .from("guests")
        .select("event_id, checked_in");
      throwIfPostgrestError(guestsError, "guests.listStats");

      const flagsByEvent = new Map<string, boolean[]>();
      for (const row of (guestStatRows ?? []) as Array<{
        event_id: string;
        checked_in: boolean;
      }>) {
        const list = flagsByEvent.get(row.event_id);
        if (list) {
          list.push(Boolean(row.checked_in));
        } else {
          flagsByEvent.set(row.event_id, [Boolean(row.checked_in)]);
        }
      }

      return ((eventRows ?? []) as DbEventRow[]).map((row) => ({
        ...mapEventRow(row),
        stats: computeEventStatsFromFlags(flagsByEvent.get(row.id) ?? []),
      }));
    },

    async getEvent(id: string): Promise<EventWithStats | null> {
      await ensureSeeded();

      const { data: row, error } = await client
        .from("events")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      throwIfPostgrestError(error, "events.get");

      if (!row) {
        return null;
      }

      const stats = await fetchEventStats(id);
      return {
        ...mapEventRow(row as DbEventRow),
        stats,
      };
    },

    async createEvent(input: CreateEventInput): Promise<EventWithStats> {
      const now = new Date().toISOString();
      const eventType: EventType = input.eventType ?? "wedding";
      const groomName = normalizeText(input.groomName);
      const brideName = normalizeText(input.brideName);
      const eventTitle = buildDefaultEventTitle(
        eventType,
        groomName,
        brideName,
        normalizeText(input.eventTitle),
      );
      const baseDesign = getDefaultDesign(eventType, input.design?.templateId);
      const design = mergeDesignConfig(baseDesign, input.design);

      const newRow = {
        id: crypto.randomUUID(),
        event_type: eventType,
        groom_name: groomName,
        bride_name: brideName,
        event_title: eventTitle,
        hall_name: normalizeText(input.hallName),
        event_date: normalizeText(input.eventDate),
        event_time: normalizeText(input.eventTime),
        welcome_note: normalizeText(input.welcomeNote),
        design,
        created_at: now,
        updated_at: now,
      };

      const { data, error } = await client
        .from("events")
        .insert(newRow)
        .select("*")
        .single();
      throwIfPostgrestError(error, "events.create");
      seededCheckDone = true;

      return {
        ...mapEventRow(data as DbEventRow),
        stats: computeEventStatsFromFlags([]),
      };
    },

    async updateEvent(
      id: string,
      patch: UpdateEventInput,
    ): Promise<EventWithStats | null> {
      const { data: existingRow, error: fetchError } = await client
        .from("events")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      throwIfPostgrestError(fetchError, "events.updateFetch");

      if (!existingRow) {
        return null;
      }

      const existing = mapEventRow(existingRow as DbEventRow);
      const nextEventType = patch.eventType ?? existing.eventType;
      const nextGroom =
        patch.groomName !== undefined
          ? normalizeText(patch.groomName)
          : existing.groomName;
      const nextBride =
        patch.brideName !== undefined
          ? normalizeText(patch.brideName)
          : existing.brideName;
      const rawTitle =
        patch.eventTitle !== undefined
          ? normalizeText(patch.eventTitle)
          : existing.eventTitle;

      const updatePayload = {
        event_type: nextEventType,
        groom_name: nextGroom,
        bride_name: nextBride,
        event_title: buildDefaultEventTitle(
          nextEventType,
          nextGroom,
          nextBride,
          rawTitle,
        ),
        hall_name:
          patch.hallName !== undefined
            ? normalizeText(patch.hallName)
            : existing.hallName,
        event_date:
          patch.eventDate !== undefined
            ? normalizeText(patch.eventDate)
            : existing.eventDate,
        event_time:
          patch.eventTime !== undefined
            ? normalizeText(patch.eventTime)
            : existing.eventTime,
        welcome_note:
          patch.welcomeNote !== undefined
            ? normalizeText(patch.welcomeNote)
            : existing.welcomeNote,
        design: mergeDesignConfig(existing.design, patch.design),
        updated_at: new Date().toISOString(),
      };

      const { data: updatedRow, error: updateError } = await client
        .from("events")
        .update(updatePayload)
        .eq("id", id)
        .select("*")
        .single();
      throwIfPostgrestError(updateError, "events.update");

      const stats = await fetchEventStats(id);
      return {
        ...mapEventRow(updatedRow as DbEventRow),
        stats,
      };
    },

    async deleteEvent(id: string): Promise<boolean> {
      const { data, error } = await client
        .from("events")
        .delete()
        .eq("id", id)
        .select("id");
      throwIfPostgrestError(error, "events.delete");
      return Array.isArray(data) && data.length > 0;
    },

    async listGuests(
      eventId: string,
      filter?: GuestListFilter,
    ): Promise<GuestRecord[]> {
      await ensureSeeded();

      const { data: guestRows, error: guestsError } = await client
        .from("guests")
        .select("*")
        .eq("event_id", eventId)
        .order("created_at", { ascending: false });
      throwIfPostgrestError(guestsError, "guests.list");

      const { data: scanRows, error: scansError } = await client
        .from("scan_logs")
        .select("id, event_id, guest_id, timestamp, outcome, note")
        .eq("event_id", eventId)
        .order("timestamp", { ascending: false })
        .limit(500);
      throwIfPostgrestError(scansError, "scan_logs.listByEvent");

      const historyByGuest = new Map<string, ScanLogEntry[]>();
      for (const scanRow of (scanRows ?? []) as DbScanLogRow[]) {
        const list = historyByGuest.get(scanRow.guest_id);
        if (list) {
          if (list.length < MAX_SCAN_HISTORY_PER_GUEST) {
            list.push(mapScanLogRow(scanRow));
          }
        } else {
          historyByGuest.set(scanRow.guest_id, [mapScanLogRow(scanRow)]);
        }
      }

      let items = ((guestRows ?? []) as DbGuestRow[]).map((row) =>
        mapGuestRow(row, historyByGuest.get(row.id) ?? []),
      );

      if (filter?.status === "checked_in") {
        items = items.filter((g) => g.checkedIn);
      } else if (filter?.status === "pending") {
        items = items.filter((g) => !g.checkedIn);
      }

      const cat = normalizeKey(filter?.category);
      if (cat && cat !== "all" && cat !== "الكل") {
        items = items.filter((g) => normalizeKey(g.category) === cat);
      }

      const search = normalizeKey(filter?.search);
      if (search) {
        items = items.filter((g) => {
          const haystack = [
            g.guestName,
            g.code,
            g.seatLocation,
            g.tableNumber,
            g.seatNumber,
            g.category,
            g.phone,
            g.notes,
          ]
            .join(" ")
            .toLowerCase();
          return haystack.includes(search);
        });
      }

      return items;
    },

    async getGuest(id: string): Promise<GuestRecord | null> {
      const { data: row, error } = await client
        .from("guests")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      throwIfPostgrestError(error, "guests.get");

      if (!row) {
        return null;
      }

      const history = await fetchScanHistoryForGuest(id);
      return mapGuestRow(row as DbGuestRow, history);
    },

    async createGuest(input: CreateGuestInput): Promise<CreateGuestResult> {
      const { data: eventRow, error: eventError } = await client
        .from("events")
        .select("id")
        .eq("id", input.eventId)
        .maybeSingle();
      throwIfPostgrestError(eventError, "events.existsForCreateGuest");

      if (!eventRow) {
        throw new Error("EVENT_NOT_FOUND");
      }

      const { data: siblingRows, error: siblingsError } = await client
        .from("guests")
        .select("id, event_id, guest_name, seat_location, table_number, seat_number, code")
        .eq("event_id", input.eventId);
      throwIfPostgrestError(siblingsError, "guests.siblingsForCreate");

      const existingComparable: SeatComparable[] = (
        (siblingRows ?? []) as Array<{
          id: string;
          event_id: string;
          guest_name: string;
          seat_location: string;
          table_number: string;
          seat_number: string;
          code: string;
        }>
      ).map((r) => ({
        id: r.id,
        eventId: r.event_id,
        guestName: r.guest_name,
        seatLocation: r.seat_location ?? "",
        tableNumber: r.table_number ?? "",
        seatNumber: r.seat_number ?? "",
      }));

      const existingCodes = new Set(
        ((siblingRows ?? []) as Array<{ code: string }>).map((r) =>
          r.code.toUpperCase(),
        ),
      );

      const guestName = normalizeText(input.guestName);
      const seatLocation = normalizeText(input.seatLocation);
      const tableNumber = normalizeText(input.tableNumber);
      const seatNumber = normalizeText(input.seatNumber);
      const category = normalizeText(input.category) || "عام";
      const phone = normalizeText(input.phone);
      const notes = normalizeText(input.notes);

      const conflict = findSeatConflict(
        existingComparable,
        input.eventId,
        seatLocation,
        tableNumber,
        seatNumber,
      );
      const seatWarning = conflict
        ? formatSeatWarning(conflict.guestName, tableNumber, seatNumber, seatLocation)
        : undefined;

      const secret = await getSecret();
      const now = new Date().toISOString();
      const guestId = crypto.randomUUID();

      let insertedRow: DbGuestRow | null = null;
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const code = allocateUniqueCode(existingCodes);
        const signature = signGuestToken(secret, input.eventId, guestId, code);

        const { data, error } = await client
          .from("guests")
          .insert({
            id: guestId,
            event_id: input.eventId,
            guest_name: guestName,
            seat_location: seatLocation,
            table_number: tableNumber,
            seat_number: seatNumber,
            category,
            phone,
            notes,
            code,
            signature,
            checked_in: false,
            checked_in_at: null,
            scan_count: 0,
            created_at: now,
            updated_at: now,
          })
          .select("*")
          .single();

        if (error && error.code === "23505" && attempt < 4) {
          continue;
        }
        throwIfPostgrestError(error, "guests.create");
        insertedRow = data as DbGuestRow;
        break;
      }

      if (!insertedRow) {
        throw new Error("تعذر حفظ بيانات الضيف");
      }

      return {
        guest: mapGuestRow(insertedRow, []),
        ...(seatWarning ? { seatWarning } : {}),
      };
    },

    async bulkCreateGuests(
      eventId: string,
      items: BulkGuestItemInput[],
    ): Promise<BulkCreateGuestsResult> {
      const { data: eventRow, error: eventError } = await client
        .from("events")
        .select("id")
        .eq("id", eventId)
        .maybeSingle();
      throwIfPostgrestError(eventError, "events.existsForBulkCreate");

      if (!eventRow) {
        throw new Error("EVENT_NOT_FOUND");
      }

      const { data: siblingRows, error: siblingsError } = await client
        .from("guests")
        .select("id, event_id, guest_name, seat_location, table_number, seat_number, code")
        .eq("event_id", eventId);
      throwIfPostgrestError(siblingsError, "guests.siblingsForBulk");

      const existingComparable: SeatComparable[] = (
        (siblingRows ?? []) as Array<{
          id: string;
          event_id: string;
          guest_name: string;
          seat_location: string;
          table_number: string;
          seat_number: string;
          code: string;
        }>
      ).map((r) => ({
        id: r.id,
        eventId: r.event_id,
        guestName: r.guest_name,
        seatLocation: r.seat_location ?? "",
        tableNumber: r.table_number ?? "",
        seatNumber: r.seat_number ?? "",
      }));

      const existingCodes = new Set(
        ((siblingRows ?? []) as Array<{ code: string }>).map((r) =>
          r.code.toUpperCase(),
        ),
      );

      const secret = await getSecret();
      const seatWarnings: string[] = [];
      const rowsToInsert: Array<Record<string, unknown>> = [];
      const baseTime = Date.now();

      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        const guestName = normalizeText(item.guestName);
        const seatLocation = normalizeText(item.seatLocation);
        const tableNumber = normalizeText(item.tableNumber);
        const seatNumber = normalizeText(item.seatNumber);
        const category = normalizeText(item.category) || "عام";
        const phone = normalizeText(item.phone);
        const notes = normalizeText(item.notes);

        const conflict = findSeatConflict(
          existingComparable,
          eventId,
          seatLocation,
          tableNumber,
          seatNumber,
        );
        if (conflict) {
          seatWarnings.push(
            `${guestName}: ${formatSeatWarning(conflict.guestName, tableNumber, seatNumber, seatLocation)}`,
          );
        }

        const timestamp = new Date(baseTime + i).toISOString();
        const guestId = crypto.randomUUID();
        const code = allocateUniqueCode(existingCodes);
        const signature = signGuestToken(secret, eventId, guestId, code);

        existingComparable.push({
          id: guestId,
          eventId,
          guestName,
          seatLocation,
          tableNumber,
          seatNumber,
        });

        rowsToInsert.push({
          id: guestId,
          event_id: eventId,
          guest_name: guestName,
          seat_location: seatLocation,
          table_number: tableNumber,
          seat_number: seatNumber,
          category,
          phone,
          notes,
          code,
          signature,
          checked_in: false,
          checked_in_at: null,
          scan_count: 0,
          created_at: timestamp,
          updated_at: timestamp,
        });
      }

      const { data: insertedRows, error: insertError } = await client
        .from("guests")
        .insert(rowsToInsert)
        .select("*");
      throwIfPostgrestError(insertError, "guests.bulkCreate");

      return {
        guests: ((insertedRows ?? []) as DbGuestRow[]).map((row) =>
          mapGuestRow(row, []),
        ),
        seatWarnings,
      };
    },

    async updateGuest(
      id: string,
      patch: UpdateGuestInput,
    ): Promise<CreateGuestResult | null> {
      const { data: existingRow, error: fetchError } = await client
        .from("guests")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      throwIfPostgrestError(fetchError, "guests.updateFetch");

      if (!existingRow) {
        return null;
      }

      const existing = existingRow as DbGuestRow;
      const nextSeatLocation =
        patch.seatLocation !== undefined
          ? normalizeText(patch.seatLocation)
          : existing.seat_location ?? "";
      const nextTableNumber =
        patch.tableNumber !== undefined
          ? normalizeText(patch.tableNumber)
          : existing.table_number ?? "";
      const nextSeatNumber =
        patch.seatNumber !== undefined
          ? normalizeText(patch.seatNumber)
          : existing.seat_number ?? "";

      const { data: siblingRows, error: siblingsError } = await client
        .from("guests")
        .select("id, event_id, guest_name, seat_location, table_number, seat_number")
        .eq("event_id", existing.event_id);
      throwIfPostgrestError(siblingsError, "guests.siblingsForUpdate");

      const existingComparable: SeatComparable[] = (
        (siblingRows ?? []) as Array<{
          id: string;
          event_id: string;
          guest_name: string;
          seat_location: string;
          table_number: string;
          seat_number: string;
        }>
      ).map((r) => ({
        id: r.id,
        eventId: r.event_id,
        guestName: r.guest_name,
        seatLocation: r.seat_location ?? "",
        tableNumber: r.table_number ?? "",
        seatNumber: r.seat_number ?? "",
      }));

      const conflict = findSeatConflict(
        existingComparable,
        existing.event_id,
        nextSeatLocation,
        nextTableNumber,
        nextSeatNumber,
        existing.id,
      );
      const seatWarning = conflict
        ? formatSeatWarning(
            conflict.guestName,
            nextTableNumber,
            nextSeatNumber,
            nextSeatLocation,
          )
        : undefined;

      const updatePayload = {
        guest_name:
          patch.guestName !== undefined
            ? normalizeText(patch.guestName)
            : existing.guest_name,
        seat_location: nextSeatLocation,
        table_number: nextTableNumber,
        seat_number: nextSeatNumber,
        category:
          patch.category !== undefined
            ? normalizeText(patch.category) || "عام"
            : existing.category || "عام",
        phone:
          patch.phone !== undefined
            ? normalizeText(patch.phone)
            : existing.phone ?? "",
        notes:
          patch.notes !== undefined
            ? normalizeText(patch.notes)
            : existing.notes ?? "",
        updated_at: new Date().toISOString(),
      };

      const { data: updatedRow, error: updateError } = await client
        .from("guests")
        .update(updatePayload)
        .eq("id", id)
        .select("*")
        .single();
      throwIfPostgrestError(updateError, "guests.update");

      const history = await fetchScanHistoryForGuest(id);
      return {
        guest: mapGuestRow(updatedRow as DbGuestRow, history),
        ...(seatWarning ? { seatWarning } : {}),
      };
    },

    async deleteGuest(id: string): Promise<boolean> {
      const { data, error } = await client
        .from("guests")
        .delete()
        .eq("id", id)
        .select("id");
      throwIfPostgrestError(error, "guests.delete");
      return Array.isArray(data) && data.length > 0;
    },

    async processCheckIn(input: CheckInInput): Promise<CheckInResult> {
      await ensureSeeded();

      const mode = input.mode ?? "checkin";
      const parsed = parseQrPayload(input.payload);

      if (!parsed.code) {
        return {
          status: "NOT_FOUND",
          verifiedOwner: false,
          message: "كود QR غير صالح أو لم يتم التعرف على رمز الدعوة",
        };
      }

      const targetCode = parsed.code.toUpperCase();
      const { data: guestRowRaw, error: guestError } = await client
        .from("guests")
        .select("*")
        .ilike("code", targetCode)
        .maybeSingle();
      throwIfPostgrestError(guestError, "guests.lookupForCheckin");

      if (!guestRowRaw) {
        return {
          status: "NOT_FOUND",
          verifiedOwner: false,
          message: "لم يتم العثور على دعوة مطابقة لهذا الكود",
        };
      }

      const guestRow = guestRowRaw as DbGuestRow;
      const { data: eventRowRaw, error: eventError } = await client
        .from("events")
        .select("*")
        .eq("id", guestRow.event_id)
        .maybeSingle();
      throwIfPostgrestError(eventError, "events.lookupForCheckin");

      const event = eventRowRaw ? mapEventRow(eventRowRaw as DbEventRow) : undefined;
      const secret = await getSecret();

      // Verify HMAC signature whenever present in payload
      if (parsed.sig !== null) {
        const validSig = verifyGuestSignature(
          secret,
          guestRow.event_id,
          guestRow.id,
          guestRow.code,
          parsed.sig,
        );
        if (!validSig) {
          const updatedGuestRow = await recordScanAttempt(
            guestRow,
            "invalid_signature",
            "محاولة مسح بتوقيع رقمي غير صالح أو متلاعب به",
          );
          const history = await fetchScanHistoryForGuest(guestRow.id);
          return {
            status: "INVALID_SIGNATURE",
            verifiedOwner: false,
            message: "تحذير: كود QR غير أصلي أو تم التلاعب به",
            guest: mapGuestRow(updatedGuestRow, history),
            event,
            checkedInAt: updatedGuestRow.checked_in_at,
            previousCheckInAt: updatedGuestRow.checked_in_at,
          };
        }
      }

      const crossEventSuffix =
        input.eventId && input.eventId !== guestRow.event_id && event
          ? ` (تابعة لمناسبة: ${event.eventTitle})`
          : "";

      // Verify-only mode: inspect without mutating unchecked guests
      if (mode === "verify_only") {
        if (guestRow.checked_in) {
          const previousCheckInAt = guestRow.checked_in_at;
          const updatedDuplicate = await recordScanAttempt(
            guestRow,
            "already_checked_in",
            "محاولة دخول مكررة — تم تسجيل الدخول مسبقاً",
          );
          const history = await fetchScanHistoryForGuest(guestRow.id);
          return {
            status: "ALREADY_CHECKED_IN",
            verifiedOwner: true,
            message: `تنبيه: تم تسجيل دخول "${guestRow.guest_name}" مسبقاً ولا يمكن استخدام الدعوة مرة أخرى${crossEventSuffix}`,
            guest: mapGuestRow(updatedDuplicate, history),
            event,
            checkedInAt: updatedDuplicate.checked_in_at,
            previousCheckInAt,
          };
        }

        const history = await fetchScanHistoryForGuest(guestRow.id);
        return {
          status: "VERIFIED_NOT_CHECKED_IN",
          verifiedOwner: true,
          message: `دعوة أصلية ومعتمدة للضيف "${guestRow.guest_name}" — لم يسجل الدخول بعد${crossEventSuffix}`,
          guest: mapGuestRow(guestRow, history),
          event,
          checkedInAt: null,
          previousCheckInAt: null,
        };
      }

      // Check-in mode: atomic Postgres transition via RPC (race-free under concurrent scans)
      const entryNote = parsed.sig
        ? "تم التحقق من التوقيع الرقمي وتسجيل الدخول بنجاح"
        : "تم التحقق من الكود المسجل وتسجيل الدخول بنجاح";

      const { data: rpcRaw, error: rpcError } = await client.rpc(
        "atomic_checkin_guest",
        {
          p_guest_id: guestRow.id,
          p_note: entryNote,
        },
      );

      let checkedInNow = false;
      let finalGuestRow: DbGuestRow;
      let previousCheckInAt: string | null = null;

      if (!rpcError && rpcRaw) {
        const rpcResult = rpcRaw as AtomicCheckInRpcPayload;
        if (rpcResult.found === false || !rpcResult.guest) {
          return {
            status: "NOT_FOUND",
            verifiedOwner: false,
            message: "لم يتم العثور على دعوة مطابقة لهذا الكود",
          };
        }
        checkedInNow = Boolean(rpcResult.checked_in_now);
        finalGuestRow = rpcResult.guest;
        previousCheckInAt = rpcResult.previous_checked_in_at ?? null;
      } else if (rpcError && !isMissingRpcFunctionError(rpcError)) {
        throwIfPostgrestError(rpcError, "rpc.atomic_checkin_guest");
        // Unreachable after throw
        finalGuestRow = guestRow;
      } else {
        const fallback = await atomicCheckInFallback(guestRow, entryNote);
        checkedInNow = fallback.checkedInNow;
        finalGuestRow = fallback.guest;
        previousCheckInAt = fallback.previousCheckInAt;
      }

      const history = await fetchScanHistoryForGuest(finalGuestRow.id);
      const mappedGuest = mapGuestRow(finalGuestRow, history);

      if (!checkedInNow) {
        const prevTime = previousCheckInAt ?? mappedGuest.checkedInAt;
        return {
          status: "ALREADY_CHECKED_IN",
          verifiedOwner: true,
          message: `تنبيه: تم تسجيل دخول "${mappedGuest.guestName}" مسبقاً ولا يمكن استخدام الدعوة مرة أخرى${crossEventSuffix}`,
          guest: mappedGuest,
          event,
          checkedInAt: mappedGuest.checkedInAt,
          previousCheckInAt: prevTime,
        };
      }

      return {
        status: "SUCCESS_CHECKED_IN",
        verifiedOwner: true,
        message: `أهلاً وسهلاً! تم تأكيد دعوة "${mappedGuest.guestName}" وتسجيل الدخول بنجاح${crossEventSuffix}`,
        guest: mappedGuest,
        event,
        checkedInAt: mappedGuest.checkedInAt,
        previousCheckInAt: null,
      };
    },

    async undoCheckIn(guestId: string): Promise<GuestRecord | null> {
      const undoNote = "تم إلغاء تسجيل الدخول من قبل المنظم";
      const { data: rpcRaw, error: rpcError } = await client.rpc(
        "undo_guest_checkin",
        {
          p_guest_id: guestId,
          p_note: undoNote,
        },
      );

      let updatedRow: DbGuestRow | null = null;

      if (!rpcError) {
        updatedRow = (rpcRaw as DbGuestRow | null) ?? null;
      } else if (!isMissingRpcFunctionError(rpcError)) {
        throwIfPostgrestError(rpcError, "rpc.undo_guest_checkin");
      } else {
        const now = new Date().toISOString();
        const { data: directUpdated, error: updateError } = await client
          .from("guests")
          .update({
            checked_in: false,
            checked_in_at: null,
            updated_at: now,
          })
          .eq("id", guestId)
          .select("*")
          .maybeSingle();
        throwIfPostgrestError(updateError, "guests.undoFallback");

        if (directUpdated) {
          updatedRow = directUpdated as DbGuestRow;
          const { error: logError } = await client.from("scan_logs").insert({
            id: crypto.randomUUID(),
            event_id: updatedRow.event_id,
            guest_id: updatedRow.id,
            timestamp: now,
            outcome: "undo_checkin",
            note: undoNote,
          });
          throwIfPostgrestError(logError, "scan_logs.undoFallback");
        }
      }

      if (!updatedRow) {
        return null;
      }

      const history = await fetchScanHistoryForGuest(guestId);
      return mapGuestRow(updatedRow, history);
    },

    async lookupPass(code: string, sig?: string): Promise<PassLookupResult | null> {
      await ensureSeeded();

      const parsed = parseQrPayload(code);
      const normalizedCode = (parsed.code ?? code).trim().toUpperCase();
      if (!normalizedCode) {
        return null;
      }

      const { data: guestRowRaw, error: guestError } = await client
        .from("guests")
        .select("*")
        .ilike("code", normalizedCode)
        .maybeSingle();
      throwIfPostgrestError(guestError, "guests.lookupPass");

      if (!guestRowRaw) {
        return null;
      }

      const guestRow = guestRowRaw as DbGuestRow;
      const { data: eventRowRaw, error: eventError } = await client
        .from("events")
        .select("*")
        .eq("id", guestRow.event_id)
        .maybeSingle();
      throwIfPostgrestError(eventError, "events.lookupPass");

      if (!eventRowRaw) {
        return null;
      }

      const effectiveSig =
        typeof sig === "string" && sig.trim().length > 0
          ? sig.trim()
          : parsed.sig;
      const signatureProvided = Boolean(effectiveSig);
      let signatureValid = false;

      if (effectiveSig) {
        const secret = await getSecret();
        signatureValid = verifyGuestSignature(
          secret,
          guestRow.event_id,
          guestRow.id,
          guestRow.code,
          effectiveSig,
        );
      }

      const history = await fetchScanHistoryForGuest(guestRow.id);
      const safeGuest = mapGuestRow(guestRow, history);
      if (!signatureValid) {
        safeGuest.signature = "";
      }

      return {
        guest: safeGuest,
        event: mapEventRow(eventRowRaw as DbEventRow),
        signatureProvided,
        signatureValid,
        verifiedOwner: signatureValid,
      };
    },

    async getRecentScans(
      eventId?: string,
      limit = 30,
    ): Promise<RecentScanItem[]> {
      await ensureSeeded();

      const boundedLimit = Math.max(1, Math.min(200, Math.floor(limit) || 30));
      let query = client
        .from("scan_logs")
        .select("id, event_id, guest_id, timestamp, outcome, note")
        .order("timestamp", { ascending: false })
        .limit(boundedLimit);

      if (eventId) {
        query = query.eq("event_id", eventId);
      }

      const { data: logRows, error: logsError } = await query;
      throwIfPostgrestError(logsError, "scan_logs.recent");

      const logs = (logRows ?? []) as DbScanLogRow[];
      if (logs.length === 0) {
        return [];
      }

      const uniqueGuestIds = Array.from(new Set(logs.map((l) => l.guest_id)));
      const { data: guestRows, error: guestsError } = await client
        .from("guests")
        .select("id, guest_name, seat_location, table_number, seat_number, code")
        .in("id", uniqueGuestIds);
      throwIfPostgrestError(guestsError, "guests.recentScansJoin");

      const guestMap = new Map<
        string,
        {
          guestName: string;
          seatDisplay: string;
          code: string;
        }
      >();

      for (const row of (guestRows ?? []) as Array<{
        id: string;
        guest_name: string;
        seat_location: string;
        table_number: string;
        seat_number: string;
        code: string;
      }>) {
        guestMap.set(row.id, {
          guestName: row.guest_name,
          seatDisplay: formatSeatDisplay(
            row.table_number ?? "",
            row.seat_number ?? "",
            row.seat_location ?? "",
          ),
          code: row.code,
        });
      }

      return logs.map((row) => {
        const mapped = mapScanLogRow(row);
        const guestInfo = guestMap.get(row.guest_id);
        return {
          id: mapped.id,
          timestamp: mapped.timestamp,
          outcome: mapped.outcome,
          note: mapped.note,
          guestId: row.guest_id,
          guestName: guestInfo?.guestName ?? "ضيف",
          seatLocation: guestInfo?.seatDisplay ?? "مقعد مفتوح",
          code: guestInfo?.code ?? "",
        };
      });
    },
  };
}
