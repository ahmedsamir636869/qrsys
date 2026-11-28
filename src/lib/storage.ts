import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { createDbClient, getSupabaseConfig } from "@/utils/supabase/server";

import { getDefaultDesign, mergeDesignConfig } from "./default-design";
import { formatSeatDisplay, parseQrPayload } from "./qr-payload";
import {
  generateGuestCode,
  generateSecretKey,
  signGuestToken,
  verifyGuestSignature,
} from "./qr-token";
import {
  buildDefaultEventTitle,
  computeEventStatsFromFlags,
  createSupabaseStorage,
  findSeatConflict,
  formatSeatWarning,
  isSupabaseSchemaNotReadyError,
  type StorageApi,
  type StorageStatus,
  type SupabaseStorageInstance,
} from "./supabase-storage";
import type {
  BulkCreateGuestsResult,
  BulkGuestItemInput,
  CheckInInput,
  CheckInResult,
  CreateEventInput,
  CreateGuestInput,
  CreateGuestResult,
  EventRecord,
  EventStats,
  EventWithStats,
  GuestListFilter,
  GuestRecord,
  PassLookupResult,
  RecentScanItem,
  ScanLogEntry,
  UpdateEventInput,
  UpdateGuestInput,
} from "./types";

export {
  SupabaseSchemaNotReadyError,
  isSupabaseSchemaNotReadyError,
  type StorageApi,
  type StorageStatus,
} from "./supabase-storage";

interface DatabaseSchema {
  version: number;
  events: EventRecord[];
  guests: GuestRecord[];
}

export const SUPABASE_MIGRATION_PATH =
  "supabase/migrations/20261128000001_qr_system_schema.sql";

const RETRYABLE_FS_CODES = new Set(["EPERM", "EBUSY", "EACCES", "ENFILE", "EMFILE"]);
const RENAME_RETRY_DELAYS_MS = [25, 50, 100, 150, 250, 400];
const READ_RETRY_DELAYS_MS = [20, 40, 80, 150];
const MAX_SCAN_HISTORY_PER_GUEST = 50;
const DEFAULT_FALLBACK_CACHE_MS = 15_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function getErrnoCode(err: unknown): string | undefined {
  if (err && typeof err === "object" && "code" in err) {
    const code = (err as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

function cloneData<T>(value: T): T {
  return structuredClone(value);
}

function normalizeText(value: string | undefined): string {
  return (value ?? "").trim();
}

function normalizeKey(value: string | undefined): string {
  return (value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function computeEventStats(guests: GuestRecord[]): EventStats {
  return computeEventStatsFromFlags(guests.map((g) => g.checkedIn));
}

function isValidDatabase(value: unknown): value is DatabaseSchema {
  if (!value || typeof value !== "object") {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return Array.isArray(candidate.events) && Array.isArray(candidate.guests);
}

async function readTextWithRetry(filePath: string): Promise<string> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= READ_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      return await fs.readFile(filePath, "utf8");
    } catch (err) {
      lastError = err;
      const code = getErrnoCode(err);
      if (
        !code ||
        !RETRYABLE_FS_CODES.has(code) ||
        attempt === READ_RETRY_DELAYS_MS.length
      ) {
        throw err;
      }
      await sleep(READ_RETRY_DELAYS_MS[attempt]);
    }
  }
  throw lastError;
}

/**
 * Windows/OneDrive-safe atomic write:
 * 1. Write to a unique temp file in the same directory.
 * 2. Rename temp -> target with retry backoff on EPERM/EBUSY/EACCES.
 * 3. If OneDrive/AV keeps the target handle locked against rename, safely fallback to direct write with retries.
 * 4. Keep a `.bak` copy for automatic crash/corruption recovery.
 */
async function writeFileAtomicSafe(
  targetPath: string,
  content: string,
  options?: { maintainBackup?: boolean; mode?: number },
): Promise<void> {
  const dir = path.dirname(targetPath);
  await fs.mkdir(dir, { recursive: true });

  const uniqueSuffix = `${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString("hex")}`;
  const tempPath = `${targetPath}.${uniqueSuffix}.tmp`;

  try {
    await fs.writeFile(tempPath, content, {
      encoding: "utf8",
      mode: options?.mode,
    });

    let renamed = false;
    let lastRenameError: unknown;

    for (let attempt = 0; attempt <= RENAME_RETRY_DELAYS_MS.length; attempt += 1) {
      try {
        await fs.rename(tempPath, targetPath);
        renamed = true;
        break;
      } catch (err) {
        lastRenameError = err;
        const code = getErrnoCode(err);
        if (!code || !RETRYABLE_FS_CODES.has(code)) {
          throw err;
        }
        if (attempt < RENAME_RETRY_DELAYS_MS.length) {
          await sleep(RENAME_RETRY_DELAYS_MS[attempt]);
        }
      }
    }

    if (!renamed) {
      let fallbackWritten = false;
      for (let attempt = 0; attempt <= RENAME_RETRY_DELAYS_MS.length; attempt += 1) {
        try {
          await fs.writeFile(targetPath, content, {
            encoding: "utf8",
            mode: options?.mode,
          });
          fallbackWritten = true;
          break;
        } catch (err) {
          const code = getErrnoCode(err);
          if (
            !code ||
            !RETRYABLE_FS_CODES.has(code) ||
            attempt === RENAME_RETRY_DELAYS_MS.length
          ) {
            throw lastRenameError ?? err;
          }
          await sleep(RENAME_RETRY_DELAYS_MS[attempt]);
        }
      }
      if (!fallbackWritten) {
        throw lastRenameError;
      }
    }
  } finally {
    await fs.unlink(tempPath).catch(() => {
      // Ignore cleanup errors if rename already succeeded or file doesn't exist
    });
  }

  if (options?.maintainBackup) {
    const backupPath = `${targetPath}.bak`;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await fs.writeFile(backupPath, content, "utf8");
        break;
      } catch (err) {
        const code = getErrnoCode(err);
        if (!code || !RETRYABLE_FS_CODES.has(code)) {
          break;
        }
        await sleep(30 * (attempt + 1));
      }
    }
  }
}

export async function resolveQrSecret(
  secretFilePath: string,
  preferEnvSecret = false,
): Promise<string> {
  if (preferEnvSecret) {
    const envSecret = process.env.QR_SECRET?.trim();
    if (envSecret && envSecret.length >= 16) {
      return envSecret;
    }
  }

  try {
    const existing = (await readTextWithRetry(secretFilePath)).trim();
    if (existing.length >= 16) {
      return existing;
    }
  } catch (err) {
    if (getErrnoCode(err) !== "ENOENT") {
      // Fall through to regenerate if unreadable
    }
  }

  const generated = generateSecretKey();
  await writeFileAtomicSafe(secretFilePath, `${generated}\n`, {
    maintainBackup: true,
    mode: 0o600,
  });
  return generated;
}

function pushScanEntry(guest: GuestRecord, entry: ScanLogEntry): void {
  guest.scanHistory.unshift(entry);
  if (guest.scanHistory.length > MAX_SCAN_HISTORY_PER_GUEST) {
    guest.scanHistory.length = MAX_SCAN_HISTORY_PER_GUEST;
  }
}

export interface LocalStorageOptions {
  preferEnvSecret?: boolean;
}

export function createStorage(
  dbFilePath: string,
  secretFilePath: string,
  options?: LocalStorageOptions,
): StorageApi {
  let lockTail: Promise<void> = Promise.resolve();
  let cachedSecret: string | null = null;
  const preferEnvSecret = options?.preferEnvSecret ?? false;

  async function withLock<T>(fn: () => Promise<T>): Promise<T> {
    const previous = lockTail;
    let release!: () => void;
    lockTail = new Promise<void>((resolve) => {
      release = resolve;
    });

    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  async function getOrCreateSecret(): Promise<string> {
    if (preferEnvSecret) {
      const envSecret = process.env.QR_SECRET?.trim();
      if (envSecret && envSecret.length >= 16) {
        return envSecret;
      }
    }
    if (cachedSecret) {
      return cachedSecret;
    }

    const secret = await resolveQrSecret(secretFilePath, preferEnvSecret);
    cachedSecret = secret;
    return secret;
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

  async function createSeedDatabase(secret: string): Promise<DatabaseSchema> {
    const now = new Date();
    const nowIso = now.toISOString();
    const checkedInIso = new Date(now.getTime() - 35 * 60 * 1000).toISOString();

    const eventId = crypto.randomUUID();
    const seedEvent: EventRecord = {
      id: eventId,
      eventType: "wedding",
      groomName: "أحمد محمود",
      brideName: "سارة عبدالله",
      eventTitle: "حفل زفاف أحمد وسارة",
      hallName: "قاعة الماسة الملكية",
      eventDate: "2026-12-18",
      eventTime: "20:00",
      welcomeNote:
        "بحضوركم تكتمل فرحتنا وتزدان ليلتنا، أهلاً وسهلاً بكم في قاعة الماسة الملكية.",
      design: getDefaultDesign("wedding", "royal-gold"),
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const usedCodes = new Set<string>();

    const seedGuestSpecs = [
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

    const guests: GuestRecord[] = seedGuestSpecs.map((spec, idx) => {
      const guestId = crypto.randomUUID();
      const code = allocateUniqueCode(usedCodes);
      const signature = signGuestToken(secret, eventId, guestId, code);
      const createdAt = new Date(now.getTime() - (4 - idx) * 60_000).toISOString();

      return {
        id: guestId,
        eventId,
        guestName: spec.guestName,
        seatLocation: spec.seatLocation,
        tableNumber: spec.tableNumber,
        seatNumber: spec.seatNumber,
        category: spec.category,
        phone: spec.phone,
        notes: spec.notes,
        code,
        signature,
        checkedIn: spec.checkedIn,
        checkedInAt: spec.checkedIn ? checkedInIso : null,
        scanCount: spec.checkedIn ? 1 : 0,
        scanHistory: spec.checkedIn
          ? [
              {
                id: crypto.randomUUID(),
                timestamp: checkedInIso,
                outcome: "verified_entry",
                note: "تم التحقق من التوقيع وتسجيل الدخول بنجاح",
              },
            ]
          : [],
        createdAt,
        updatedAt: spec.checkedIn ? checkedInIso : createdAt,
      };
    });

    return {
      version: 1,
      events: [seedEvent],
      guests,
    };
  }

  async function tryLoadJsonFile(filePath: string): Promise<DatabaseSchema | null> {
    try {
      const raw = await readTextWithRetry(filePath);
      const parsed: unknown = JSON.parse(raw);
      if (isValidDatabase(parsed)) {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }

  async function saveDatabase(db: DatabaseSchema): Promise<void> {
    const serialized = JSON.stringify(db, null, 2);
    await writeFileAtomicSafe(dbFilePath, serialized, { maintainBackup: true });
  }

  async function loadDatabase(): Promise<DatabaseSchema> {
    const backupPath = `${dbFilePath}.bak`;

    const primary = await tryLoadJsonFile(dbFilePath);
    if (primary) {
      return primary;
    }

    const backup = await tryLoadJsonFile(backupPath);
    if (backup) {
      await saveDatabase(backup);
      return backup;
    }

    const secret = await getOrCreateSecret();
    const seeded = await createSeedDatabase(secret);
    await saveDatabase(seeded);
    return seeded;
  }

  function attachEventStats(event: EventRecord, guests: GuestRecord[]): EventWithStats {
    const eventGuests = guests.filter((g) => g.eventId === event.id);
    return {
      ...cloneData(event),
      stats: computeEventStats(eventGuests),
    };
  }

  return {
    async listEvents(): Promise<EventWithStats[]> {
      return withLock(async () => {
        const db = await loadDatabase();
        return db.events
          .slice()
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map((event) => attachEventStats(event, db.guests));
      });
    },

    async getEvent(id: string): Promise<EventWithStats | null> {
      return withLock(async () => {
        const db = await loadDatabase();
        const event = db.events.find((e) => e.id === id);
        if (!event) {
          return null;
        }
        return attachEventStats(event, db.guests);
      });
    },

    async createEvent(input: CreateEventInput): Promise<EventWithStats> {
      return withLock(async () => {
        const db = await loadDatabase();
        const now = new Date().toISOString();
        const eventType = input.eventType ?? "wedding";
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

        const record: EventRecord = {
          id: crypto.randomUUID(),
          eventType,
          groomName,
          brideName,
          eventTitle,
          hallName: normalizeText(input.hallName),
          eventDate: normalizeText(input.eventDate),
          eventTime: normalizeText(input.eventTime),
          welcomeNote: normalizeText(input.welcomeNote),
          design,
          createdAt: now,
          updatedAt: now,
        };

        db.events.push(record);
        await saveDatabase(db);
        return attachEventStats(record, db.guests);
      });
    },

    async updateEvent(
      id: string,
      patch: UpdateEventInput,
    ): Promise<EventWithStats | null> {
      return withLock(async () => {
        const db = await loadDatabase();
        const index = db.events.findIndex((e) => e.id === id);
        if (index === -1) {
          return null;
        }

        const existing = db.events[index];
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

        const updated: EventRecord = {
          ...existing,
          eventType: nextEventType,
          groomName: nextGroom,
          brideName: nextBride,
          eventTitle: buildDefaultEventTitle(nextEventType, nextGroom, nextBride, rawTitle),
          hallName:
            patch.hallName !== undefined
              ? normalizeText(patch.hallName)
              : existing.hallName,
          eventDate:
            patch.eventDate !== undefined
              ? normalizeText(patch.eventDate)
              : existing.eventDate,
          eventTime:
            patch.eventTime !== undefined
              ? normalizeText(patch.eventTime)
              : existing.eventTime,
          welcomeNote:
            patch.welcomeNote !== undefined
              ? normalizeText(patch.welcomeNote)
              : existing.welcomeNote,
          design: mergeDesignConfig(existing.design, patch.design),
          updatedAt: new Date().toISOString(),
        };

        db.events[index] = updated;
        await saveDatabase(db);
        return attachEventStats(updated, db.guests);
      });
    },

    async deleteEvent(id: string): Promise<boolean> {
      return withLock(async () => {
        const db = await loadDatabase();
        const beforeCount = db.events.length;
        db.events = db.events.filter((e) => e.id !== id);
        if (db.events.length === beforeCount) {
          return false;
        }
        db.guests = db.guests.filter((g) => g.eventId !== id);
        await saveDatabase(db);
        return true;
      });
    },

    async listGuests(
      eventId: string,
      filter?: GuestListFilter,
    ): Promise<GuestRecord[]> {
      return withLock(async () => {
        const db = await loadDatabase();
        let items = db.guests.filter((g) => g.eventId === eventId);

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

        return items
          .slice()
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map((g) => cloneData(g));
      });
    },

    async getGuest(id: string): Promise<GuestRecord | null> {
      return withLock(async () => {
        const db = await loadDatabase();
        const guest = db.guests.find((g) => g.id === id);
        return guest ? cloneData(guest) : null;
      });
    },

    async createGuest(input: CreateGuestInput): Promise<CreateGuestResult> {
      return withLock(async () => {
        const db = await loadDatabase();
        const eventExists = db.events.some((e) => e.id === input.eventId);
        if (!eventExists) {
          throw new Error("EVENT_NOT_FOUND");
        }

        const secret = await getOrCreateSecret();
        const existingCodes = new Set(db.guests.map((g) => g.code.toUpperCase()));

        const guestName = normalizeText(input.guestName);
        const seatLocation = normalizeText(input.seatLocation);
        const tableNumber = normalizeText(input.tableNumber);
        const seatNumber = normalizeText(input.seatNumber);
        const category = normalizeText(input.category) || "عام";
        const phone = normalizeText(input.phone);
        const notes = normalizeText(input.notes);

        const conflict = findSeatConflict(
          db.guests,
          input.eventId,
          seatLocation,
          tableNumber,
          seatNumber,
        );
        const seatWarning = conflict
          ? formatSeatWarning(conflict.guestName, tableNumber, seatNumber, seatLocation)
          : undefined;

        const now = new Date().toISOString();
        const guestId = crypto.randomUUID();
        const code = allocateUniqueCode(existingCodes);
        const signature = signGuestToken(secret, input.eventId, guestId, code);

        const record: GuestRecord = {
          id: guestId,
          eventId: input.eventId,
          guestName,
          seatLocation,
          tableNumber,
          seatNumber,
          category,
          phone,
          notes,
          code,
          signature,
          checkedIn: false,
          checkedInAt: null,
          scanCount: 0,
          scanHistory: [],
          createdAt: now,
          updatedAt: now,
        };

        db.guests.push(record);
        await saveDatabase(db);

        return {
          guest: cloneData(record),
          ...(seatWarning ? { seatWarning } : {}),
        };
      });
    },

    async bulkCreateGuests(
      eventId: string,
      items: BulkGuestItemInput[],
    ): Promise<BulkCreateGuestsResult> {
      return withLock(async () => {
        const db = await loadDatabase();
        const eventExists = db.events.some((e) => e.id === eventId);
        if (!eventExists) {
          throw new Error("EVENT_NOT_FOUND");
        }

        const secret = await getOrCreateSecret();
        const existingCodes = new Set(db.guests.map((g) => g.code.toUpperCase()));
        const created: GuestRecord[] = [];
        const seatWarnings: string[] = [];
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
            db.guests,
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

          const record: GuestRecord = {
            id: guestId,
            eventId,
            guestName,
            seatLocation,
            tableNumber,
            seatNumber,
            category,
            phone,
            notes,
            code,
            signature,
            checkedIn: false,
            checkedInAt: null,
            scanCount: 0,
            scanHistory: [],
            createdAt: timestamp,
            updatedAt: timestamp,
          };

          db.guests.push(record);
          created.push(cloneData(record));
        }

        await saveDatabase(db);

        return {
          guests: created,
          seatWarnings,
        };
      });
    },

    async updateGuest(
      id: string,
      patch: UpdateGuestInput,
    ): Promise<CreateGuestResult | null> {
      return withLock(async () => {
        const db = await loadDatabase();
        const index = db.guests.findIndex((g) => g.id === id);
        if (index === -1) {
          return null;
        }

        const existing = db.guests[index];
        const nextSeatLocation =
          patch.seatLocation !== undefined
            ? normalizeText(patch.seatLocation)
            : existing.seatLocation;
        const nextTableNumber =
          patch.tableNumber !== undefined
            ? normalizeText(patch.tableNumber)
            : existing.tableNumber;
        const nextSeatNumber =
          patch.seatNumber !== undefined
            ? normalizeText(patch.seatNumber)
            : existing.seatNumber;

        const conflict = findSeatConflict(
          db.guests,
          existing.eventId,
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

        const updated: GuestRecord = {
          ...existing,
          guestName:
            patch.guestName !== undefined
              ? normalizeText(patch.guestName)
              : existing.guestName,
          seatLocation: nextSeatLocation,
          tableNumber: nextTableNumber,
          seatNumber: nextSeatNumber,
          category:
            patch.category !== undefined
              ? normalizeText(patch.category) || "عام"
              : existing.category,
          phone:
            patch.phone !== undefined ? normalizeText(patch.phone) : existing.phone,
          notes:
            patch.notes !== undefined ? normalizeText(patch.notes) : existing.notes,
          updatedAt: new Date().toISOString(),
        };

        db.guests[index] = updated;
        await saveDatabase(db);

        return {
          guest: cloneData(updated),
          ...(seatWarning ? { seatWarning } : {}),
        };
      });
    },

    async deleteGuest(id: string): Promise<boolean> {
      return withLock(async () => {
        const db = await loadDatabase();
        const before = db.guests.length;
        db.guests = db.guests.filter((g) => g.id !== id);
        if (db.guests.length === before) {
          return false;
        }
        await saveDatabase(db);
        return true;
      });
    },

    async processCheckIn(input: CheckInInput): Promise<CheckInResult> {
      return withLock(async () => {
        const db = await loadDatabase();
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
        const guest = db.guests.find((g) => g.code.toUpperCase() === targetCode);

        if (!guest) {
          return {
            status: "NOT_FOUND",
            verifiedOwner: false,
            message: "لم يتم العثور على دعوة مطابقة لهذا الكود",
          };
        }

        const event = db.events.find((e) => e.id === guest.eventId);
        const secret = await getOrCreateSecret();
        const now = new Date().toISOString();

        if (parsed.sig !== null) {
          const validSig = verifyGuestSignature(
            secret,
            guest.eventId,
            guest.id,
            guest.code,
            parsed.sig,
          );
          if (!validSig) {
            guest.scanCount += 1;
            guest.updatedAt = now;
            pushScanEntry(guest, {
              id: crypto.randomUUID(),
              timestamp: now,
              outcome: "invalid_signature",
              note: "محاولة مسح بتوقيع رقمي غير صالح أو متلاعب به",
            });
            await saveDatabase(db);

            return {
              status: "INVALID_SIGNATURE",
              verifiedOwner: false,
              message: "تحذير: كود QR غير أصلي أو تم التلاعب به",
              guest: cloneData(guest),
              event: event ? cloneData(event) : undefined,
              checkedInAt: guest.checkedInAt,
              previousCheckInAt: guest.checkedInAt,
            };
          }
        }

        const crossEventSuffix =
          input.eventId && input.eventId !== guest.eventId && event
            ? ` (تابعة لمناسبة: ${event.eventTitle})`
            : "";

        if (guest.checkedIn) {
          const previousCheckInAt = guest.checkedInAt;
          guest.scanCount += 1;
          guest.updatedAt = now;
          pushScanEntry(guest, {
            id: crypto.randomUUID(),
            timestamp: now,
            outcome: "already_checked_in",
            note: "محاولة دخول مكررة — تم تسجيل الدخول مسبقاً",
          });
          await saveDatabase(db);

          return {
            status: "ALREADY_CHECKED_IN",
            verifiedOwner: true,
            message: `تنبيه: تم تسجيل دخول "${guest.guestName}" مسبقاً ولا يمكن استخدام الدعوة مرة أخرى${crossEventSuffix}`,
            guest: cloneData(guest),
            event: event ? cloneData(event) : undefined,
            checkedInAt: guest.checkedInAt,
            previousCheckInAt,
          };
        }

        if (mode === "verify_only") {
          return {
            status: "VERIFIED_NOT_CHECKED_IN",
            verifiedOwner: true,
            message: `دعوة أصلية ومعتمدة للضيف "${guest.guestName}" — لم يسجل الدخول بعد${crossEventSuffix}`,
            guest: cloneData(guest),
            event: event ? cloneData(event) : undefined,
            checkedInAt: null,
            previousCheckInAt: null,
          };
        }

        guest.checkedIn = true;
        guest.checkedInAt = now;
        guest.scanCount += 1;
        guest.updatedAt = now;
        pushScanEntry(guest, {
          id: crypto.randomUUID(),
          timestamp: now,
          outcome: "verified_entry",
          note: parsed.sig
            ? "تم التحقق من التوقيع الرقمي وتسجيل الدخول بنجاح"
            : "تم التحقق من الكود المسجل وتسجيل الدخول بنجاح",
        });

        await saveDatabase(db);

        return {
          status: "SUCCESS_CHECKED_IN",
          verifiedOwner: true,
          message: `أهلاً وسهلاً! تم تأكيد دعوة "${guest.guestName}" وتسجيل الدخول بنجاح${crossEventSuffix}`,
          guest: cloneData(guest),
          event: event ? cloneData(event) : undefined,
          checkedInAt: now,
          previousCheckInAt: null,
        };
      });
    },

    async undoCheckIn(guestId: string): Promise<GuestRecord | null> {
      return withLock(async () => {
        const db = await loadDatabase();
        const guest = db.guests.find((g) => g.id === guestId);
        if (!guest) {
          return null;
        }

        const now = new Date().toISOString();
        guest.checkedIn = false;
        guest.checkedInAt = null;
        guest.updatedAt = now;
        pushScanEntry(guest, {
          id: crypto.randomUUID(),
          timestamp: now,
          outcome: "undo_checkin",
          note: "تم إلغاء تسجيل الدخول من قبل المنظم",
        });

        await saveDatabase(db);
        return cloneData(guest);
      });
    },

    async lookupPass(code: string, sig?: string): Promise<PassLookupResult | null> {
      return withLock(async () => {
        const db = await loadDatabase();
        const parsed = parseQrPayload(code);
        const normalizedCode = (parsed.code ?? code).trim().toUpperCase();
        if (!normalizedCode) {
          return null;
        }

        const guest = db.guests.find(
          (g) => g.code.toUpperCase() === normalizedCode,
        );
        if (!guest) {
          return null;
        }

        const event = db.events.find((e) => e.id === guest.eventId);
        if (!event) {
          return null;
        }

        const effectiveSig =
          typeof sig === "string" && sig.trim().length > 0
            ? sig.trim()
            : parsed.sig;
        const signatureProvided = Boolean(effectiveSig);
        let signatureValid = false;

        if (effectiveSig) {
          const secret = await getOrCreateSecret();
          signatureValid = verifyGuestSignature(
            secret,
            guest.eventId,
            guest.id,
            guest.code,
            effectiveSig,
          );
        }

        const safeGuest = cloneData(guest);
        if (!signatureValid) {
          safeGuest.signature = "";
        }

        return {
          guest: safeGuest,
          event: cloneData(event),
          signatureProvided,
          signatureValid,
          verifiedOwner: signatureValid,
        };
      });
    },

    async getRecentScans(
      eventId?: string,
      limit = 30,
    ): Promise<RecentScanItem[]> {
      return withLock(async () => {
        const db = await loadDatabase();
        const boundedLimit = Math.max(1, Math.min(200, Math.floor(limit) || 30));
        const guests = eventId
          ? db.guests.filter((g) => g.eventId === eventId)
          : db.guests;

        const items: RecentScanItem[] = [];
        for (const guest of guests) {
          const seatDisplay = formatSeatDisplay(
            guest.tableNumber,
            guest.seatNumber,
            guest.seatLocation,
          );
          for (const entry of guest.scanHistory) {
            items.push({
              id: entry.id,
              timestamp: entry.timestamp,
              outcome: entry.outcome,
              note: entry.note,
              guestId: guest.id,
              guestName: guest.guestName,
              seatLocation: seatDisplay,
              code: guest.code,
            });
          }
        }

        items.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
        return items.slice(0, boundedLimit);
      });
    },
  };
}

export interface DualStorageOptions {
  supabaseStorage: SupabaseStorageInstance | null;
  localStorage: StorageApi;
  supabaseConfigured: boolean;
  projectHost: string | null;
  fallbackTtlMs?: number;
  now?: () => number;
  onFallbackWarn?: (message: string) => void;
}

export interface DualStorageInstance extends StorageApi {
  getStatus(): Promise<StorageStatus>;
}

function buildStatusHint(supabaseConfigured: boolean, tablesReady: boolean): string {
  if (supabaseConfigured && tablesReady) {
    return "متصل بقاعدة بيانات Supabase PostgreSQL بنجاح وجميع الجداول جاهزة.";
  }
  if (supabaseConfigured) {
    return "تم ربط مشروع Supabase، لكن جداول قاعدة البيانات غير مُنشأة بعد. نفّذ ملف SQL في Supabase SQL Editor وسيتحول النظام تلقائياً لـ Supabase بدون إعادة تشغيل.";
  }
  return "النظام يعمل حالياً على التخزين المحلي الآمن. أضف متغيرات Supabase في .env.local للربط السحابي.";
}

export function createDualStorage(
  options: DualStorageOptions,
): DualStorageInstance {
  const {
    supabaseStorage,
    localStorage,
    supabaseConfigured,
    projectHost,
    fallbackTtlMs = DEFAULT_FALLBACK_CACHE_MS,
    now = () => Date.now(),
    onFallbackWarn = (msg) => console.warn(msg),
  } = options;

  let fallbackUntil = 0;
  let tablesReady: boolean | null = supabaseStorage ? null : false;
  let warnedOnce = false;

  async function execute<T>(op: (backend: StorageApi) => Promise<T>): Promise<T> {
    if (!supabaseStorage || now() < fallbackUntil) {
      return op(localStorage);
    }

    try {
      const result = await op(supabaseStorage);
      tablesReady = true;
      fallbackUntil = 0;
      warnedOnce = false;
      return result;
    } catch (err) {
      if (isSupabaseSchemaNotReadyError(err)) {
        tablesReady = false;
        fallbackUntil = now() + fallbackTtlMs;
        if (!warnedOnce) {
          warnedOnce = true;
          onFallbackWarn(
            `[dawati-qr] Supabase tables not ready (${projectHost ?? "supabase"}). Falling back to local JSON storage and re-probing in ${Math.round(fallbackTtlMs / 1000)}s. Run ${SUPABASE_MIGRATION_PATH} in Supabase SQL Editor.`,
          );
        }
        return op(localStorage);
      }
      throw err;
    }
  }

  return {
    listEvents: () => execute((b) => b.listEvents()),
    getEvent: (id) => execute((b) => b.getEvent(id)),
    createEvent: (input) => execute((b) => b.createEvent(input)),
    updateEvent: (id, patch) => execute((b) => b.updateEvent(id, patch)),
    deleteEvent: (id) => execute((b) => b.deleteEvent(id)),
    listGuests: (eventId, filter) => execute((b) => b.listGuests(eventId, filter)),
    getGuest: (id) => execute((b) => b.getGuest(id)),
    createGuest: (input) => execute((b) => b.createGuest(input)),
    bulkCreateGuests: (eventId, items) =>
      execute((b) => b.bulkCreateGuests(eventId, items)),
    updateGuest: (id, patch) => execute((b) => b.updateGuest(id, patch)),
    deleteGuest: (id) => execute((b) => b.deleteGuest(id)),
    processCheckIn: (input) => execute((b) => b.processCheckIn(input)),
    undoCheckIn: (guestId) => execute((b) => b.undoCheckIn(guestId)),
    lookupPass: (code, sig) => execute((b) => b.lookupPass(code, sig)),
    getRecentScans: (eventId, limit) =>
      execute((b) => b.getRecentScans(eventId, limit)),

    async getStatus(): Promise<StorageStatus> {
      if (!supabaseStorage || !supabaseConfigured) {
        return {
          mode: "local_fallback",
          supabaseConfigured: false,
          tablesReady: false,
          projectHost,
          migrationPath: SUPABASE_MIGRATION_PATH,
          hintAr: buildStatusHint(false, false),
        };
      }

      if (tablesReady === null || now() >= fallbackUntil) {
        try {
          const ready = await supabaseStorage.probeConnection();
          tablesReady = ready;
          if (ready) {
            fallbackUntil = 0;
            warnedOnce = false;
          } else {
            fallbackUntil = now() + fallbackTtlMs;
          }
        } catch (err) {
          if (isSupabaseSchemaNotReadyError(err)) {
            tablesReady = false;
            fallbackUntil = now() + fallbackTtlMs;
          } else {
            tablesReady = false;
            fallbackUntil = now() + fallbackTtlMs;
          }
        }
      }

      const readyNow = tablesReady === true;
      return {
        mode: readyNow ? "supabase" : "local_fallback",
        supabaseConfigured: true,
        tablesReady: readyNow,
        projectHost,
        migrationPath: SUPABASE_MIGRATION_PATH,
        hintAr: buildStatusHint(true, readyNow),
      };
    },
  };
}

function parseHost(url: string | undefined): string | null {
  if (!url) {
    return null;
  }
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

function createAppStorage(): DualStorageInstance {
  const dbFilePath = path.join(process.cwd(), "data", "qr-system-db.json");
  const secretFilePath = path.join(process.cwd(), "data", "qr-secret.key");

  const localFallbackStorage = createStorage(dbFilePath, secretFilePath, {
    preferEnvSecret: true,
  });

  const forceLocal =
    process.env.QR_STORAGE_MODE?.trim().toLowerCase() === "local";
  const supabaseConfig = forceLocal ? null : getSupabaseConfig();
  const dbClient = supabaseConfig ? createDbClient() : null;

  const supabaseStorage = dbClient
    ? createSupabaseStorage({
        client: dbClient,
        getSecret: () => resolveQrSecret(secretFilePath, true),
      })
    : null;

  return createDualStorage({
    supabaseStorage,
    localStorage: localFallbackStorage,
    supabaseConfigured: Boolean(supabaseConfig),
    projectHost: parseHost(supabaseConfig?.url),
  });
}

export type StorageInstance = StorageApi;

const globalForStorage = globalThis as unknown as {
  __dawatiQrDualStorage?: DualStorageInstance;
};

const appStorage: DualStorageInstance =
  globalForStorage.__dawatiQrDualStorage ??
  (globalForStorage.__dawatiQrDualStorage = createAppStorage());

export const storage: StorageApi = appStorage;

export async function getStorageStatus(): Promise<StorageStatus> {
  return appStorage.getStatus();
}
