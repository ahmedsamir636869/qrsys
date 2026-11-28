import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  buildCompactQrPayload,
  buildGuestPassUrl,
  formatSeatDisplay,
  parseQrPayload,
} from "@/lib/qr-payload";
import {
  generateGuestCode,
  generateSecretKey,
  signGuestToken,
  verifyGuestSignature,
} from "@/lib/qr-token";
import { createStorage } from "@/lib/storage";
import {
  checkInSchema,
  createEventSchema,
  createGuestSchema,
} from "@/lib/validation";

const tempDirs: string[] = [];

async function makeTempStorage() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "dawati-qr-test-"));
  tempDirs.push(dir);
  const dbPath = path.join(dir, "db.json");
  const secretPath = path.join(dir, "secret.key");
  return {
    dir,
    dbPath,
    secretPath,
    store: createStorage(dbPath, secretPath),
  };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
});

describe("qr-payload helpers", () => {
  it("builds and parses full pass URLs, relative URLs, and query URLs", () => {
    const url = buildGuestPassUrl(
      "https://dawati.example.com/",
      "DW-AB23-CD45",
      "0123456789abcdef",
    );
    expect(url).toBe(
      "https://dawati.example.com/pass/DW-AB23-CD45?sig=0123456789abcdef",
    );

    expect(parseQrPayload(url)).toEqual({
      code: "DW-AB23-CD45",
      sig: "0123456789abcdef",
      raw: url,
    });

    expect(
      parseQrPayload("/pass/dw-ab23-cd45?sig=0123456789ABCDEF"),
    ).toMatchObject({
      code: "DW-AB23-CD45",
      sig: "0123456789abcdef",
    });

    expect(
      parseQrPayload("https://dawati.example.com/scan?code=DW-AB23-CD45&sig=fedcba9876543210"),
    ).toMatchObject({
      code: "DW-AB23-CD45",
      sig: "fedcba9876543210",
    });
  });

  it("parses compact DW1 format, JSON format, and normalized bare codes", () => {
    const compact = buildCompactQrPayload("DW-4K9M-7P2X", "abcdef0123456789");
    expect(parseQrPayload(compact)).toMatchObject({
      code: "DW-4K9M-7P2X",
      sig: "abcdef0123456789",
    });

    expect(
      parseQrPayload('{"code":"DW-4K9M-7P2X","sig":"abcdef0123456789"}'),
    ).toMatchObject({
      code: "DW-4K9M-7P2X",
      sig: "abcdef0123456789",
    });

    expect(
      parseQrPayload('{"code":"DW-4K9M-7P2X","signature":"ABCDEF0123456789"}'),
    ).toMatchObject({
      code: "DW-4K9M-7P2X",
      sig: "abcdef0123456789",
    });

    // Tolerates whitespace, lowercase, Unicode dashes, and Arabic-Indic digits
    expect(parseQrPayload("  dw–ab٢٣—cd٤٥  ")).toMatchObject({
      code: "DW-AB23-CD45",
      sig: null,
    });

    expect(parseQrPayload("DW 4K9M 7P2X")).toMatchObject({
      code: "DW-4K9M-7P2X",
      sig: null,
    });
  });

  it("rejects empty or invalid payloads", () => {
    expect(parseQrPayload("")).toMatchObject({ code: null, sig: null });
    expect(parseQrPayload("   ")).toMatchObject({ code: null, sig: null });
    expect(parseQrPayload("hello world")).toMatchObject({ code: null, sig: null });
    expect(parseQrPayload("12345678")).toMatchObject({ code: null, sig: null });
  });

  it("formats seat display cleanly in Arabic", () => {
    expect(formatSeatDisplay("12", "A3", "القسم الملكي VIP")).toBe(
      "القسم الملكي VIP • طاولة 12 • مقعد A3",
    );
    expect(formatSeatDisplay("طاولة 5", "مقعد 2", "")).toBe("طاولة 5 • مقعد 2");
    expect(formatSeatDisplay("", "", "")).toBe("مقعد مفتوح");
  });
});

describe("qr-token HMAC crypto", () => {
  it("generates unambiguous DW-XXXX-XXXX codes", () => {
    const pattern = /^DW-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/;
    const seen = new Set<string>();
    for (let i = 0; i < 100; i += 1) {
      const code = generateGuestCode();
      expect(code).toMatch(pattern);
      expect(code).not.toMatch(/[01OI]/);
      seen.add(code);
    }
    expect(seen.size).toBe(100);
  });

  it("verifies valid HMAC signatures and rejects tampering or malformed hex", () => {
    const secret = generateSecretKey();
    const sig = signGuestToken(secret, "evt-1", "gst-1", "DW-4K9M-7P2X");
    expect(sig).toMatch(/^[0-9a-f]{16}$/);

    expect(
      verifyGuestSignature(secret, "evt-1", "gst-1", "DW-4K9M-7P2X", sig),
    ).toBe(true);
    expect(
      verifyGuestSignature(secret, "evt-1", "gst-1", "dw-4k9m-7p2x", sig.toUpperCase()),
    ).toBe(true);

    // Tampered fields
    expect(
      verifyGuestSignature(secret, "evt-2", "gst-1", "DW-4K9M-7P2X", sig),
    ).toBe(false);
    expect(
      verifyGuestSignature(secret, "evt-1", "gst-2", "DW-4K9M-7P2X", sig),
    ).toBe(false);
    expect(
      verifyGuestSignature(secret, "evt-1", "gst-1", "DW-4K9M-7P2Y", sig),
    ).toBe(false);

    // Malformed / wrong length / wrong secret
    expect(
      verifyGuestSignature("different-secret", "evt-1", "gst-1", "DW-4K9M-7P2X", sig),
    ).toBe(false);
    expect(
      verifyGuestSignature(secret, "evt-1", "gst-1", "DW-4K9M-7P2X", "not-valid-hex!!!"),
    ).toBe(false);
    expect(
      verifyGuestSignature(secret, "evt-1", "gst-1", "DW-4K9M-7P2X", "abcd"),
    ).toBe(false);
    expect(
      verifyGuestSignature(secret, "evt-1", "gst-1", "DW-4K9M-7P2X", ""),
    ).toBe(false);
  });
});

describe("storage: seed, CRUD, seat warnings, check-in & concurrency", () => {
  it("seeds a realistic Arabic wedding with 4 guests and recovers from corrupted primary DB via .bak", async () => {
    const { store, dbPath } = await makeTempStorage();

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

    const guests = await store.listGuests(events[0].id);
    expect(guests).toHaveLength(4);
    expect(guests.filter((g) => g.checkedIn)).toHaveLength(1);

    // Verify seeded HMAC signature is genuinely valid via lookupPass
    const pendingGuest = guests.find((g) => !g.checkedIn)!;
    const pass = await store.lookupPass(pendingGuest.code, pendingGuest.signature);
    expect(pass?.verifiedOwner).toBe(true);
    expect(pass?.signatureValid).toBe(true);

    // Corrupt primary DB file and confirm automatic recovery from .bak
    await fs.writeFile(dbPath, "{corrupted json!!!", "utf8");
    const recoveredEvents = await store.listEvents();
    expect(recoveredEvents).toHaveLength(1);
    expect(recoveredEvents[0].id).toBe(events[0].id);
  });

  it("supports full Event & Design CRUD with cascading guest delete", async () => {
    const { store } = await makeTempStorage();

    const created = await store.createEvent({
      eventType: "party",
      eventTitle: "حفلة تخرج يوسف",
      hallName: "قاعة النيل الكبرى",
      eventDate: "2026-12-30",
      eventTime: "19:30",
      design: { accentColor: "#E11D48" },
    });

    expect(created.eventType).toBe("party");
    expect(created.design.templateId).toBe("festive-party");
    expect(created.design.accentColor).toBe("#E11D48");
    expect(created.stats.totalGuests).toBe(0);

    const updated = await store.updateEvent(created.id, {
      hallName: "قاعة النيل الذهبية",
      design: { qrDotStyle: "diamond", showSeat: false },
    });
    expect(updated).not.toBeNull();
    expect(updated!.hallName).toBe("قاعة النيل الذهبية");
    expect(updated!.design.qrDotStyle).toBe("diamond");
    expect(updated!.design.showSeat).toBe(false);
    // Preserves previously customized accentColor
    expect(updated!.design.accentColor).toBe("#E11D48");

    const { guest } = await store.createGuest({
      eventId: created.id,
      guestName: "عمر خالد",
      tableNumber: "10",
      seatNumber: "1",
    });
    expect((await store.getEvent(created.id))?.stats.totalGuests).toBe(1);

    const deleted = await store.deleteEvent(created.id);
    expect(deleted).toBe(true);
    expect(await store.getEvent(created.id)).toBeNull();
    expect(await store.getGuest(guest.id)).toBeNull();
  });

  it("creates single & bulk guests with duplicate seat warnings and filtering", async () => {
    const { store } = await makeTempStorage();
    const event = await store.createEvent({
      eventType: "wedding",
      groomName: "ياسر",
      brideName: "مريم",
      hallName: "قاعة اللؤلؤة",
    });

    const first = await store.createGuest({
      eventId: event.id,
      guestName: "محمود علي",
      seatLocation: "القسم الأمامي",
      tableNumber: "3",
      seatNumber: "B1",
      category: "VIP",
    });
    expect(first.seatWarning).toBeUndefined();

    // Duplicate table + seat triggers warning while still creating the guest
    const duplicate = await store.createGuest({
      eventId: event.id,
      guestName: "سامي فؤاد",
      seatLocation: "القسم الأمامي",
      tableNumber: "3",
      seatNumber: "B1",
      category: "عام",
    });
    expect(duplicate.seatWarning).toBeDefined();
    expect(duplicate.seatWarning).toContain("محمود علي");

    // Bulk create with intra-batch seat conflict
    const bulk = await store.bulkCreateGuests(event.id, [
      {
        guestName: "هند سالم",
        tableNumber: "4",
        seatNumber: "A1",
        category: "عائلة العروسة",
      },
      {
        guestName: "ريم سالم",
        tableNumber: "4",
        seatNumber: "A1",
        category: "عائلة العروسة",
      },
      {
        guestName: "فارس نبيل",
        tableNumber: "4",
        seatNumber: "A2",
        category: "أصدقاء",
      },
    ]);
    expect(bulk.guests).toHaveLength(3);
    expect(bulk.seatWarnings).toHaveLength(1);
    expect(bulk.seatWarnings[0]).toContain("هند سالم");

    // Filter checks
    const vipOnly = await store.listGuests(event.id, { category: "VIP" });
    expect(vipOnly).toHaveLength(1);
    expect(vipOnly[0].guestName).toBe("محمود علي");

    const searched = await store.listGuests(event.id, { search: "ريم" });
    expect(searched).toHaveLength(1);
    expect(searched[0].guestName).toBe("ريم سالم");
  });

  it("enforces full check-in lifecycle: verify-only, checkin, repeat block, tamper rejection, unknown, undo & re-checkin", async () => {
    const { store } = await makeTempStorage();
    const events = await store.listEvents();
    const event = events[0];
    const { guest } = await store.createGuest({
      eventId: event.id,
      guestName: "خالد حسام",
      seatLocation: "القسم الملكي",
      tableNumber: "7",
      seatNumber: "A4",
    });

    const signedUrl = buildGuestPassUrl(
      "https://dawati.local",
      guest.code,
      guest.signature,
    );

    // 1. Verify-only does NOT mutate checkedIn
    const verifyRes = await store.processCheckIn({
      payload: signedUrl,
      mode: "verify_only",
    });
    expect(verifyRes.status).toBe("VERIFIED_NOT_CHECKED_IN");
    expect(verifyRes.verifiedOwner).toBe(true);
    expect((await store.getGuest(guest.id))?.checkedIn).toBe(false);

    // 2. Tampered signature is rejected & logged without checking in
    const tamperedUrl = buildGuestPassUrl(
      "https://dawati.local",
      guest.code,
      "0000000000000000",
    );
    const tamperRes = await store.processCheckIn({
      payload: tamperedUrl,
      mode: "checkin",
    });
    expect(tamperRes.status).toBe("INVALID_SIGNATURE");
    expect(tamperRes.verifiedOwner).toBe(false);
    expect((await store.getGuest(guest.id))?.checkedIn).toBe(false);

    // 3. Unknown code returns NOT_FOUND
    const unknownRes = await store.processCheckIn({
      payload: "DW-9999-ZZZZ",
      mode: "checkin",
    });
    expect(unknownRes.status).toBe("NOT_FOUND");
    expect(unknownRes.verifiedOwner).toBe(false);

    // 4. First valid check-in succeeds
    const firstCheckIn = await store.processCheckIn({
      payload: signedUrl,
      mode: "checkin",
    });
    expect(firstCheckIn.status).toBe("SUCCESS_CHECKED_IN");
    expect(firstCheckIn.verifiedOwner).toBe(true);
    expect(firstCheckIn.checkedInAt).toBeTruthy();
    expect(firstCheckIn.event?.id).toBe(event.id);

    // 5. Repeat scan is blocked as ALREADY_CHECKED_IN with previousCheckInAt
    const repeatScan = await store.processCheckIn({
      payload: signedUrl,
      mode: "checkin",
    });
    expect(repeatScan.status).toBe("ALREADY_CHECKED_IN");
    expect(repeatScan.verifiedOwner).toBe(true);
    expect(repeatScan.previousCheckInAt).toBe(firstCheckIn.checkedInAt);

    // 6. Undo check-in resets status and allows re-check-in via bare code
    const undone = await store.undoCheckIn(guest.id);
    expect(undone?.checkedIn).toBe(false);
    expect(undone?.checkedInAt).toBeNull();

    const reCheckIn = await store.processCheckIn({
      payload: guest.code,
      mode: "checkin",
    });
    expect(reCheckIn.status).toBe("SUCCESS_CHECKED_IN");
    expect(reCheckIn.verifiedOwner).toBe(true);

    // 7. Recent scans capture history in descending order
    const scans = await store.getRecentScans(event.id, 20);
    const guestScans = scans.filter((s) => s.guestId === guest.id);
    expect(guestScans.map((s) => s.outcome)).toEqual([
      "verified_entry",
      "undo_checkin",
      "already_checked_in",
      "verified_entry",
      "invalid_signature",
    ]);

    // 8. Pass lookup masks signature when caller omits or provides invalid sig
    const passNoSig = await store.lookupPass(guest.code);
    expect(passNoSig?.signatureProvided).toBe(false);
    expect(passNoSig?.signatureValid).toBe(false);
    expect(passNoSig?.guest.signature).toBe("");

    const passBadSig = await store.lookupPass(guest.code, "deadbeefdeadbeef");
    expect(passBadSig?.signatureProvided).toBe(true);
    expect(passBadSig?.signatureValid).toBe(false);
    expect(passBadSig?.guest.signature).toBe("");

    const passValidSig = await store.lookupPass(guest.code, guest.signature);
    expect(passValidSig?.signatureProvided).toBe(true);
    expect(passValidSig?.signatureValid).toBe(true);
    expect(passValidSig?.guest.signature).toBe(guest.signature);
  });

  it("prevents concurrent double check-in via in-process mutex", async () => {
    const { store } = await makeTempStorage();
    const [event] = await store.listEvents();
    const { guest } = await store.createGuest({
      eventId: event.id,
      guestName: "ضيف التزامن",
      tableNumber: "9",
      seatNumber: "C3",
    });

    const compactPayload = buildCompactQrPayload(guest.code, guest.signature);

    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        store.processCheckIn({
          payload: compactPayload,
          mode: "checkin",
        }),
      ),
    );

    const succeeded = results.filter((r) => r.status === "SUCCESS_CHECKED_IN");
    const alreadyChecked = results.filter(
      (r) => r.status === "ALREADY_CHECKED_IN",
    );

    expect(succeeded).toHaveLength(1);
    expect(alreadyChecked).toHaveLength(9);

    const persisted = await store.getGuest(guest.id);
    expect(persisted?.checkedIn).toBe(true);
    expect(persisted?.scanCount).toBe(10);
  });
});

describe("zod validation schemas", () => {
  it("validates events, guests, and check-in payloads cleanly", () => {
    expect(
      createEventSchema.safeParse({
        eventType: "wedding",
        hallName: "قاعة القصر",
        groomName: "",
        brideName: "",
        eventTitle: "",
      }).success,
    ).toBe(false);

    expect(
      createEventSchema.safeParse({
        eventType: "wedding",
        hallName: "قاعة القصر",
        groomName: "أحمد",
        brideName: "نور",
        design: { accentColor: "not-a-hex" },
      }).success,
    ).toBe(false);

    expect(
      createGuestSchema.safeParse({
        eventId: "evt-1",
        guestName: "   ",
      }).success,
    ).toBe(false);

    expect(
      checkInSchema.safeParse({
        payload: "DW-4K9M-7P2X",
      }).success,
    ).toBe(true);
  });
});
