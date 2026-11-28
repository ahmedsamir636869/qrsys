"use client";

import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  Download,
  ExternalLink,
  ListPlus,
  Loader2,
  Palette,
  Plus,
  Printer,
  QrCode,
  Sparkles,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { useMemo, useRef, useState, useSyncExternalStore } from "react";

import { QrCardPreview } from "@/components/QrCardPreview";
import { apiBulkCreateGuests, apiCreateGuest } from "@/lib/api-client";
import { buildGuestPassUrl, formatSeatDisplay } from "@/lib/qr-payload";
import { downloadBatchZip, printInvitations } from "@/lib/qr-renderer";
import { TEMPLATE_LIST } from "@/lib/templates";
import type {
  BulkGuestItemInput,
  EventWithStats,
  GuestRecord,
  TemplateId,
} from "@/lib/types";

export interface QuickGeneratorProps {
  activeEvent: EventWithStats;
  guests: GuestRecord[];
  onDataChanged: () => Promise<void>;
  onQuickSelectTemplate: (templateId: TemplateId) => Promise<void>;
  isSwitchingTemplate?: boolean;
  onOpenDesignStudio: (
    section?:
      | "templates"
      | "colors-qr"
      | "typography-frame"
      | "content-visibility",
  ) => void;
  onOpenGuestsTab: () => void;
  onNotify: (
    type: "success" | "warning" | "error" | "info",
    message: string,
  ) => void;
}

const QUICK_CATEGORIES = [
  "ضيف",
  "VIP",
  "عائلة العريس",
  "عائلة العروسة",
  "أصدقاء",
] as const;

const BULK_PLACEHOLDER = `أحمد سامي - طاولة 2 - كرسي 1
نور الهدى - طاولة 2 - كرسي 2
كريم محمود | VIP صف أول مقعد 5`;

const emptySubscribe = () => () => {};

function useWindowOrigin(): string {
  return useSyncExternalStore(
    emptySubscribe,
    () => window.location.origin,
    () => "",
  );
}

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

function normalizeDigits(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    const idx = ARABIC_DIGITS.indexOf(ch);
    out += idx === -1 ? ch : String(idx);
  }
  return out;
}

function incrementSeatNumber(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const normalized = normalizeDigits(trimmed);
  const match = normalized.match(/^(.*?)(\d+)(\s*)$/);
  if (!match) {
    return trimmed;
  }
  const prefix = match[1];
  const currentNum = Number.parseInt(match[2], 10);
  if (!Number.isFinite(currentNum)) {
    return trimmed;
  }
  const nextNumStr = String(currentNum + 1).padStart(
    match[2].length > 1 && match[2].startsWith("0") ? match[2].length : 1,
    "0",
  );
  return `${prefix}${nextNumStr}`;
}

interface ParsedBulkRow extends BulkGuestItemInput {
  displaySeat: string;
}

function parseBulkGuestLines(
  rawText: string,
  defaultCategory: string,
): ParsedBulkRow[] {
  const lines = rawText.split(/\r?\n/);
  const rows: ParsedBulkRow[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Split on tab, pipe, Arabic/English comma, or dash separators
    const segments = trimmed
      .split(/\t|\||،|,|\s+[-–—]\s+|[-–—]/)
      .map((part) => part.trim())
      .filter((part) => part.length > 0);

    if (segments.length === 0) continue;

    const guestName = segments[0];
    if (!guestName) continue;

    let tableNumber = "";
    let seatNumber = "";
    let category = defaultCategory;
    const extraLocationParts: string[] = [];

    for (let i = 1; i < segments.length; i += 1) {
      const seg = segments[i];
      if (
        !tableNumber &&
        /^(?:طاولة|طاوله|ترابيزة|صف|table)(?:\s+|$|[\d٠-٩:])/i.test(seg)
      ) {
        tableNumber = seg;
      } else if (
        !seatNumber &&
        /^(?:كرسي|مقعد|seat)(?:\s+|$|[\d٠-٩:])/i.test(seg)
      ) {
        seatNumber = seg;
      } else if (
        !/[\d٠-٩]/.test(seg) &&
        /^(VIP|ضيف|عام|عائلة العريس|عائلة العروسة|أصدقاء|اصدقاء)$/i.test(seg)
      ) {
        category = seg.toUpperCase() === "VIP" ? "VIP" : seg;
      } else {
        extraLocationParts.push(seg);
      }
    }

    const seatLocation = extraLocationParts.join(" • ");
    const displaySeat = formatSeatDisplay(tableNumber, seatNumber, seatLocation);

    rows.push({
      guestName,
      tableNumber,
      seatNumber,
      seatLocation,
      category,
      displaySeat,
    });
  }

  return rows;
}

export function QuickGenerator({
  activeEvent,
  guests,
  onDataChanged,
  onQuickSelectTemplate,
  isSwitchingTemplate = false,
  onOpenDesignStudio,
  onOpenGuestsTab,
  onNotify,
}: QuickGeneratorProps) {
  const origin = useWindowOrigin();
  const guestNameInputRef = useRef<HTMLInputElement>(null);
  const singleTabRef = useRef<HTMLButtonElement>(null);
  const bulkTabRef = useRef<HTMLButtonElement>(null);

  const [mode, setMode] = useState<"single" | "bulk">("single");

  // Single mode state
  const [guestName, setGuestName] = useState("");
  const [tableNumber, setTableNumber] = useState("");
  const [seatNumber, setSeatNumber] = useState("");
  const [seatLocation, setSeatLocation] = useState("");
  const [autoIncrementSeat, setAutoIncrementSeat] = useState(true);
  const [category, setCategory] = useState<string>("ضيف");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");

  const [nameTouched, setNameTouched] = useState(false);
  const [singleSubmitted, setSingleSubmitted] = useState(false);
  const [isCreatingSingle, setIsCreatingSingle] = useState(false);
  const [singleError, setSingleError] = useState<string | null>(null);
  const [seatWarning, setSeatWarning] = useState<string | null>(null);

  // Selected saved guest for instant verified preview
  const [selectedGuestId, setSelectedGuestId] = useState<string | null>(null);
  const [justCreatedGuest, setJustCreatedGuest] = useState<GuestRecord | null>(
    null,
  );

  // Bulk mode state
  const [bulkText, setBulkText] = useState("");
  const [bulkCategory, setBulkCategory] = useState<string>("ضيف");
  const [isCreatingBulk, setIsCreatingBulk] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [lastBulkCreated, setLastBulkCreated] = useState<GuestRecord[]>([]);
  const [lastBulkWarnings, setLastBulkWarnings] = useState<string[]>([]);
  const [bulkEventId, setBulkEventId] = useState<string | null>(null);
  const [zipProgress, setZipProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [isPrintingBulk, setIsPrintingBulk] = useState(false);

  const parsedBulkRows = useMemo(
    () => parseBulkGuestLines(bulkText, bulkCategory),
    [bulkText, bulkCategory],
  );

  const recentGuests = useMemo(() => guests.slice(0, 8), [guests]);

  const activeSavedGuest = useMemo<GuestRecord | null>(() => {
    if (!selectedGuestId) return null;
    const fromList = guests.find((g) => g.id === selectedGuestId);
    if (fromList && fromList.eventId === activeEvent.id) {
      return fromList;
    }
    if (
      justCreatedGuest &&
      justCreatedGuest.id === selectedGuestId &&
      justCreatedGuest.eventId === activeEvent.id
    ) {
      return justCreatedGuest;
    }
    return null;
  }, [selectedGuestId, guests, justCreatedGuest, activeEvent.id]);

  const liveSeatPreview = useMemo(
    () => formatSeatDisplay(tableNumber, seatNumber, seatLocation),
    [tableNumber, seatNumber, seatLocation],
  );

  const nameInvalid =
    (nameTouched || singleSubmitted) && guestName.trim().length === 0;

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // RTL tablist: ArrowLeft moves forward (single -> bulk), ArrowRight moves backward (bulk -> single)
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      const nextMode = mode === "single" ? "bulk" : "single";
      setMode(nextMode);
      if (nextMode === "single") {
        singleTabRef.current?.focus();
      } else {
        bulkTabRef.current?.focus();
      }
    } else if (e.key === "Home") {
      e.preventDefault();
      setMode("single");
      singleTabRef.current?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      setMode("bulk");
      bulkTabRef.current?.focus();
    }
  };

  const handleStartNewGuest = () => {
    setSelectedGuestId(null);
    setJustCreatedGuest(null);
    setGuestName("");
    setPhone("");
    setNotes("");
    setSeatWarning(null);
    setSingleError(null);
    setNameTouched(false);
    setSingleSubmitted(false);
    const input = guestNameInputRef.current;
    if (input) {
      input.scrollIntoView({ behavior: "smooth", block: "center" });
      input.focus();
    }
  };

  const handleSingleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSingleSubmitted(true);
    setSingleError(null);
    setSeatWarning(null);

    const trimmedName = guestName.trim();
    if (!trimmedName) {
      guestNameInputRef.current?.focus();
      return;
    }

    setIsCreatingSingle(true);
    try {
      const result = await apiCreateGuest({
        eventId: activeEvent.id,
        guestName: trimmedName,
        tableNumber: tableNumber.trim(),
        seatNumber: seatNumber.trim(),
        seatLocation: seatLocation.trim(),
        category,
        phone: phone.trim(),
        notes: notes.trim(),
      });

      setJustCreatedGuest(result.guest);
      setSelectedGuestId(result.guest.id);

      if (result.seatWarning) {
        setSeatWarning(result.seatWarning);
        onNotify("warning", result.seatWarning);
      } else {
        onNotify("success", `تم إنشاء كارت QR للضيف «${result.guest.guestName}»`);
      }

      // Reset guest name immediately for rapid-fire next guest entry
      setGuestName("");
      setPhone("");
      setNotes("");
      setNameTouched(false);
      setSingleSubmitted(false);

      if (autoIncrementSeat && seatNumber.trim()) {
        setSeatNumber((prev) => incrementSeatNumber(prev));
      }

      await onDataChanged();
      guestNameInputRef.current?.focus();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "تعذر إنشاء كارت الدعوة";
      setSingleError(msg);
      onNotify("error", msg);
    } finally {
      setIsCreatingSingle(false);
    }
  };

  const handleBulkSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBulkError(null);

    if (parsedBulkRows.length === 0) {
      setBulkError("يرجى كتابة اسم ضيف واحد على الأقل في المربع أعلاه");
      return;
    }

    if (parsedBulkRows.length > 500) {
      setBulkError("الحد الأقصى للدفعة الواحدة هو 500 ضيف، يرجى تقسيم القائمة");
      return;
    }

    setIsCreatingBulk(true);
    try {
      const payload: BulkGuestItemInput[] = parsedBulkRows.map(
        ({ guestName: name, tableNumber: tbl, seatNumber: st, seatLocation: loc, category: cat }) => ({
          guestName: name,
          tableNumber: tbl,
          seatNumber: st,
          seatLocation: loc,
          category: cat,
        }),
      );

      const result = await apiBulkCreateGuests(activeEvent.id, payload);
      setLastBulkCreated(result.guests);
      setLastBulkWarnings(result.seatWarnings);
      setBulkEventId(activeEvent.id);
      setBulkText("");

      onNotify(
        "success",
        `تم إنشاء ${result.guests.length} كارت QR موثّق بنجاح!`,
      );
      if (result.seatWarnings.length > 0) {
        onNotify(
          "warning",
          `يوجد ${result.seatWarnings.length} تنبيه لتكرار مقاعد في هذه الدفعة`,
        );
      }

      await onDataChanged();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "تعذر إنشاء قائمة الدعوات";
      setBulkError(msg);
      onNotify("error", msg);
    } finally {
      setIsCreatingBulk(false);
    }
  };

  const visibleBulkCreated =
    bulkEventId === activeEvent.id ? lastBulkCreated : [];

  const handleDownloadBulkZip = async () => {
    if (visibleBulkCreated.length === 0 || zipProgress) return;
    setZipProgress({ done: 0, total: visibleBulkCreated.length });
    try {
      const effectiveOrigin =
        origin || (typeof window !== "undefined" ? window.location.origin : "");
      await downloadBatchZip(
        activeEvent,
        visibleBulkCreated,
        effectiveOrigin,
        (done, total) => setZipProgress({ done, total }),
      );
      onNotify("success", `تم تحميل ${visibleBulkCreated.length} كارت في ملف ZIP`);
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "تعذر تجهيز ملف ZIP",
      );
    } finally {
      setZipProgress(null);
    }
  };

  const handlePrintBulk = async () => {
    if (visibleBulkCreated.length === 0 || isPrintingBulk) return;
    setIsPrintingBulk(true);
    try {
      const effectiveOrigin =
        origin || (typeof window !== "undefined" ? window.location.origin : "");
      await printInvitations(activeEvent, visibleBulkCreated, effectiveOrigin);
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "تعذر فتح نافذة الطباعة",
      );
    } finally {
      setIsPrintingBulk(false);
    }
  };

  const activePassUrl = activeSavedGuest
    ? buildGuestPassUrl("", activeSavedGuest.code, activeSavedGuest.signature)
    : "";

  return (
    <div className="space-y-5">
      {/* Sub-tabs (Single Quick vs Fast Bulk) following modern-web-guidance `tabs` */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e5d9c3]">
        <div
          role="tablist"
          aria-label="طريقة إنشاء كروت QR"
          onKeyDown={handleTabKeyDown}
          className="flex items-center gap-2 overflow-x-auto"
        >
          <button
            ref={singleTabRef}
            id="tab-single-quick"
            type="button"
            role="tab"
            aria-selected={mode === "single"}
            tabIndex={mode === "single" ? 0 : -1}
            onClick={() => setMode("single")}
            className={`relative flex flex-none cursor-pointer items-center gap-2 px-4 py-3 text-sm font-bold transition focus-visible:ring-2 focus-visible:ring-[#b8892e] focus-visible:outline-none ${
              mode === "single"
                ? "text-[#1f1a15] after:absolute after:inset-x-0 after:bottom-0 after:border-b-[3px] after:border-[#b8892e] after:content-['']"
                : "text-[#75624d] hover:text-[#1f1a15]"
            }`}
          >
            <QrCode className="h-4 w-4 text-[#b8892e]" />
            <span>إنشاء فردي سريع</span>
          </button>

          <button
            ref={bulkTabRef}
            id="tab-bulk-quick"
            type="button"
            role="tab"
            aria-selected={mode === "bulk"}
            tabIndex={mode === "bulk" ? 0 : -1}
            onClick={() => setMode("bulk")}
            className={`relative flex flex-none cursor-pointer items-center gap-2 px-4 py-3 text-sm font-bold transition focus-visible:ring-2 focus-visible:ring-[#b8892e] focus-visible:outline-none ${
              mode === "bulk"
                ? "text-[#1f1a15] after:absolute after:inset-x-0 after:bottom-0 after:border-b-[3px] after:border-[#b8892e] after:content-['']"
                : "text-[#75624d] hover:text-[#1f1a15]"
            }`}
          >
            <ListPlus className="h-4 w-4 text-[#b8892e]" />
            <span>إضافة جماعية سريعة (دفعة)</span>
          </button>
        </div>

        <p className="hidden text-xs font-medium text-[#75624d] sm:block">
          كل كارت يحمل توقيعاً رقمياً فريداً لمنع التكرار أو التزوير عند البوابة
        </p>
      </div>

      {/* PANEL 1: Single Quick Mode */}
      <div
        role="tabpanel"
        aria-labelledby="tab-single-quick"
        hidden={mode !== "single"}
      >
        {mode === "single" && (
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
            {/* Form & Template Strip (Start / Right Column on RTL) */}
            <div className="space-y-5 lg:col-span-7">
              <div className="rounded-3xl border border-[#e5d9c3] bg-white p-5 shadow-[0_6px_24px_rgba(31,26,21,0.04)] sm:p-6">
                <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="flex items-center gap-2 text-lg font-bold text-[#1f1a15]">
                      <UserPlus className="h-5 w-5 text-[#b8892e]" />
                      <span>إصدار كارت دعوة QR في ثوانٍ</span>
                    </h3>
                    <p className="mt-0.5 text-sm text-[#75624d]">
                      اكتب اسم الضيف ومكان الكرسي ثم اضغط Enter للإنشاء والحفظ
                      فوراً
                    </p>
                  </div>

                  {activeSavedGuest && (
                    <button
                      type="button"
                      onClick={handleStartNewGuest}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#e0cda8] bg-[#fdf7ea] px-3 py-1.5 text-xs font-bold text-[#8c651d] transition hover:bg-[#f7ebd1]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>إضافة ضيف جديد</span>
                    </button>
                  )}
                </div>

                <form
                  onSubmit={handleSingleSubmit}
                  noValidate
                  className="space-y-5"
                >
                  {/* 1. Guest Name */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="quick-guest-name"
                      className="block text-sm font-bold text-[#1f1a15]"
                    >
                      اسم الفرد / الضيف <span className="text-red-600">*</span>
                    </label>
                    <input
                      ref={guestNameInputRef}
                      id="quick-guest-name"
                      type="text"
                      required
                      autoComplete="off"
                      value={guestName}
                      onChange={(e) => {
                        const val = e.target.value;
                        setGuestName(val);
                        setSingleError(null);
                        if (val.trim().length > 0 && selectedGuestId) {
                          setSelectedGuestId(null);
                        }
                      }}
                      onBlur={() => setNameTouched(true)}
                      aria-invalid={nameInvalid ? "true" : "false"}
                      aria-describedby={
                        nameInvalid ? "quick-guest-name-err" : undefined
                      }
                      placeholder="مثال: محمد حسن"
                      className={`w-full rounded-2xl border-2 bg-[#fffefb] px-4 py-3.5 text-base font-semibold text-[#1f1a15] placeholder:font-normal placeholder:text-[#a89986] transition focus:ring-4 focus:outline-none ${
                        nameInvalid
                          ? "border-red-500 bg-red-50/40 focus:border-red-600 focus:ring-red-100"
                          : "border-[#dfd2bc] focus:border-[#b8892e] focus:ring-[#b8892e]/15"
                      }`}
                    />
                    {nameInvalid && (
                      <p
                        id="quick-guest-name-err"
                        className="flex items-center gap-1.5 text-xs font-semibold text-red-600"
                      >
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        <span>يرجى كتابة اسم الضيف لإنشاء كارت الـ QR</span>
                      </p>
                    )}
                  </div>

                  {/* 2. Seat Location Block */}
                  <div className="space-y-3 rounded-2xl border border-[#efe6d6] bg-[#faf7f1] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-bold text-[#3c3126]">
                        مكان الكرسي والجلوس
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-[#e3d2b1] bg-white px-3 py-0.5 text-xs font-bold text-[#7f5c1a]">
                        <span>سيظهر على الكارت:</span>
                        <span className="text-[#1f1a15]">{liveSeatPreview}</span>
                      </span>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <label
                          htmlFor="quick-table-number"
                          className="block text-xs font-bold text-[#5c4f41]"
                        >
                          رقم الطاولة / الصف
                        </label>
                        <input
                          id="quick-table-number"
                          type="text"
                          value={tableNumber}
                          onChange={(e) => setTableNumber(e.target.value)}
                          placeholder="مثال: طاولة 1"
                          className="w-full rounded-xl border border-[#dfd2bc] bg-white px-3.5 py-2.5 text-sm font-medium text-[#1f1a15] placeholder:text-[#a89986] transition focus:border-[#b8892e] focus:ring-2 focus:ring-[#b8892e]/20 focus:outline-none"
                        />
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="quick-seat-number"
                          className="block text-xs font-bold text-[#5c4f41]"
                        >
                          رقم الكرسي / المقعد
                        </label>
                        <input
                          id="quick-seat-number"
                          type="text"
                          value={seatNumber}
                          onChange={(e) => setSeatNumber(e.target.value)}
                          placeholder="مثال: كرسي 1"
                          className="w-full rounded-xl border border-[#dfd2bc] bg-white px-3.5 py-2.5 text-sm font-medium text-[#1f1a15] placeholder:text-[#a89986] transition focus:border-[#b8892e] focus:ring-2 focus:ring-[#b8892e]/20 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label
                        htmlFor="quick-seat-location"
                        className="block text-xs font-semibold text-[#6b5e50]"
                      >
                        وصف إضافي لمكان الكرسي أو القسم (اختياري)
                      </label>
                      <input
                        id="quick-seat-location"
                        type="text"
                        value={seatLocation}
                        onChange={(e) => setSeatLocation(e.target.value)}
                        placeholder="مثال: القسم الملكي VIP — يمين المسرح"
                        className="w-full rounded-xl border border-[#dfd2bc] bg-white px-3.5 py-2 text-sm text-[#1f1a15] placeholder:text-[#a89986] transition focus:border-[#b8892e] focus:ring-2 focus:ring-[#b8892e]/20 focus:outline-none"
                      />
                    </div>

                    {/* Auto-increment toggle */}
                    <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-[#e6dac4] bg-white px-3.5 py-2.5 text-xs font-bold text-[#3c3126] transition hover:border-[#b8892e]/60">
                      <input
                        type="checkbox"
                        checked={autoIncrementSeat}
                        onChange={(e) => setAutoIncrementSeat(e.target.checked)}
                        className="h-4 w-4 cursor-pointer rounded border-[#cbb99b] accent-[#b8892e]"
                      />
                      <span>
                        زيادة رقم الكرسي تلقائياً بعد كل ضيف{" "}
                        <span className="font-normal text-[#75624d]">
                          (لتسجيل طاولة كاملة بسرعة: اسم ← Enter ← اسم ← Enter)
                        </span>
                      </span>
                    </label>
                  </div>

                  {/* 3. Quick Category Pills */}
                  <fieldset className="space-y-2">
                    <legend className="text-sm font-bold text-[#3c3126]">
                      فئة الضيف
                    </legend>
                    <div className="flex flex-wrap gap-2">
                      {QUICK_CATEGORIES.map((cat) => {
                        const isSelected = category === cat;
                        return (
                          <button
                            key={cat}
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() => setCategory(cat)}
                            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold transition ${
                              isSelected
                                ? "border-[#b8892e] bg-[#1f1a15] text-[#fdf6e7] shadow-xs"
                                : "border-[#dfd2bc] bg-white text-[#5c4f41] hover:border-[#b8892e] hover:bg-[#fdf8ee]"
                            }`}
                          >
                            {isSelected && (
                              <Check className="h-3.5 w-3.5 text-[#e2bc69]" />
                            )}
                            <span>{cat}</span>
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>

                  {/* 4. Optional Collapsible Phone / Notes */}
                  <details className="group rounded-2xl border border-[#efe6d6] bg-[#fcfaf5]">
                    <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-2.5 text-xs font-bold text-[#6b5e50] hover:text-[#1f1a15]">
                      <span>إضافة رقم الواتساب أو ملاحظات (اختياري)</span>
                      <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
                    </summary>
                    <div className="grid grid-cols-1 gap-3 border-t border-[#efe6d6] px-4 py-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <label
                          htmlFor="quick-phone"
                          className="block text-xs font-semibold text-[#5c4f41]"
                        >
                          رقم الواتساب / الهاتف
                        </label>
                        <input
                          id="quick-phone"
                          type="tel"
                          dir="ltr"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="01012345678"
                          className="w-full rounded-xl border border-[#dfd2bc] bg-white px-3 py-2 text-left text-sm text-[#1f1a15] placeholder:text-[#a89986] focus:border-[#b8892e] focus:ring-2 focus:ring-[#b8892e]/20 focus:outline-none"
                        />
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor="quick-notes"
                          className="block text-xs font-semibold text-[#5c4f41]"
                        >
                          ملاحظات إضافية
                        </label>
                        <input
                          id="quick-notes"
                          type="text"
                          value={notes}
                          onChange={(e) => setNotes(e.target.value)}
                          placeholder="مثال: ضيف شرف / مرافق واحد"
                          className="w-full rounded-xl border border-[#dfd2bc] bg-white px-3 py-2 text-sm text-[#1f1a15] placeholder:text-[#a89986] focus:border-[#b8892e] focus:ring-2 focus:ring-[#b8892e]/20 focus:outline-none"
                        />
                      </div>
                    </div>
                  </details>

                  {/* Non-blocking Seat Conflict Warning */}
                  {seatWarning && (
                    <div
                      role="status"
                      className="flex items-start justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900"
                    >
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                        <span>{seatWarning}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSeatWarning(null)}
                        aria-label="إخفاء التنبيه"
                        className="cursor-pointer rounded-lg p-1 text-amber-700 hover:bg-amber-100"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  )}

                  {/* Error Banner */}
                  {singleError && (
                    <div
                      role="alert"
                      className="flex items-center gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
                    >
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      <span>{singleError}</span>
                    </div>
                  )}

                  {/* Primary Submit Button */}
                  <button
                    type="submit"
                    disabled={isCreatingSingle}
                    className="flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-2xl bg-gradient-to-l from-[#b8892e] to-[#a17522] px-6 py-4 text-base font-extrabold text-white shadow-[0_8px_20px_rgba(184,137,46,0.28)] transition hover:from-[#a87b26] hover:to-[#8f661c] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-65"
                  >
                    {isCreatingSingle ? (
                      <>
                        <Loader2 className="h-5 w-5 animate-spin" />
                        <span>جاري توليد كارت الـ QR الموثّق...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-5 w-5" />
                        <span>إنشاء وحفظ كارت QR</span>
                      </>
                    )}
                  </button>
                </form>
              </div>

              {/* Quick Template Mini-Strip */}
              <div className="rounded-3xl border border-[#e5d9c3] bg-white p-5 shadow-xs">
                <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Palette className="h-4 w-4 text-[#b8892e]" />
                    <h4 className="text-sm font-bold text-[#1f1a15]">
                      تغيير قالب كارت الـ QR بضغطة واحدة
                    </h4>
                    {isSwitchingTemplate && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#b8892e]" />
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenDesignStudio("colors-qr")}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[#e2cfa7] bg-[#fdf8ee] px-3 py-1.5 text-xs font-bold text-[#8c651d] transition hover:bg-[#f7ebd1] focus-visible:ring-2 focus-visible:ring-[#b8892e] focus-visible:outline-none"
                  >
                    <span>تخصيص الألوان والخطوط</span>
                    <ArrowLeft className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {TEMPLATE_LIST.map((tpl) => {
                    const isActive = activeEvent.design.templateId === tpl.id;
                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        disabled={isSwitchingTemplate}
                        aria-pressed={isActive}
                        onClick={() => void onQuickSelectTemplate(tpl.id)}
                        className={`flex cursor-pointer items-center justify-between gap-2 rounded-2xl border-2 px-3 py-2.5 text-right transition disabled:opacity-60 ${
                          isActive
                            ? "border-[#b8892e] bg-[#fdf7e9] shadow-xs"
                            : "border-[#eee5d7] bg-[#fffefb] hover:border-[#d5c19b]"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1">
                            {tpl.previewColors.map((hex, i) => (
                              <span
                                key={`${tpl.id}-dot-${i}`}
                                className="h-3 w-3 rounded-full border border-black/15"
                                style={{ backgroundColor: hex }}
                              />
                            ))}
                          </div>
                          <p className="mt-1 truncate text-xs font-bold text-[#1f1a15]">
                            {tpl.nameAr}
                          </p>
                        </div>
                        {isActive && (
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#b8892e] text-white">
                            <Check className="h-3 w-3" />
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Recent Created Guests Strip */}
              {recentGuests.length > 0 && (
                <div className="rounded-3xl border border-[#e5d9c3] bg-white p-5 shadow-xs">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h4 className="text-sm font-bold text-[#1f1a15]">
                      آخر الدعوات المُنشأة ({guests.length})
                    </h4>
                    <button
                      type="button"
                      onClick={onOpenGuestsTab}
                      className="cursor-pointer text-xs font-bold text-[#9c7120] hover:underline"
                    >
                      عرض كل الضيوف ←
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {recentGuests.map((g) => {
                      const isSelected = activeSavedGuest?.id === g.id;
                      const shortSeat = formatSeatDisplay(
                        g.tableNumber,
                        g.seatNumber,
                        g.seatLocation,
                      );
                      return (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => setSelectedGuestId(g.id)}
                          aria-pressed={isSelected}
                          className={`inline-flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-right text-xs transition ${
                            isSelected
                              ? "border-[#b8892e] bg-[#fdf6e7] font-bold text-[#1f1a15] ring-2 ring-[#b8892e]/20"
                              : "border-[#ebe2d2] bg-[#faf7f2] font-semibold text-[#3c3126] hover:border-[#b8892e]/60 hover:bg-white"
                          }`}
                        >
                          {g.checkedIn && (
                            <CheckCircle2
                              aria-label="تم الدخول"
                              className="h-3.5 w-3.5 shrink-0 text-emerald-600"
                            />
                          )}
                          <span className="max-w-[140px] truncate">
                            {g.guestName}
                          </span>
                          <span className="max-w-[110px] truncate rounded-md bg-white/80 px-1.5 py-0.5 text-[11px] font-medium text-[#75624d]">
                            {shortSeat}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Sticky Live Instant QR Card Preview (End / Left Column on RTL) */}
            <div className="lg:sticky lg:top-24 lg:col-span-5">
              <div className="rounded-3xl border border-[#e5d9c3] bg-gradient-to-b from-white to-[#faf6ee] p-5 shadow-[0_10px_30px_rgba(31,26,21,0.06)]">
                {activeSavedGuest ? (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/90 px-3.5 py-2.5">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-800">
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                        <span>كارت QR موثّق وجاهز للإرسال</span>
                      </span>

                      <button
                        type="button"
                        onClick={handleStartNewGuest}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-xs font-bold text-[#1f1a15] shadow-xs transition hover:bg-[#fdf6e7]"
                      >
                        <Plus className="h-3.5 w-3.5 text-[#b8892e]" />
                        <span>إضافة ضيف جديد</span>
                      </button>
                    </div>

                    <QrCardPreview
                      event={activeEvent}
                      guest={{
                        guestName: activeSavedGuest.guestName,
                        seatLocation: formatSeatDisplay(
                          activeSavedGuest.tableNumber,
                          activeSavedGuest.seatNumber,
                          activeSavedGuest.seatLocation,
                        ),
                        code: activeSavedGuest.code,
                        signature: activeSavedGuest.signature,
                        checkedIn: activeSavedGuest.checkedIn,
                        checkedInAt: activeSavedGuest.checkedInAt,
                        category: activeSavedGuest.category,
                      }}
                      design={activeEvent.design}
                      origin={origin}
                      isPreviewDraft={false}
                      showCheckedInStamp={true}
                      showActions={true}
                      onCopySuccess={(msg) => onNotify("success", msg)}
                    />

                    <div className="flex items-center justify-between gap-2 border-t border-[#ece2d1] pt-3 text-xs">
                      <span className="font-mono font-semibold text-[#75624d]" dir="ltr">
                        {activeSavedGuest.code}
                      </span>
                      <a
                        href={activePassUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex cursor-pointer items-center gap-1 font-bold text-[#8c651d] hover:underline"
                      >
                        <span>معاينة رابط الضيف</span>
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </div>

                    <button
                      type="button"
                      onClick={handleStartNewGuest}
                      className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border-2 border-[#e2cfa7] bg-[#fdf7ea] px-4 py-3 text-sm font-extrabold text-[#7f5c1a] transition hover:border-[#b8892e] hover:bg-[#f8ecd1] focus-visible:ring-2 focus-visible:ring-[#b8892e] focus-visible:outline-none"
                    >
                      <Plus className="h-4 w-4 text-[#b8892e]" />
                      <span>إضافة ضيف آخر +</span>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2 rounded-2xl border border-[#e7d9bf] bg-[#fdf8ee] px-3.5 py-2.5">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#8c651d]">
                        <Sparkles className="h-4 w-4 text-[#b8892e]" />
                        <span>معاينة مباشرة أثناء الكتابة</span>
                      </span>
                      <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-[#75624d]">
                        مسودة
                      </span>
                    </div>

                    <QrCardPreview
                      event={activeEvent}
                      guest={{
                        guestName: guestName.trim() || "اسم الضيف سيظهر هنا",
                        seatLocation: liveSeatPreview,
                        code: "DW-DEMO-2026",
                        category,
                      }}
                      design={activeEvent.design}
                      origin={origin}
                      isPreviewDraft={true}
                      showActions={false}
                    />

                    <p className="text-center text-xs leading-relaxed text-[#75624d]">
                      اضغط{" "}
                      <strong className="text-[#1f1a15]">
                        «إنشاء وحفظ كارت QR»
                      </strong>{" "}
                      لتوليد التوقيع الرقمي وتفعيل أزرار التحميل والطباعة
                      والمشاركة عبر واتساب.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* PANEL 2: Fast Bulk Add Mode */}
      <div
        role="tabpanel"
        aria-labelledby="tab-bulk-quick"
        hidden={mode !== "bulk"}
      >
        {mode === "bulk" && (
          <div className="space-y-5">
            {/* Bulk Creation Success Banner */}
            {visibleBulkCreated.length > 0 && (
              <div className="rounded-3xl border-2 border-emerald-300 bg-emerald-50/90 p-5 shadow-sm">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-3">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-600 text-white shadow-xs">
                      <CheckCircle2 className="h-6 w-6" />
                    </span>
                    <div>
                      <h3 className="text-base font-extrabold text-emerald-950">
                        تم إنشاء {visibleBulkCreated.length} كارت QR موثّق
                        بنجاح!
                      </h3>
                      <p className="mt-0.5 text-sm text-emerald-800">
                        يمكنك الآن تحميل جميع الكروت دفعة واحدة أو طباعتها فوراً
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={handleDownloadBulkZip}
                      disabled={Boolean(zipProgress)}
                      className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-emerald-800 disabled:opacity-65"
                    >
                      {zipProgress ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>
                            جاري التجهيز {zipProgress.done} /{" "}
                            {zipProgress.total}...
                          </span>
                        </>
                      ) : (
                        <>
                          <Download className="h-4 w-4" />
                          <span>تحميل جميع الكروت (ZIP)</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handlePrintBulk}
                      disabled={isPrintingBulk}
                      className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-emerald-300 bg-white px-4 py-2.5 text-sm font-bold text-emerald-900 transition hover:bg-emerald-100/60 disabled:opacity-65"
                    >
                      {isPrintingBulk ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Printer className="h-4 w-4" />
                      )}
                      <span>طباعة جميع الكروت</span>
                    </button>

                    <button
                      type="button"
                      onClick={onOpenGuestsTab}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-100/70 px-3.5 py-2.5 text-sm font-bold text-emerald-900 transition hover:bg-emerald-200/70"
                    >
                      <Users className="h-4 w-4" />
                      <span>عرض الضيوف</span>
                    </button>
                  </div>
                </div>

                {lastBulkWarnings.length > 0 && (
                  <details className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950">
                    <summary className="flex cursor-pointer items-center gap-2 font-bold">
                      <AlertTriangle className="h-4 w-4 text-amber-600" />
                      <span>
                        تنبيهات تكرار المقاعد ({lastBulkWarnings.length}) — اضغط
                        للعرض
                      </span>
                    </summary>
                    <ul className="mt-2 list-disc space-y-1 pr-5">
                      {lastBulkWarnings.map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
              {/* Bulk Input Card */}
              <form
                onSubmit={handleBulkSubmit}
                className="space-y-4 rounded-3xl border border-[#e5d9c3] bg-white p-5 shadow-xs sm:p-6 lg:col-span-7"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-lg font-bold text-[#1f1a15]">
                      إضافة قائمة ضيوف دفعة واحدة
                    </h3>
                    <p className="mt-0.5 text-sm text-[#75624d]">
                      اكتب كل ضيف في سطر مستقل، وافصل بين الاسم ومكان الكرسي
                      بـ{" "}
                      <code className="rounded bg-[#f6efe2] px-1.5 py-0.5 font-mono text-xs text-[#1f1a15]">
                        -
                      </code>{" "}
                      أو{" "}
                      <code className="rounded bg-[#f6efe2] px-1.5 py-0.5 font-mono text-xs text-[#1f1a15]">
                        |
                      </code>{" "}
                      أو فاصلة
                    </p>
                  </div>

                  {!bulkText.trim() && (
                    <button
                      type="button"
                      onClick={() => setBulkText(BULK_PLACEHOLDER)}
                      className="cursor-pointer rounded-xl border border-[#e2cfa7] bg-[#fdf8ee] px-3 py-1.5 text-xs font-bold text-[#8c651d] transition hover:bg-[#f7ebd1]"
                    >
                      إدراج مثال جاهز
                    </button>
                  )}
                </div>

                {/* Default batch category */}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold text-[#5c4f41]">
                    الفئة الافتراضية للدفعة:
                  </span>
                  {QUICK_CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      aria-pressed={bulkCategory === cat}
                      onClick={() => setBulkCategory(cat)}
                      className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-bold transition ${
                        bulkCategory === cat
                          ? "border-[#b8892e] bg-[#1f1a15] text-[#fdf6e7]"
                          : "border-[#dfd2bc] bg-white text-[#5c4f41] hover:border-[#b8892e]"
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="bulk-guests-textarea"
                    className="block text-sm font-bold text-[#3c3126]"
                  >
                    قائمة الضيوف (سطر لكل ضيف)
                  </label>
                  <p id="bulk-format-hint" className="text-xs text-[#75624d]">
                    مثال: أحمد سامي - طاولة 2 - كرسي 1 &nbsp;|&nbsp; كريم محمود
                    | VIP صف أول مقعد 5
                  </p>
                  <textarea
                    id="bulk-guests-textarea"
                    rows={8}
                    value={bulkText}
                    onChange={(e) => {
                      setBulkText(e.target.value);
                      setBulkError(null);
                    }}
                    aria-describedby="bulk-format-hint"
                    placeholder={BULK_PLACEHOLDER}
                    className="w-full rounded-2xl border-2 border-[#dfd2bc] bg-[#fffefb] p-4 text-sm leading-7 text-[#1f1a15] placeholder:text-[#a89986] focus:border-[#b8892e] focus:ring-4 focus:ring-[#b8892e]/15 focus:outline-none"
                  />
                </div>

                {bulkError && (
                  <div
                    role="alert"
                    className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm font-medium text-red-700"
                  >
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>{bulkError}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <span className="text-sm font-bold text-[#5c4f41]">
                    تم التعرف على{" "}
                    <span className="text-[#b8892e]">
                      {parsedBulkRows.length}
                    </span>{" "}
                    ضيف
                  </span>

                  <button
                    type="submit"
                    disabled={isCreatingBulk || parsedBulkRows.length === 0}
                    className="inline-flex cursor-pointer items-center gap-2 rounded-2xl bg-gradient-to-l from-[#b8892e] to-[#a17522] px-6 py-3.5 text-sm font-extrabold text-white shadow-md transition hover:from-[#a87b26] hover:to-[#8f661c] disabled:cursor-not-allowed disabled:opacity-55"
                  >
                    {isCreatingBulk ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>جاري إنشاء الدعوات...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-4 w-4" />
                        <span>
                          إنشاء جميع الدعوات ({parsedBulkRows.length})
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </form>

              {/* Live Parsed Preview Table */}
              <div className="rounded-3xl border border-[#e5d9c3] bg-white p-5 shadow-xs lg:col-span-5">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h4 className="text-sm font-bold text-[#1f1a15]">
                    معاينة القائمة قبل الإنشاء
                  </h4>
                  <span className="rounded-full bg-[#fdf6e7] px-2.5 py-0.5 text-xs font-bold text-[#8c651d]">
                    {parsedBulkRows.length} سطر
                  </span>
                </div>

                {parsedBulkRows.length === 0 ? (
                  <div className="flex min-h-[240px] flex-col items-center justify-center rounded-2xl border border-dashed border-[#dfd2bc] bg-[#faf7f2] p-6 text-center">
                    <ListPlus className="mb-2 h-8 w-8 text-[#c3ae8a]" />
                    <p className="text-sm font-bold text-[#5c4f41]">
                      اكتب أو الصق أسماء الضيوف هنا
                    </p>
                    <p className="mt-1 text-xs text-[#8a7a68]">
                      سيتم تحليل الأسماء وأرقام الطاولات والمقاعد تلقائياً
                      وعرضها للمراجعة فوراً
                    </p>
                  </div>
                ) : (
                  <div
                    tabIndex={0}
                    role="region"
                    aria-label="معاينة الضيوف المراد إضافتهم"
                    className="max-h-[340px] overflow-auto rounded-2xl border border-[#eee5d7]"
                  >
                    <table className="w-full border-separate border-spacing-0 text-right text-xs">
                      <thead className="sticky top-0 z-10 bg-[#faf5ea] text-[#5c4f41]">
                        <tr>
                          <th scope="col" className="border-b border-[#ece2d1] px-3 py-2.5 font-bold">
                            #
                          </th>
                          <th scope="col" className="border-b border-[#ece2d1] px-3 py-2.5 font-bold">
                            اسم الضيف
                          </th>
                          <th scope="col" className="border-b border-[#ece2d1] px-3 py-2.5 font-bold">
                            مكان الكرسي
                          </th>
                          <th scope="col" className="border-b border-[#ece2d1] px-3 py-2.5 font-bold">
                            الفئة
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#f2ebdf]">
                        {parsedBulkRows.map((row, idx) => (
                          <tr key={`${row.guestName}-${idx}`} className="bg-white">
                            <td className="px-3 py-2 font-mono text-[#8a7a68]">
                              {idx + 1}
                            </td>
                            <th
                              scope="row"
                              className="px-3 py-2 font-bold text-[#1f1a15]"
                            >
                              {row.guestName}
                            </th>
                            <td className="px-3 py-2 text-[#5c4f41]">
                              {row.displaySeat}
                            </td>
                            <td className="px-3 py-2">
                              <span className="inline-block rounded-full bg-[#faf5ea] px-2 py-0.5 text-[11px] font-semibold text-[#7f5c1a]">
                                {row.category}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
