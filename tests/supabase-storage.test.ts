import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { SupabaseClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  buildCompactQrPayload,
  buildGuestPassUrl,
} from "@/lib/qr-payload";
import { generateSecretKey } from "@/lib/qr-token";
import {
  createDualStorage,
  createStorage,
  isSupabaseSchemaNotReadyError,
  SupabaseSchemaNotReadyError,
} from "@/lib/storage";
import { createSupabaseStorage } from "@/lib/supabase-storage";
import { createClient as createBrowserClient } from "@/utils/supabase/client";
import {
  createClient as createMiddlewareClient,
  updateSession,
} from "@/utils/supabase/middleware";
import {
  createClient as createServerClientHelper,
  createDbClient,
  getSupabaseConfig,
} from "@/utils/supabase/server";

type Row = Record<string, unknown>;

interface MockTables {
  events: Row[];
  guests: Row[];
  scan_logs: Row[];
}

type TableName = keyof MockTables;

interface PostgrestError {
  code: string;
  message: string;
}

/**
 * Lightweight, faithful in-memory SupabaseClient mock supporting table queries
 * and our three atomic PostgreSQL RPC functions (`atomic_checkin_guest`,
 * `record_guest_scan_attempt`, `undo_guest_checkin`).
 */
function createMockSupabaseClient(options?: {
  schemaError?: PostgrestError | null;
}) {
  const tables: MockTables = {
    events: [],
    guests: [],
    scan_logs: [],
  };

  let schemaError: PostgrestError | null = options?.schemaError ?? null;

  function matchesFilters(
    row: Row,
    filters: Array<(r: Row) => boolean>,
  ): boolean {
    return filters.every((fn) => fn(row));
  }

  function buildQuery(tableName: TableName) {
    let op: "select" | "insert" | "update" | "delete" = "select";
    let payload: unknown = null;
    let wantSingle: "none" | "single" | "maybeSingle" = "none";
    let orderBy: { col: string; ascending: boolean } | null = null;
    let limitCount: number | null = null;
    const filters: Array<(r: Row) => boolean> = [];

    function execute(): { data: unknown; error: PostgrestError | null } {
      if (schemaError) {
        return { data: null, error: schemaError };
      }

      const list = tables[tableName];

      if (op === "insert") {
        const incoming = Array.isArray(payload) ? payload : [payload];
        const inserted: Row[] = [];
        for (const item of incoming) {
          const clone = structuredClone(item as Row);
          if (
            tableName === "events" &&
            list.some((existing) => existing.id === clone.id)
          ) {
            return {
              data: null,
              error: { code: "23505", message: "duplicate key value violates unique constraint" },
            };
          }
          if (
            tableName === "guests" &&
            list.some(
              (existing) =>
                String(existing.code).toUpperCase() ===
                String(clone.code).toUpperCase(),
            )
          ) {
            return {
              data: null,
              error: { code: "23505", message: "duplicate key value violates unique constraint" },
            };
          }
          list.push(clone);
          inserted.push(structuredClone(clone));
        }

        if (wantSingle === "single") {
          return { data: inserted[0] ?? null, error: null };
        }
        if (wantSingle === "maybeSingle") {
          return { data: inserted[0] ?? null, error: null };
        }
        return { data: inserted, error: null };
      }

      if (op === "update") {
        const patch = payload as Row;
        const updated: Row[] = [];
        for (let i = 0; i < list.length; i += 1) {
          if (matchesFilters(list[i], filters)) {
            list[i] = { ...list[i], ...structuredClone(patch) };
            updated.push(structuredClone(list[i]));
          }
        }
        if (wantSingle === "single") {
          return updated[0]
            ? { data: updated[0], error: null }
            : { data: null, error: { code: "PGRST116", message: "No rows found" } };
        }
        if (wantSingle === "maybeSingle") {
          return { data: updated[0] ?? null, error: null };
        }
        return { data: updated, error: null };
      }

      if (op === "delete") {
        const deleted: Row[] = [];
        for (let i = list.length - 1; i >= 0; i -= 1) {
          if (matchesFilters(list[i], filters)) {
            const [removed] = list.splice(i, 1);
            deleted.push(structuredClone(removed));
            // Simulate ON DELETE CASCADE
            if (tableName === "events") {
              tables.guests = tables.guests.filter((g) => g.event_id !== removed.id);
              tables.scan_logs = tables.scan_logs.filter((s) => s.event_id !== removed.id);
            }
            if (tableName === "guests") {
              tables.scan_logs = tables.scan_logs.filter((s) => s.guest_id !== removed.id);
            }
          }
        }
        return { data: deleted, error: null };
      }

      // SELECT
      let rows = list.filter((r) => matchesFilters(r, filters)).map((r) => structuredClone(r));
      if (orderBy) {
        const { col, ascending } = orderBy;
        rows.sort((a, b) => {
          const av = String(a[col] ?? "");
          const bv = String(b[col] ?? "");
          return ascending ? av.localeCompare(bv) : bv.localeCompare(av);
        });
      }
      if (limitCount !== null) {
        rows = rows.slice(0, limitCount);
      }

      if (wantSingle === "single") {
        return rows[0]
          ? { data: rows[0], error: null }
          : { data: null, error: { code: "PGRST116", message: "No rows found" } };
      }
      if (wantSingle === "maybeSingle") {
        return { data: rows[0] ?? null, error: null };
      }
      return { data: rows, error: null };
    }

    const builder = {
      select() {
        return builder;
      },
      insert(rows: unknown) {
        op = "insert";
        payload = rows;
        return builder;
      },
      update(patch: unknown) {
        op = "update";
        payload = patch;
        return builder;
      },
      delete() {
        op = "delete";
        return builder;
      },
      eq(col: string, val: unknown) {
        filters.push((r) => r[col] === val);
        return builder;
      },
      ilike(col: string, val: string) {
        const lower = val.toLowerCase();
        filters.push((r) => String(r[col] ?? "").toLowerCase() === lower);
        return builder;
      },
      in(col: string, vals: unknown[]) {
        const set = new Set(vals);
        filters.push((r) => set.has(r[col]));
        return builder;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        orderBy = { col, ascending: opts?.ascending ?? true };
        return builder;
      },
      limit(n: number) {
        limitCount = n;
        return builder;
      },
      single() {
        wantSingle = "single";
        return Promise.resolve(execute());
      },
      maybeSingle() {
        wantSingle = "maybeSingle";
        return Promise.resolve(execute());
      },
      then(
        onFulfilled: (val: { data: unknown; error: PostgrestError | null }) => unknown,
        onRejected?: (reason: unknown) => unknown,
      ) {
        return Promise.resolve(execute()).then(onFulfilled, onRejected);
      },
    };

    return builder;
  }

  const client = {
    from(table: TableName) {
      return buildQuery(table);
    },
    async rpc(fnName: string, args: Record<string, unknown>) {
      if (schemaError) {
        return { data: null, error: schemaError };
      }
      const now = new Date().toISOString();

      if (fnName === "atomic_checkin_guest") {
        const guestId = String(args.p_guest_id);
        const note = String(args.p_note ?? "تم تأكيد الدخول عند البوابة");
        const guest = tables.guests.find((g) => g.id === guestId);
        if (!guest) {
          return {
            data: { found: false, checked_in_now: false, guest: null, previous_checked_in_at: null },
            error: null,
          };
        }

        if (guest.checked_in === false) {
          guest.checked_in = true;
          guest.checked_in_at = now;
          guest.scan_count = Number(guest.scan_count ?? 0) + 1;
          guest.updated_at = now;
          tables.scan_logs.push({
            id: crypto.randomUUID(),
            event_id: guest.event_id,
            guest_id: guest.id,
            timestamp: now,
            outcome: "verified_entry",
            note,
          });
          return {
            data: {
              found: true,
              checked_in_now: true,
              guest: structuredClone(guest),
              previous_checked_in_at: null,
            },
            error: null,
          };
        }

        const prev = (guest.checked_in_at as string | null) ?? null;
        guest.scan_count = Number(guest.scan_count ?? 0) + 1;
        guest.updated_at = now;
        tables.scan_logs.push({
          id: crypto.randomUUID(),
          event_id: guest.event_id,
          guest_id: guest.id,
          timestamp: now,
          outcome: "already_checked_in",
          note: "محاولة دخول مكررة — تم تسجيل الدخول مسبقاً",
        });
        return {
          data: {
            found: true,
            checked_in_now: false,
            guest: structuredClone(guest),
            previous_checked_in_at: prev,
          },
          error: null,
        };
      }

      if (fnName === "record_guest_scan_attempt") {
        const guestId = String(args.p_guest_id);
        const outcome = String(args.p_outcome);
        const note = String(args.p_note ?? "");
        const guest = tables.guests.find((g) => g.id === guestId);
        if (!guest) {
          return { data: null, error: null };
        }
        guest.scan_count = Number(guest.scan_count ?? 0) + 1;
        guest.updated_at = now;
        tables.scan_logs.push({
          id: crypto.randomUUID(),
          event_id: guest.event_id,
          guest_id: guest.id,
          timestamp: now,
          outcome,
          note,
        });
        return { data: structuredClone(guest), error: null };
      }

      if (fnName === "undo_guest_checkin") {
        const guestId = String(args.p_guest_id);
        const note = String(args.p_note ?? "تم إلغاء تسجيل الدخول من لوحة التحكم");
        const guest = tables.guests.find((g) => g.id === guestId);
        if (!guest) {
          return { data: null, error: null };
        }
        guest.checked_in = false;
        guest.checked_in_at = null;
        guest.updated_at = now;
        tables.scan_logs.push({
          id: crypto.randomUUID(),
          event_id: guest.event_id,
          guest_id: guest.id,
          timestamp: now,
          outcome: "undo_checkin",
          note,
        });
        return { data: structuredClone(guest), error: null };
      }

      return {
        data: null,
        error: { code: "PGRST202", message: `Could not find the function public.${fnName}` },
      };
    },
  };

  return {
    client: client as unknown as SupabaseClient,
    tables,
    setSchemaError(err: PostgrestError | null) {
      schemaError = err;
    },
  };
}

const tempDirs: string[] = [];
const originalUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const originalPubKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const originalAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

afterEach(async () => {
  if (originalUrl === undefined) {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  } else {
    process.env.NEXT_PUBLIC_SUPABASE_URL = originalUrl;
  }
  if (originalPubKey === undefined) {
    delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  } else {
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = originalPubKey;
  }
  if (originalAnonKey === undefined) {
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  } else {
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = originalAnonKey;
  }

  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
});

describe("src/utils/supabase helpers", () => {
  it("exports client, server, and middleware helpers cleanly with env guards", async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    expect(getSupabaseConfig()).toBeNull();
    expect(createDbClient()).toBeNull();
    expect(() => createBrowserClient()).toThrow(/Missing NEXT_PUBLIC_SUPABASE_URL/);

    // Middleware gracefully passes through when env vars are missing
    const req = new NextRequest("http://localhost:3000/");
    const passThroughRes = await updateSession(req);
    expect(passThroughRes.status).toBe(200);
    expect(createMiddlewareClient).toBe(updateSession);

    // Configured env vars instantiate browser, server, and DB clients
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example-ref.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test_key";

    expect(getSupabaseConfig()).toEqual({
      url: "https://example-ref.supabase.co",
      key: "sb_publishable_test_key",
    });

    const dbClient = createDbClient();
    expect(dbClient).not.toBeNull();
    expect(typeof dbClient?.from).toBe("function");

    const browserClient = createBrowserClient();
    expect(typeof browserClient.from).toBe("function");

    const fakeCookieStore = {
      getAll: () => [],
      set: vi.fn(),
    } as unknown as Parameters<typeof createServerClientHelper>[0];
    const serverClient = createServerClientHelper(fakeCookieStore);
    expect(typeof serverClient.from).toBe("function");
  });
});

describe("supabase-storage adapter", () => {
  it("auto-seeds Arabic wedding + 4 guests on empty DB and supports full Event & Guest CRUD", async () => {
    const mock = createMockSupabaseClient();
    const secret = generateSecretKey();
    const store = createSupabaseStorage({
      client: mock.client,
      getSecret: async () => secret,
    });

    const events = await store.listEvents();
    expect(events).toHaveLength(1);
    expect(events[0].groomName).toBe("أحمد محمود");
    expect(events[0].brideName).toBe("سارة عبدالله");
    expect(events[0].hallName).toBe("قاعة الماسة الملكية");
    expect(events[0].stats).toEqual({
      totalGuests: 4,
      checkedInCount: 1,
      pendingCount: 3,
      attendanceRate: 25,
    });

    // Event CRUD
    const created = await store.createEvent({
      eventType: "party",
      eventTitle: "حفلة تكريم",
      hallName: "قاعة الأوبرا",
      design: { accentColor: "#F59E0B" },
    });
    expect(created.design.templateId).toBe("festive-party");
    expect(created.design.accentColor).toBe("#F59E0B");

    const updated = await store.updateEvent(created.id, {
      hallName: "قاعة الأوبرا الكبرى",
      design: { qrDotStyle: "dots" },
    });
    expect(updated?.hallName).toBe("قاعة الأوبرا الكبرى");
    expect(updated?.design.accentColor).toBe("#F59E0B");
    expect(updated?.design.qrDotStyle).toBe("dots");

    // Single + duplicate seat warning + Bulk guests
    const firstGuest = await store.createGuest({
      eventId: created.id,
      guestName: "عمر حسن",
      tableNumber: "3",
      seatNumber: "A1",
      category: "VIP",
    });
    expect(firstGuest.seatWarning).toBeUndefined();

    const dupGuest = await store.createGuest({
      eventId: created.id,
      guestName: "رامي نبيل",
      tableNumber: "3",
      seatNumber: "A1",
      category: "عام",
    });
    expect(dupGuest.seatWarning).toContain("عمر حسن");

    const bulk = await store.bulkCreateGuests(created.id, [
      { guestName: "ندى فؤاد", tableNumber: "4", seatNumber: "B1" },
      { guestName: "سلمى فؤاد", tableNumber: "4", seatNumber: "B1" },
    ]);
    expect(bulk.guests).toHaveLength(2);
    expect(bulk.seatWarnings).toHaveLength(1);
    expect(bulk.seatWarnings[0]).toContain("ندى فؤاد");

    const vipList = await store.listGuests(created.id, { category: "VIP" });
    expect(vipList).toHaveLength(1);
    expect(vipList[0].guestName).toBe("عمر حسن");

    const deleted = await store.deleteEvent(created.id);
    expect(deleted).toBe(true);
    expect(await store.getEvent(created.id)).toBeNull();
    expect(await store.getGuest(firstGuest.guest.id)).toBeNull();
  });

  it("handles full HMAC check-in lifecycle, atomic concurrent RPC, undoCheckIn, and lookupPass", async () => {
    const mock = createMockSupabaseClient();
    const secret = generateSecretKey();
    const store = createSupabaseStorage({
      client: mock.client,
      getSecret: async () => secret,
    });

    const [event] = await store.listEvents();
    const { guest } = await store.createGuest({
      eventId: event.id,
      guestName: "زياد الشافعي",
      seatLocation: "القسم الملكي",
      tableNumber: "8",
      seatNumber: "A2",
    });

    const signedUrl = buildGuestPassUrl(
      "https://dawati.local",
      guest.code,
      guest.signature,
    );

    // 1. Verify-only does not check in
    const verifyOnly = await store.processCheckIn({
      payload: signedUrl,
      mode: "verify_only",
    });
    expect(verifyOnly.status).toBe("VERIFIED_NOT_CHECKED_IN");
    expect(verifyOnly.verifiedOwner).toBe(true);
    expect((await store.getGuest(guest.id))?.checkedIn).toBe(false);

    // 2. Tampered signature rejected & logged
    const tampered = await store.processCheckIn({
      payload: buildGuestPassUrl("https://dawati.local", guest.code, "0000000000000000"),
      mode: "checkin",
    });
    expect(tampered.status).toBe("INVALID_SIGNATURE");
    expect(tampered.verifiedOwner).toBe(false);
    expect((await store.getGuest(guest.id))?.checkedIn).toBe(false);

    // 3. Unknown code -> NOT_FOUND
    const unknown = await store.processCheckIn({
      payload: "DW-ZZZZ-9999",
      mode: "checkin",
    });
    expect(unknown.status).toBe("NOT_FOUND");
    expect(unknown.verifiedOwner).toBe(false);

    // 4. Concurrent 10x check-in via atomic RPC -> exactly 1 SUCCESS, 9 ALREADY_CHECKED_IN
    const compact = buildCompactQrPayload(guest.code, guest.signature);
    const concurrentResults = await Promise.all(
      Array.from({ length: 10 }, () =>
        store.processCheckIn({ payload: compact, mode: "checkin" }),
      ),
    );
    const succeeded = concurrentResults.filter(
      (r) => r.status === "SUCCESS_CHECKED_IN",
    );
    const duplicates = concurrentResults.filter(
      (r) => r.status === "ALREADY_CHECKED_IN",
    );
    expect(succeeded).toHaveLength(1);
    expect(duplicates).toHaveLength(9);
    expect(duplicates[0].previousCheckInAt).toBe(succeeded[0].checkedInAt);

    // 5. Undo check-in -> allows clean re-check-in
    const undone = await store.undoCheckIn(guest.id);
    expect(undone?.checkedIn).toBe(false);
    expect(undone?.checkedInAt).toBeNull();

    const reChecked = await store.processCheckIn({
      payload: guest.code,
      mode: "checkin",
    });
    expect(reChecked.status).toBe("SUCCESS_CHECKED_IN");

    // 6. Pass lookup masks signature unless caller presents valid signature
    const passNoSig = await store.lookupPass(guest.code);
    expect(passNoSig?.signatureProvided).toBe(false);
    expect(passNoSig?.signatureValid).toBe(false);
    expect(passNoSig?.guest.signature).toBe("");

    const passBadSig = await store.lookupPass(guest.code, "deadbeefdeadbeef");
    expect(passBadSig?.signatureProvided).toBe(true);
    expect(passBadSig?.signatureValid).toBe(false);
    expect(passBadSig?.guest.signature).toBe("");

    const passValid = await store.lookupPass(guest.code, guest.signature);
    expect(passValid?.signatureProvided).toBe(true);
    expect(passValid?.signatureValid).toBe(true);
    expect(passValid?.verifiedOwner).toBe(true);
    expect(passValid?.guest.signature).toBe(guest.signature);

    // 7. Recent scans enriched with seat display
    const recentScans = await store.getRecentScans(event.id, 30);
    const guestEntries = recentScans.filter((s) => s.guestId === guest.id);
    expect(guestEntries.length).toBeGreaterThanOrEqual(4);
    expect(guestEntries[0].seatLocation).toContain("طاولة 8");
  });
});

describe("SupabaseSchemaNotReadyError & automatic local fallback router", () => {
  it("recognizes PostgREST & Postgres missing-table errors accurately", () => {
    expect(
      isSupabaseSchemaNotReadyError(new SupabaseSchemaNotReadyError("missing", "PGRST205")),
    ).toBe(true);
    expect(
      isSupabaseSchemaNotReadyError({
        code: "PGRST205",
        message: "Could not find the table 'public.events' in the schema cache",
      }),
    ).toBe(true);
    expect(
      isSupabaseSchemaNotReadyError({
        code: "42P01",
        message: 'relation "public.events" does not exist',
      }),
    ).toBe(true);
    expect(
      isSupabaseSchemaNotReadyError({
        code: "PGRST202",
        message: "Could not find the function public.atomic_checkin_guest",
      }),
    ).toBe(true);
    expect(isSupabaseSchemaNotReadyError(new Error("EVENT_NOT_FOUND"))).toBe(false);
  });

  it("transparently falls back to local JSON storage on missing tables, caches TTL, and auto-recovers live when tables appear", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "dawati-dual-test-"));
    tempDirs.push(dir);

    const localStore = createStorage(
      path.join(dir, "db.json"),
      path.join(dir, "secret.key"),
    );

    const mock = createMockSupabaseClient({
      schemaError: {
        code: "PGRST205",
        message: "Could not find the table 'public.events' in the schema cache",
      },
    });
    const secret = generateSecretKey();
    const supabaseStore = createSupabaseStorage({
      client: mock.client,
      getSecret: async () => secret,
    });

    let currentNow = 1_000_000;
    const warnings: string[] = [];

    const dual = createDualStorage({
      supabaseStorage: supabaseStore,
      localStorage: localStore,
      supabaseConfigured: true,
      projectHost: "yxtrcklufqhiluzefqwu.supabase.co",
      fallbackTtlMs: 15_000,
      now: () => currentNow,
      onFallbackWarn: (msg) => warnings.push(msg),
    });

    // 1. Initial call hits missing table -> logs warning ONCE & returns local seeded event cleanly
    const localEvents = await dual.listEvents();
    expect(localEvents).toHaveLength(1);
    expect(warnings).toHaveLength(1);

    // 2. Status reflects local_fallback while tables are missing
    const statusBefore = await dual.getStatus();
    expect(statusBefore.mode).toBe("local_fallback");
    expect(statusBefore.supabaseConfigured).toBe(true);
    expect(statusBefore.tablesReady).toBe(false);
    expect(statusBefore.projectHost).toBe("yxtrcklufqhiluzefqwu.supabase.co");

    // 3. Subsequent calls within 15s TTL route directly to local without re-warning
    await dual.listEvents();
    expect(warnings).toHaveLength(1);

    // 4. User applies SQL migration -> clear schema error and advance clock past 15s TTL
    mock.setSchemaError(null);
    currentNow += 16_000;

    // 5. Status & operations automatically switch live to Supabase with ZERO restart!
    const statusAfter = await dual.getStatus();
    expect(statusAfter.mode).toBe("supabase");
    expect(statusAfter.supabaseConfigured).toBe(true);
    expect(statusAfter.tablesReady).toBe(true);

    const createdInSupabase = await dual.createEvent({
      eventType: "wedding",
      groomName: "أنس",
      brideName: "ميار",
      hallName: "قاعة الفيروز",
    });
    expect(mock.tables.events.some((e) => e.id === createdInSupabase.id)).toBe(true);
  });
});
