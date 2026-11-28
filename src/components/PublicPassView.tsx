"use client";

import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Info,
  Loader2,
  MapPin,
  QrCode,
  ScanLine,
  ShieldCheck,
  ShieldX,
  Sparkles,
  Tag,
  Ticket,
  UserCheck,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { QrCardPreview } from "@/components/QrCardPreview";
import { buildCompactQrPayload, formatSeatDisplay } from "@/lib/qr-payload";
import { playCheckInSound, unlockAudioContext } from "@/lib/sound-feedback";
import type {
  ApiResponse,
  CheckInResult,
  EventRecord,
  PassLookupResult,
} from "@/lib/types";

export interface PublicPassViewProps {
  initialPass: PassLookupResult;
  rawSig: string | null;
}

const ARABIC_MONTHS = [
  "يناير",
  "فبراير",
  "مارس",
  "أبريل",
  "مايو",
  "يونيو",
  "يوليو",
  "أغسطس",
  "سبتمبر",
  "أكتوبر",
  "نوفمبر",
  "ديسمبر",
] as const;

function formatEventDateDeterministic(dateStr: string): string {
  const trimmed = dateStr.trim();
  if (!trimmed) {
    return "";
  }
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return trimmed;
  }
  const year = Number.parseInt(match[1], 10);
  const monthIdx = Number.parseInt(match[2], 10) - 1;
  const day = Number.parseInt(match[3], 10);
  const monthName = ARABIC_MONTHS[monthIdx];
  if (!monthName || Number.isNaN(day) || Number.isNaN(year)) {
    return trimmed;
  }
  return `${day} ${monthName} ${year}`;
}

function formatEventTimeDeterministic(timeStr: string): string {
  const trimmed = timeStr.trim();
  if (!trimmed) {
    return "";
  }
  const match = trimmed.match(/^(\d{1,2}):(\d{2})/);
  if (!match) {
    return trimmed;
  }
  const hours24 = Number.parseInt(match[1], 10);
  const minutes = match[2];
  if (Number.isNaN(hours24) || hours24 < 0 || hours24 > 23) {
    return trimmed;
  }
  const period = hours24 >= 12 ? "مساءً" : "صباحاً";
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${minutes} ${period}`;
}

function formatArabicDateTime(iso?: string | null): string {
  if (!iso) {
    return "";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  try {
    return new Intl.DateTimeFormat("ar-EG", {
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
  } catch {
    return date.toLocaleString("ar");
  }
}

function formatOccasionHeadline(event: EventRecord): string {
  if (event.eventType === "wedding" && event.groomName && event.brideName) {
    return `${event.groomName} & ${event.brideName}`;
  }
  return (
    event.eventTitle ||
    [event.groomName, event.brideName].filter(Boolean).join(" & ") ||
    "دعوة خاصة"
  );
}

const subscribeToOrigin = () => () => {};
const getClientOriginSnapshot = () =>
  typeof window !== "undefined" ? window.location.origin : "";
const getServerOriginSnapshot = () => "";

export function PublicPassView({ initialPass, rawSig }: PublicPassViewProps) {
  const [passData, setPassData] = useState<PassLookupResult>(initialPass);
  const origin = useSyncExternalStore(
    subscribeToOrigin,
    getClientOriginSnapshot,
    getServerOriginSnapshot,
  );
  const [isCheckingIn, setIsCheckingIn] = useState<boolean>(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [copyMessage, setCopyMessage] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const { guest, event, signatureProvided, signatureValid, verifiedOwner } =
    passData;

  const isTamperedSignature = signatureProvided && !signatureValid;
  const seatDisplay = formatSeatDisplay(
    guest.tableNumber,
    guest.seatNumber,
    guest.seatLocation,
  );
  const occasionHeadline = formatOccasionHeadline(event);
  const formattedDate = formatEventDateDeterministic(event.eventDate);
  const formattedTime = formatEventTimeDeterministic(event.eventTime);
  const hasSignedQr = Boolean(guest.signature);

  const previewEvent = useMemo(
    () => ({
      eventType: event.eventType,
      groomName: event.groomName,
      brideName: event.brideName,
      eventTitle: event.eventTitle,
      hallName: event.hallName,
      eventDate: event.eventDate,
      eventTime: event.eventTime,
      welcomeNote: event.welcomeNote,
    }),
    [
      event.eventType,
      event.groomName,
      event.brideName,
      event.eventTitle,
      event.hallName,
      event.eventDate,
      event.eventTime,
      event.welcomeNote,
    ],
  );

  const previewGuest = useMemo(
    () => ({
      guestName: guest.guestName,
      seatLocation: seatDisplay,
      code: guest.code,
      signature: guest.signature || undefined,
      checkedIn: isTamperedSignature ? false : guest.checkedIn,
      checkedInAt: isTamperedSignature ? null : guest.checkedInAt,
      category: guest.category,
    }),
    [
      guest.guestName,
      seatDisplay,
      guest.code,
      guest.signature,
      guest.checkedIn,
      guest.checkedInAt,
      guest.category,
      isTamperedSignature,
    ],
  );

  const handleCopySuccess = (msg: string) => {
    setCopyMessage(msg || "تم نسخ رابط الدعوة بنجاح");
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopyMessage(null);
    }, 3500);
  };

  const handleGateCheckIn = async () => {
    if (isCheckingIn || !verifiedOwner || guest.checkedIn) {
      return;
    }

    unlockAudioContext();
    setIsCheckingIn(true);
    setActionError(null);
    setActionNotice(null);

    try {
      const sigToUse = (rawSig || guest.signature || "").trim();
      const payload = sigToUse
        ? buildCompactQrPayload(guest.code, sigToUse)
        : guest.code;

      const response = await fetch("/api/checkin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          payload,
          mode: "checkin",
        }),
      });

      const json = (await response.json()) as ApiResponse<CheckInResult>;

      if (!response.ok || !json.ok) {
        const message = !json.ok
          ? json.error
          : "تعذر تأكيد تسجيل الدخول الآن. يرجى المحاولة مجدداً.";
        setActionError(message);
        playCheckInSound("error");
        return;
      }

      const outcome = json.data;
      if (outcome.status === "SUCCESS_CHECKED_IN" && outcome.guest) {
        playCheckInSound("success");
        setPassData((prev) => ({
          ...prev,
          guest: outcome.guest ?? prev.guest,
          event: outcome.event ?? prev.event,
        }));
        setActionNotice(
          "تم تأكيد دخول الضيف بنجاح وتحديث حالة الدعوة فوراً ✓",
        );
        return;
      }

      if (outcome.status === "ALREADY_CHECKED_IN" && outcome.guest) {
        playCheckInSound("warning");
        setPassData((prev) => ({
          ...prev,
          guest: outcome.guest ?? prev.guest,
          event: outcome.event ?? prev.event,
        }));
        setActionNotice(outcome.message);
        return;
      }

      playCheckInSound("error");
      setActionError(outcome.message || "تعذر التحقق من صلاحية هذه الدعوة.");
    } catch {
      playCheckInSound("error");
      setActionError("حدث خطأ في الاتصال بالشبكة أثناء تسجيل الدخول.");
    } finally {
      setIsCheckingIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#faf7f2] text-[#1f1a15]">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 border-b border-[#e7dfd3] bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-3.5 py-2.5 sm:gap-3 sm:px-6 sm:py-3">
          <Link
            href="/"
            className="flex min-w-0 cursor-pointer items-center gap-2 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] sm:gap-2.5"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#1f1a15] text-[#e8c67a] shadow-xs sm:h-10 sm:w-10">
              <QrCode className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-black text-[#1f1a15] sm:text-base">
                دعوتي QR
              </p>
              <p className="hidden text-xs text-[#6b5e50] sm:block">
                بطاقة دعوة رقمية موثّقة
              </p>
            </div>
          </Link>

          <nav
            aria-label="روابط التنقل السريع"
            className="flex shrink-0 items-center gap-1.5 sm:gap-2.5"
          >
            <Link
              href="/scan"
              className="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#1f1a15] px-3 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-[#342c24] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] sm:px-4 sm:text-sm"
            >
              <ScanLine
                className="h-4 w-4 shrink-0 text-[#e8c67a]"
                aria-hidden="true"
              />
              <span>بوابة المسح</span>
            </Link>
            <Link
              href="/"
              className="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#d8c8ad] bg-[#faf7f2] px-3 py-2 text-xs font-bold text-[#1f1a15] transition hover:border-[#b8892e] hover:bg-[#f2eadc] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] sm:px-4 sm:text-sm"
            >
              <ArrowRight
                className="h-4 w-4 shrink-0 text-[#9a6f20]"
                aria-hidden="true"
              />
              <span>لوحة التحكم</span>
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-5 px-3.5 py-5 sm:space-y-6 sm:px-6 sm:py-8">
        {/* Polite Toast for Copy / Status Announcements */}
        <div role="status" aria-live="polite" aria-atomic="true">
          {copyMessage && (
            <div className="flex items-center justify-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-900 shadow-xs">
              <CheckCircle2
                className="h-4 w-4 shrink-0 text-emerald-600"
                aria-hidden="true"
              />
              <span>{copyMessage}</span>
            </div>
          )}
        </div>

        {/* Top Verification Status Hero */}
        <section aria-label="حالة التحقق من الدعوة">
          {isTamperedSignature ? (
            <div
              role="alert"
              className="rounded-2xl border-2 border-rose-500 bg-gradient-to-l from-rose-50 via-rose-50/70 to-white p-5 shadow-md shadow-rose-900/10 sm:p-6"
            >
              <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
                <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-rose-600 text-white shadow-md">
                  <ShieldX className="h-9 w-9" aria-hidden="true" />
                </div>
                <div className="space-y-1">
                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-700 px-3 py-0.5 text-xs font-extrabold text-white">
                    تنبيه أمني
                  </span>
                  <h1 className="text-xl font-black text-rose-950 sm:text-2xl">
                    تحذير: توقيع QR غير صالح أو تم التلاعب بالرابط
                  </h1>
                  <p className="text-sm font-semibold text-rose-800">
                    لا يطابق هذا الرابط التوقيع التشفيري الرسمي للدعوة. يرجى
                    التحقق من بطاقة الضيف الأصلية عند البوابة قبل السماح بالدخول.
                  </p>
                </div>
              </div>
            </div>
          ) : guest.checkedIn ? (
            <div
              aria-live="polite"
              className="rounded-2xl border-2 border-emerald-500 bg-gradient-to-l from-emerald-600 to-emerald-700 p-5 text-white shadow-lg shadow-emerald-900/15 sm:p-6"
            >
              <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-4 sm:items-center">
                  <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-white text-emerald-600 shadow-md">
                    <CheckCircle2
                      className="h-10 w-10 stroke-[2.5]"
                      aria-hidden="true"
                    />
                  </div>
                  <div className="space-y-1">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-900/45 px-3 py-0.5 text-xs font-extrabold text-emerald-50 ring-1 ring-white/25">
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>تم التحقق من الهوية التشفيرية</span>
                    </span>
                    <h1 className="text-xl font-black text-white sm:text-2xl">
                      ✓ تم الدخول بنجاح — صاحب الـ QR معتمد
                    </h1>
                    {guest.checkedInAt && (
                      <p className="text-sm font-semibold text-emerald-50">
                        وقت تسجيل الدخول:{" "}
                        <time
                          dateTime={guest.checkedInAt}
                          suppressHydrationWarning
                          className="font-extrabold underline decoration-emerald-200 underline-offset-4"
                        >
                          {formatArabicDateTime(guest.checkedInAt)}
                        </time>
                      </p>
                    )}
                  </div>
                </div>

                <div className="rounded-xl bg-white/15 px-4 py-2.5 text-center backdrop-blur-xs">
                  <p className="text-xs font-semibold text-emerald-100">
                    مرات المسح
                  </p>
                  <p className="text-xl font-black text-white">
                    {guest.scanCount}
                  </p>
                </div>
              </div>
            </div>
          ) : verifiedOwner ? (
            <div className="rounded-2xl border-2 border-emerald-500/80 bg-gradient-to-l from-[#fffdf8] via-emerald-50/70 to-[#f9f1df] p-5 shadow-md shadow-emerald-900/5 sm:p-6">
              <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
                <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-emerald-600 text-white shadow-md shadow-emerald-600/25">
                  <ShieldCheck className="h-9 w-9" aria-hidden="true" />
                </div>
                <div className="space-y-1">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#b8892e]/15 px-3 py-0.5 text-xs font-extrabold text-[#8c6317] ring-1 ring-[#b8892e]/30">
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>توقيع رقمي أصلي ومطابق</span>
                  </span>
                  <h1 className="text-xl font-black text-[#1f1a15] sm:text-2xl">
                    ✓ دعوة أصلية ومعتمدة — جاهزة للدخول عند البوابة
                  </h1>
                  <p className="text-sm font-medium text-[#5a4e42]">
                    أهلاً بك يا{" "}
                    <span className="font-extrabold text-[#1f1a15]">
                      {guest.guestName}
                    </span>
                    . يُرجى إبراز رمز QR عند مدخل القاعة لتسجيل الدخول الفوري.
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-[#dfd2be] bg-[#f7f1e7] p-5 shadow-xs sm:p-6">
              <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-white text-[#9a6f20] ring-1 ring-[#e2d4bc]">
                  <Info className="h-7 w-7" aria-hidden="true" />
                </div>
                <div className="space-y-1">
                  <h1 className="text-lg font-black text-[#1f1a15] sm:text-xl">
                    دعوة مسجلة — يُفضّل مسح رمز QR الأصلي للتحقق التشفيري
                  </h1>
                  <p className="text-sm text-[#5a4e42]">
                    تم فتح البطاقة عبر الكود فقط بدون التوقيع الرقمي. للتحقق
                    التشفيري الكامل وتأكيد الدخول، يُنصح بمسح بطاقة الـ QR
                    الأصلية.
                  </p>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Main Content Grid: Details + Gate Check-In Box | Live QrCardPreview */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Structured Invitation Details + Gate Staff Check-In Box */}
          <div className="space-y-6 lg:col-span-6">
            <section
              aria-labelledby="invitation-details-heading"
              className="rounded-2xl border border-[#e7dfd3] bg-white p-5 shadow-sm sm:p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#f0e9de] pb-4">
                <div>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#faf7f2] px-3 py-1 text-xs font-extrabold text-[#9a6f20] ring-1 ring-[#e2d4bc]">
                    {event.eventType === "wedding" ? "حفل زفاف" : "حفلة خاصة"}
                  </span>
                  <h2
                    id="invitation-details-heading"
                    className="mt-2 font-amiri text-2xl font-bold text-[#1f1a15] sm:text-3xl"
                  >
                    {occasionHeadline}
                  </h2>
                  {event.eventTitle &&
                    event.eventTitle !== occasionHeadline && (
                      <p className="mt-0.5 text-sm font-medium text-[#6b5e50]">
                        {event.eventTitle}
                      </p>
                    )}
                </div>
              </div>

              {/* Guest Name + Prominent Seat Badge */}
              <div className="mt-5 space-y-3">
                <div className="rounded-xl border border-[#e7dfd3] bg-[#faf7f2] p-4">
                  <p className="text-xs font-bold text-[#6b5e50]">اسم الضيف</p>
                  <p className="mt-1 break-words text-xl font-black text-[#1f1a15] sm:text-2xl">
                    {guest.guestName}
                  </p>
                </div>

                <div className="rounded-xl border-2 border-[#d4b06a] bg-gradient-to-l from-[#fffdf7] to-[#faf2e1] p-4">
                  <p className="flex items-center gap-1.5 text-xs font-extrabold text-[#8c6317]">
                    <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>مكان الكرسي والمقعد</span>
                  </p>
                  <p className="mt-1.5 break-words text-lg font-black text-[#1f1a15] sm:text-xl">
                    {seatDisplay}
                  </p>
                </div>
              </div>

              {/* Structured Event & Guest Metadata Grid */}
              <dl className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-[#efe8dd] bg-white p-3.5">
                  <dt className="flex items-center gap-1.5 text-xs font-bold text-[#6b5e50]">
                    <Building2
                      className="h-3.5 w-3.5 text-[#b8892e]"
                      aria-hidden="true"
                    />
                    <span>اسم القاعة</span>
                  </dt>
                  <dd className="mt-1 text-sm font-extrabold text-[#1f1a15]">
                    {event.hallName}
                  </dd>
                </div>

                {(formattedDate || formattedTime) && (
                  <div className="rounded-xl border border-[#efe8dd] bg-white p-3.5">
                    <dt className="flex items-center gap-1.5 text-xs font-bold text-[#6b5e50]">
                      <Calendar
                        className="h-3.5 w-3.5 text-[#b8892e]"
                        aria-hidden="true"
                      />
                      <span>الموعد</span>
                    </dt>
                    <dd className="mt-1 text-sm font-extrabold text-[#1f1a15]">
                      {[formattedDate, formattedTime]
                        .filter(Boolean)
                        .join(" • ")}
                    </dd>
                  </div>
                )}

                <div className="rounded-xl border border-[#efe8dd] bg-white p-3.5">
                  <dt className="flex items-center gap-1.5 text-xs font-bold text-[#6b5e50]">
                    <Tag
                      className="h-3.5 w-3.5 text-[#b8892e]"
                      aria-hidden="true"
                    />
                    <span>فئة الضيف</span>
                  </dt>
                  <dd className="mt-1 text-sm font-extrabold text-[#1f1a15]">
                    {guest.category || "عام"}
                  </dd>
                </div>

                <div className="rounded-xl border border-[#efe8dd] bg-white p-3.5">
                  <dt className="flex items-center gap-1.5 text-xs font-bold text-[#6b5e50]">
                    <Ticket
                      className="h-3.5 w-3.5 text-[#b8892e]"
                      aria-hidden="true"
                    />
                    <span>كود الدعوة</span>
                  </dt>
                  <dd
                    dir="ltr"
                    className="mt-1 text-right font-mono text-sm font-extrabold text-[#1f1a15]"
                  >
                    {guest.code}
                  </dd>
                </div>
              </dl>

              {event.welcomeNote && (
                <div className="mt-5 rounded-xl border border-[#efe8dd] bg-[#faf7f2]/75 p-4 text-sm leading-relaxed text-[#4a3f35]">
                  {event.welcomeNote}
                </div>
              )}
            </section>

            {/* Gate Staff Check-In Box */}
            <section
              aria-labelledby="gate-staff-checkin-heading"
              className="rounded-2xl border border-[#e7dfd3] bg-white p-5 shadow-sm sm:p-6"
            >
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200">
                  <UserCheck className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <h2
                    id="gate-staff-checkin-heading"
                    className="text-base font-extrabold text-[#1f1a15]"
                  >
                    بوابة الاستقبال — تسجيل دخول الضيف
                  </h2>
                  <p className="text-xs text-[#6b5e50]">
                    إجراء مخصص لموظفي البوابة عند وصول الضيف إلى القاعة
                  </p>
                </div>
              </div>

              <div className="mt-4 space-y-3">
                {actionNotice && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-sm font-bold text-emerald-900"
                  >
                    <CheckCircle2
                      className="h-4 w-4 shrink-0 text-emerald-600"
                      aria-hidden="true"
                    />
                    <span>{actionNotice}</span>
                  </div>
                )}

                {actionError && (
                  <div
                    role="alert"
                    className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm font-bold text-rose-900"
                  >
                    <AlertTriangle
                      className="h-4 w-4 shrink-0 text-rose-600"
                      aria-hidden="true"
                    />
                    <span>{actionError}</span>
                  </div>
                )}

                {isTamperedSignature ? (
                  <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-4 text-sm font-bold text-rose-900">
                    لا يمكن تسجيل الدخول من هذا الرابط لأن التوقيع الرقمي غير
                    صالح.
                  </div>
                ) : guest.checkedIn ? (
                  <div className="rounded-xl border-2 border-emerald-200 bg-emerald-50 p-4">
                    <div className="flex items-start gap-3">
                      <CheckCircle2
                        className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600"
                        aria-hidden="true"
                      />
                      <div className="space-y-1">
                        <p className="text-sm font-black text-emerald-950">
                          تم تسجيل الدخول — لا يمكن استخدام الدعوة مرة أخرى
                        </p>
                        {guest.checkedInAt && (
                          <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
                            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              وقت الدخول:{" "}
                              <time
                                dateTime={guest.checkedInAt}
                                suppressHydrationWarning
                              >
                                {formatArabicDateTime(guest.checkedInAt)}
                              </time>
                            </span>
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                ) : verifiedOwner ? (
                  <button
                    type="button"
                    disabled={isCheckingIn}
                    onClick={() => void handleGateCheckIn()}
                    className="inline-flex min-h-14 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-emerald-600 px-6 py-3.5 text-base font-extrabold text-white shadow-md shadow-emerald-600/25 transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                  >
                    {isCheckingIn ? (
                      <Loader2
                        className="h-5 w-5 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                    )}
                    <span>
                      {isCheckingIn
                        ? "جاري تسجيل الدخول..."
                        : "تأكيد دخول الضيف عند البوابة ✓"}
                    </span>
                  </button>
                ) : (
                  <div className="space-y-3 rounded-xl border border-[#e7dfd3] bg-[#faf7f2] p-4 text-sm text-[#4a3f35]">
                    <p className="font-semibold">
                      لإتمام الدخول بتحقق تشفيري كامل، يُرجى مسح رمز QR الأصلي
                      من خلال شاشة البوابة.
                    </p>
                    <Link
                      href="/scan"
                      className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-[#1f1a15] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#342c24] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e]"
                    >
                      <ScanLine className="h-4 w-4 text-[#e8c67a]" aria-hidden="true" />
                      <span>فتح بوابة المسح</span>
                    </Link>
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* Live Invitation Card Preview */}
          <section
            aria-labelledby="card-preview-heading"
            className="rounded-2xl border border-[#e7dfd3] bg-white p-5 shadow-sm sm:p-6 lg:col-span-6"
          >
            <div className="mb-4 flex items-center justify-between gap-2">
              <div>
                <h2
                  id="card-preview-heading"
                  className="text-base font-extrabold text-[#1f1a15]"
                >
                  كارت الدعوة الخاص بك
                </h2>
                <p className="text-xs text-[#6b5e50]">
                  {isTamperedSignature
                    ? "تم تعطيل التحقق التشفيري وختم الدخول وإجراءات التحميل لأن التوقيع غير صالح"
                    : hasSignedQr
                      ? "يمكنك حفظ الكارت كصورة على هاتفك أو طباعته وإبرازه عند القاعة"
                      : "معاينة بطاقة الدعوة (يتطلب التحميل الموقّع فتح الرابط من رمز QR الأصلي)"}
                </p>
              </div>
              {guest.checkedIn && !isTamperedSignature && (
                <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-emerald-50 px-3 py-1 text-xs font-extrabold text-emerald-800 ring-1 ring-emerald-200">
                  <CheckCircle2
                    className="h-3.5 w-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>تم الدخول ✓</span>
                </span>
              )}
            </div>

            <QrCardPreview
              event={previewEvent}
              guest={previewGuest}
              design={event.design}
              origin={origin || undefined}
              isPreviewDraft={!hasSignedQr}
              showCheckedInStamp={!isTamperedSignature}
              showActions={hasSignedQr}
              onCopySuccess={handleCopySuccess}
            />
          </section>
        </div>
      </main>
    </div>
  );
}
