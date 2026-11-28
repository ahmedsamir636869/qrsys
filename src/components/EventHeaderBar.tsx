"use client";

import {
  AlertCircle,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock,
  Heart,
  Loader2,
  MapPin,
  PartyPopper,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { DESIGN_PRESETS } from "@/lib/default-design";
import { TEMPLATE_LIST } from "@/lib/templates";
import type {
  CreateEventInput,
  EventType,
  EventWithStats,
  TemplateId,
  UpdateEventInput,
} from "@/lib/types";

export interface EventHeaderBarProps {
  events: EventWithStats[];
  activeEvent: EventWithStats;
  onSelectEvent: (eventId: string) => void;
  onCreateEvent: (input: CreateEventInput) => Promise<void>;
  onUpdateEvent: (id: string, patch: UpdateEventInput) => Promise<void>;
  onDeleteEvent: (id: string) => Promise<void>;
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
];

function formatEventDateDeterministic(dateStr: string): string {
  const trimmed = dateStr.trim();
  if (!trimmed) return "";
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return trimmed;
  const year = match[1];
  const monthIdx = Number.parseInt(match[2], 10) - 1;
  const day = Number.parseInt(match[3], 10);
  const monthName = ARABIC_MONTHS[monthIdx];
  if (!monthName || Number.isNaN(day)) return trimmed;
  return `${day} ${monthName} ${year}`;
}

function formatEventTimeDeterministic(timeStr: string): string {
  const trimmed = timeStr.trim();
  if (!trimmed) return "";
  const match = trimmed.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return trimmed;
  const hour24 = Number.parseInt(match[1], 10);
  const minute = match[2];
  if (Number.isNaN(hour24) || hour24 < 0 || hour24 > 23) return trimmed;
  const period = hour24 >= 12 ? "مساءً" : "صباحاً";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${minute} ${period}`;
}

function getEventDisplayHeadline(event: EventWithStats): string {
  if (event.eventType === "wedding" && (event.groomName || event.brideName)) {
    if (event.groomName && event.brideName) {
      return `${event.groomName} و ${event.brideName}`;
    }
    return event.groomName || event.brideName;
  }
  return event.eventTitle || "مناسبة خاصة";
}

interface EventFormState {
  eventType: EventType;
  groomName: string;
  brideName: string;
  eventTitle: string;
  hallName: string;
  eventDate: string;
  eventTime: string;
  welcomeNote: string;
  templateId: TemplateId;
}

interface TouchedFields {
  groomName: boolean;
  brideName: boolean;
  eventTitle: boolean;
  hallName: boolean;
}

function buildEmptyForm(eventType: EventType = "wedding"): EventFormState {
  return {
    eventType,
    groomName: "",
    brideName: "",
    eventTitle: "",
    hallName: "",
    eventDate: "",
    eventTime: "20:00",
    welcomeNote: "",
    templateId: eventType === "party" ? "festive-party" : "royal-gold",
  };
}

function buildEditForm(event: EventWithStats): EventFormState {
  return {
    eventType: event.eventType,
    groomName: event.groomName,
    brideName: event.brideName,
    eventTitle: event.eventTitle,
    hallName: event.hallName,
    eventDate: event.eventDate,
    eventTime: event.eventTime,
    welcomeNote: event.welcomeNote,
    templateId: event.design.templateId,
  };
}

export function EventHeaderBar({
  events,
  activeEvent,
  onSelectEvent,
  onCreateEvent,
  onUpdateEvent,
  onDeleteEvent,
}: EventHeaderBarProps) {
  const modalRef = useRef<HTMLDialogElement>(null);
  const deleteDialogRef = useRef<HTMLDialogElement>(null);

  const [modalMode, setModalMode] = useState<"create" | "edit">("edit");
  const [form, setForm] = useState<EventFormState>(() => buildEditForm(activeEvent));
  const [userPickedTemplate, setUserPickedTemplate] = useState(false);
  const [touched, setTouched] = useState<TouchedFields>({
    groomName: false,
    brideName: false,
    eventTitle: false,
    hallName: false,
  });
  const [submittedAttempt, setSubmittedAttempt] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  // Sync dialog returnValue cleanup on close per modern-web-guidance `dialog`
  useEffect(() => {
    const dialog = modalRef.current;
    if (!dialog) return;
    const handleClose = () => {
      dialog.returnValue = "";
    };
    dialog.addEventListener("close", handleClose);
    return () => dialog.removeEventListener("close", handleClose);
  }, []);

  useEffect(() => {
    const dialog = deleteDialogRef.current;
    if (!dialog) return;
    const handleClose = () => {
      dialog.returnValue = "";
    };
    dialog.addEventListener("close", handleClose);
    return () => dialog.removeEventListener("close", handleClose);
  }, []);

  const openCreateModal = () => {
    setModalMode("create");
    setForm(buildEmptyForm("wedding"));
    setUserPickedTemplate(false);
    setTouched({
      groomName: false,
      brideName: false,
      eventTitle: false,
      hallName: false,
    });
    setSubmittedAttempt(false);
    setFormError(null);
    modalRef.current?.showModal();
  };

  const openEditModal = () => {
    setModalMode("edit");
    setForm(buildEditForm(activeEvent));
    setUserPickedTemplate(true);
    setTouched({
      groomName: false,
      brideName: false,
      eventTitle: false,
      hallName: false,
    });
    setSubmittedAttempt(false);
    setFormError(null);
    modalRef.current?.showModal();
  };

  const closeEventModal = () => {
    modalRef.current?.close();
  };

  const openDeleteConfirm = () => {
    deleteDialogRef.current?.showModal();
  };

  const closeDeleteConfirm = () => {
    deleteDialogRef.current?.close();
  };

  const handleEventTypeSwitch = (nextType: EventType) => {
    setForm((prev) => ({
      ...prev,
      eventType: nextType,
      templateId:
        modalMode === "create" && !userPickedTemplate
          ? nextType === "party"
            ? "festive-party"
            : "royal-gold"
          : prev.templateId,
    }));
  };

  const isWedding = form.eventType === "wedding";

  const groomInvalid =
    isWedding &&
    (touched.groomName || submittedAttempt) &&
    form.groomName.trim().length === 0;
  const brideInvalid =
    isWedding &&
    (touched.brideName || submittedAttempt) &&
    form.brideName.trim().length === 0;
  const titleInvalid =
    !isWedding &&
    (touched.eventTitle || submittedAttempt) &&
    form.eventTitle.trim().length === 0;
  const hallInvalid =
    (touched.hallName || submittedAttempt) &&
    form.hallName.trim().length === 0;

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSubmittedAttempt(true);
    setFormError(null);

    const groomTrim = form.groomName.trim();
    const brideTrim = form.brideName.trim();
    const titleTrim = form.eventTitle.trim();
    const hallTrim = form.hallName.trim();

    if (isWedding && (!groomTrim || !brideTrim)) {
      setFormError("يرجى إدخال اسم العريس واسم العروسة");
      return;
    }
    if (!isWedding && !titleTrim) {
      setFormError("يرجى إدخال اسم الحفلة أو المناسبة");
      return;
    }
    if (!hallTrim) {
      setFormError("يرجى إدخال اسم القاعة أو المكان");
      return;
    }

    setIsSubmitting(true);
    try {
      if (modalMode === "create") {
        const preset = DESIGN_PRESETS[form.templateId];
        await onCreateEvent({
          eventType: form.eventType,
          groomName: groomTrim,
          brideName: brideTrim,
          eventTitle: titleTrim,
          hallName: hallTrim,
          eventDate: form.eventDate.trim(),
          eventTime: form.eventTime.trim(),
          welcomeNote: form.welcomeNote.trim(),
          design: { ...preset },
        });
      } else {
        await onUpdateEvent(activeEvent.id, {
          eventType: form.eventType,
          groomName: groomTrim,
          brideName: brideTrim,
          eventTitle: titleTrim,
          hallName: hallTrim,
          eventDate: form.eventDate.trim(),
          eventTime: form.eventTime.trim(),
          welcomeNote: form.welcomeNote.trim(),
        });
      }
      closeEventModal();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "تعذر حفظ بيانات المناسبة",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    setIsDeleting(true);
    setFormError(null);
    try {
      await onDeleteEvent(activeEvent.id);
      closeDeleteConfirm();
      closeEventModal();
    } catch (err) {
      closeDeleteConfirm();
      setFormError(
        err instanceof Error ? err.message : "تعذر حذف المناسبة",
      );
    } finally {
      setIsDeleting(false);
    }
  };

  const formattedDate = formatEventDateDeterministic(activeEvent.eventDate);
  const formattedTime = formatEventTimeDeterministic(activeEvent.eventTime);
  const headline = getEventDisplayHeadline(activeEvent);
  const { checkedInCount, totalGuests, attendanceRate } = activeEvent.stats;

  return (
    <>
      <section
        aria-label="ملخص المناسبة الحالية"
        className="relative overflow-hidden rounded-2xl border border-[#e5d9c3] bg-gradient-to-l from-[#fffdf9] via-[#fdf9f0] to-[#f8f1e3] px-4 py-3 shadow-[0_4px_16px_rgba(31,26,21,0.04)] sm:px-5 sm:py-3.5"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-16 -left-16 h-32 w-32 rounded-full bg-[#b8892e]/10 blur-2xl"
        />

        <div className="relative flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between lg:gap-4">
          {/* Event identity — compact single cluster */}
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#e2cfa7] bg-[#fbf3e2] px-2.5 py-0.5 text-[11px] font-bold text-[#8c651d]">
                {activeEvent.eventType === "wedding" ? (
                  <>
                    <Heart className="h-3 w-3 fill-[#b8892e]/20 text-[#b8892e]" />
                    حفل زفاف
                  </>
                ) : (
                  <>
                    <PartyPopper className="h-3 w-3 text-[#b8892e]" />
                    حفلة خاصة
                  </>
                )}
              </span>

              <h2 className="truncate font-[family-name:var(--font-amiri)] text-lg font-bold tracking-tight text-[#1f1a15] sm:text-2xl">
                {headline}
              </h2>

              {activeEvent.eventType === "wedding" &&
                activeEvent.eventTitle &&
                activeEvent.eventTitle !==
                  `حفل زفاف ${activeEvent.groomName} و${activeEvent.brideName}` && (
                  <span className="hidden text-xs font-medium text-[#75624d] xl:inline">
                    — {activeEvent.eventTitle}
                  </span>
                )}

              {/* Live Attendance Pill */}
              <span
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800"
                title={`نسبة الحضور ${attendanceRate}%`}
              >
                <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-600" />
                <span>
                  تم الدخول {checkedInCount} / {totalGuests} ✓
                </span>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#5c4f41] sm:text-[13px]">
              <span className="inline-flex items-center gap-1 font-medium">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-[#b8892e]" />
                <span>{activeEvent.hallName || "لم يُحدد اسم القاعة"}</span>
              </span>
              {formattedDate && (
                <span className="inline-flex items-center gap-1">
                  <CalendarDays className="h-3.5 w-3.5 shrink-0 text-[#b8892e]" />
                  <span>{formattedDate}</span>
                </span>
              )}
              {formattedTime && (
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5 shrink-0 text-[#b8892e]" />
                  <span>{formattedTime}</span>
                </span>
              )}
            </div>
          </div>

          {/* Switcher & Actions — compact row */}
          <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
            <div className="min-w-[160px] flex-1 sm:flex-none">
              <label htmlFor="event-switcher" className="sr-only">
                تبديل المناسبة
              </label>
              <select
                id="event-switcher"
                value={activeEvent.id}
                onChange={(e) => onSelectEvent(e.target.value)}
                aria-label="تبديل المناسبة"
                className="w-full cursor-pointer rounded-xl border border-[#dfd2bc] bg-white px-3 py-1.5 text-xs font-semibold text-[#1f1a15] shadow-xs transition hover:border-[#b8892e] focus:border-[#b8892e] focus:ring-2 focus:ring-[#b8892e]/20 focus:outline-none sm:text-sm"
              >
                {events.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.eventType === "wedding" ? "💍 " : "🎉 "}
                    {getEventDisplayHeadline(ev)} ({ev.stats.totalGuests})
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={openEditModal}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#dfd2bc] bg-white px-3 py-1.5 text-xs font-semibold text-[#3c3126] shadow-xs transition hover:border-[#b8892e] hover:bg-[#fdf8ee] focus-visible:ring-2 focus-visible:ring-[#b8892e] focus-visible:outline-none sm:text-sm"
            >
              <Pencil className="h-3.5 w-3.5 text-[#b8892e]" />
              <span>تعديل المناسبة</span>
            </button>

            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#1f1a15] px-3 py-1.5 text-xs font-semibold text-[#fdf8ee] shadow-sm transition hover:bg-[#352c24] focus-visible:ring-2 focus-visible:ring-[#b8892e] focus-visible:outline-none sm:text-sm"
            >
              <Plus className="h-3.5 w-3.5 text-[#e0b861]" />
              <span>مناسبة جديدة</span>
            </button>
          </div>
        </div>
      </section>

      {/* Native <dialog> Create / Edit Event Modal */}
      <dialog
        ref={modalRef}
        aria-labelledby="event-modal-title"
        className="m-auto w-[min(94vw,660px)] max-h-[90dvh] rounded-3xl border border-[#e5d9c3] bg-[#fffdf9] p-0 text-[#1f1a15] shadow-2xl overscroll-contain open:flex open:flex-col backdrop:bg-[#1f1a15]/55 backdrop:backdrop-blur-[2px] backdrop:overflow-hidden backdrop:overscroll-contain"
      >
        <div className="flex items-center justify-between border-b border-[#efe6d6] bg-[#faf5ea] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#b8892e]/15 text-[#9c7120]">
              <Sparkles className="h-5 w-5" />
            </span>
            <div>
              <h1
                id="event-modal-title"
                className="text-lg font-bold text-[#1f1a15]"
              >
                {modalMode === "create"
                  ? "إنشاء مناسبة جديدة"
                  : "تعديل بيانات المناسبة"}
              </h1>
              <p className="text-xs text-[#75624d]">
                تظهر هذه البيانات تلقائياً على جميع كروت ودعوات QR
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={closeEventModal}
            aria-label="إغلاق النافذة"
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl text-[#6b5e50] transition hover:bg-[#efe6d6] hover:text-[#1f1a15]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          noValidate
          className="flex-1 overflow-y-auto px-6 py-5 space-y-5"
        >
          {/* Event Type Toggle */}
          <fieldset className="space-y-2">
            <legend className="text-sm font-bold text-[#3c3126]">
              نوع المناسبة
            </legend>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                aria-pressed={form.eventType === "wedding"}
                onClick={() => handleEventTypeSwitch("wedding")}
                className={`flex cursor-pointer items-center justify-center gap-2 rounded-2xl border-2 px-4 py-3 text-sm font-bold transition ${
                  form.eventType === "wedding"
                    ? "border-[#b8892e] bg-[#fdf6e7] text-[#1f1a15] shadow-xs"
                    : "border-[#e7dfd1] bg-white text-[#6b5e50] hover:border-[#d4c3a3]"
                }`}
              >
                <Heart
                  className={`h-4 w-4 ${
                    form.eventType === "wedding"
                      ? "fill-[#b8892e]/25 text-[#b8892e]"
                      : "text-[#9c8c7a]"
                  }`}
                />
                <span>حفل زفاف (فرح)</span>
                {form.eventType === "wedding" && (
                  <Check className="h-4 w-4 text-[#b8892e]" />
                )}
              </button>

              <button
                type="button"
                aria-pressed={form.eventType === "party"}
                onClick={() => handleEventTypeSwitch("party")}
                className={`flex cursor-pointer items-center justify-center gap-2 rounded-2xl border-2 px-4 py-3 text-sm font-bold transition ${
                  form.eventType === "party"
                    ? "border-[#b8892e] bg-[#fdf6e7] text-[#1f1a15] shadow-xs"
                    : "border-[#e7dfd1] bg-white text-[#6b5e50] hover:border-[#d4c3a3]"
                }`}
              >
                <PartyPopper
                  className={`h-4 w-4 ${
                    form.eventType === "party"
                      ? "text-[#b8892e]"
                      : "text-[#9c8c7a]"
                  }`}
                />
                <span>حفلة / مناسبة خاصة</span>
                {form.eventType === "party" && (
                  <Check className="h-4 w-4 text-[#b8892e]" />
                )}
              </button>
            </div>
          </fieldset>

          {/* Conditional Wedding vs Party Fields */}
          {isWedding ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="ev-groom"
                    className="block text-sm font-bold text-[#3c3126]"
                  >
                    اسم العريس <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="ev-groom"
                    type="text"
                    required
                    value={form.groomName}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, groomName: e.target.value }))
                    }
                    onBlur={() =>
                      setTouched((prev) => ({ ...prev, groomName: true }))
                    }
                    aria-invalid={groomInvalid ? "true" : "false"}
                    aria-describedby={groomInvalid ? "ev-groom-err" : undefined}
                    placeholder="مثال: أحمد محمود"
                    className={`w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-[#1f1a15] transition focus:ring-2 focus:outline-none ${
                      groomInvalid
                        ? "border-red-500 bg-red-50/40 focus:border-red-600 focus:ring-red-200"
                        : "border-[#dfd2bc] focus:border-[#b8892e] focus:ring-[#b8892e]/20"
                    }`}
                  />
                  {groomInvalid && (
                    <p
                      id="ev-groom-err"
                      className="flex items-center gap-1 text-xs font-medium text-red-600"
                    >
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      <span>يرجى إدخال اسم العريس</span>
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="ev-bride"
                    className="block text-sm font-bold text-[#3c3126]"
                  >
                    اسم العروسة <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="ev-bride"
                    type="text"
                    required
                    value={form.brideName}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, brideName: e.target.value }))
                    }
                    onBlur={() =>
                      setTouched((prev) => ({ ...prev, brideName: true }))
                    }
                    aria-invalid={brideInvalid ? "true" : "false"}
                    aria-describedby={brideInvalid ? "ev-bride-err" : undefined}
                    placeholder="مثال: سارة عبدالله"
                    className={`w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-[#1f1a15] transition focus:ring-2 focus:outline-none ${
                      brideInvalid
                        ? "border-red-500 bg-red-50/40 focus:border-red-600 focus:ring-red-200"
                        : "border-[#dfd2bc] focus:border-[#b8892e] focus:ring-[#b8892e]/20"
                    }`}
                  />
                  {brideInvalid && (
                    <p
                      id="ev-bride-err"
                      className="flex items-center gap-1 text-xs font-medium text-red-600"
                    >
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      <span>يرجى إدخال اسم العروسة</span>
                    </p>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="ev-wedding-title"
                  className="block text-sm font-semibold text-[#5c4f41]"
                >
                  عنوان إضافي للحفل (اختياري)
                </label>
                <p id="ev-wedding-title-hint" className="text-xs text-[#8a7a68]">
                  اتركه فارغاً ليُنشأ تلقائياً باسم العريس والعروسة
                </p>
                <input
                  id="ev-wedding-title"
                  type="text"
                  value={form.eventTitle}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, eventTitle: e.target.value }))
                  }
                  aria-describedby="ev-wedding-title-hint"
                  placeholder="مثال: حفل زفاف أحمد وسارة"
                  className="w-full rounded-xl border border-[#dfd2bc] bg-white px-3.5 py-2.5 text-sm text-[#1f1a15] transition focus:border-[#b8892e] focus:ring-2 focus:ring-[#b8892e]/20 focus:outline-none"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="ev-party-title"
                  className="block text-sm font-bold text-[#3c3126]"
                >
                  اسم الحفلة / المناسبة <span className="text-red-600">*</span>
                </label>
                <input
                  id="ev-party-title"
                  type="text"
                  required
                  value={form.eventTitle}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, eventTitle: e.target.value }))
                  }
                  onBlur={() =>
                    setTouched((prev) => ({ ...prev, eventTitle: true }))
                  }
                  aria-invalid={titleInvalid ? "true" : "false"}
                  aria-describedby={titleInvalid ? "ev-title-err" : undefined}
                  placeholder="مثال: حفل تخرج عمر • حفل خطوبة • سهرة خاصة"
                  className={`w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-[#1f1a15] transition focus:ring-2 focus:outline-none ${
                    titleInvalid
                      ? "border-red-500 bg-red-50/40 focus:border-red-600 focus:ring-red-200"
                      : "border-[#dfd2bc] focus:border-[#b8892e] focus:ring-[#b8892e]/20"
                  }`}
                />
                {titleInvalid && (
                  <p
                    id="ev-title-err"
                    className="flex items-center gap-1 text-xs font-medium text-red-600"
                  >
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>يرجى إدخال اسم الحفلة أو المناسبة</span>
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="ev-host-1"
                    className="block text-sm font-semibold text-[#5c4f41]"
                  >
                    اسم المضيف (اختياري)
                  </label>
                  <input
                    id="ev-host-1"
                    type="text"
                    value={form.groomName}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, groomName: e.target.value }))
                    }
                    placeholder="مثال: عائلة المنصور"
                    className="w-full rounded-xl border border-[#dfd2bc] bg-white px-3.5 py-2.5 text-sm text-[#1f1a15] transition focus:border-[#b8892e] focus:ring-2 focus:ring-[#b8892e]/20 focus:outline-none"
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="ev-host-2"
                    className="block text-sm font-semibold text-[#5c4f41]"
                  >
                    مضيف مشارك (اختياري)
                  </label>
                  <input
                    id="ev-host-2"
                    type="text"
                    value={form.brideName}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, brideName: e.target.value }))
                    }
                    placeholder="اختياري"
                    className="w-full rounded-xl border border-[#dfd2bc] bg-white px-3.5 py-2.5 text-sm text-[#1f1a15] transition focus:border-[#b8892e] focus:ring-2 focus:ring-[#b8892e]/20 focus:outline-none"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Hall Name */}
          <div className="space-y-1.5">
            <label
              htmlFor="ev-hall"
              className="block text-sm font-bold text-[#3c3126]"
            >
              اسم القاعة / المكان <span className="text-red-600">*</span>
            </label>
            <input
              id="ev-hall"
              type="text"
              required
              value={form.hallName}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, hallName: e.target.value }))
              }
              onBlur={() => setTouched((prev) => ({ ...prev, hallName: true }))}
              aria-invalid={hallInvalid ? "true" : "false"}
              aria-describedby={hallInvalid ? "ev-hall-err" : undefined}
              placeholder="مثال: قاعة الماسة الملكية — التجمع الخامس"
              className={`w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-[#1f1a15] transition focus:ring-2 focus:outline-none ${
                hallInvalid
                  ? "border-red-500 bg-red-50/40 focus:border-red-600 focus:ring-red-200"
                  : "border-[#dfd2bc] focus:border-[#b8892e] focus:ring-[#b8892e]/20"
              }`}
            />
            {hallInvalid && (
              <p
                id="ev-hall-err"
                className="flex items-center gap-1 text-xs font-medium text-red-600"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>اسم القاعة أو المكان مطلوب</span>
              </p>
            )}
          </div>

          {/* Date & Time */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="ev-date"
                className="block text-sm font-semibold text-[#5c4f41]"
              >
                تاريخ المناسبة
              </label>
              <input
                id="ev-date"
                type="date"
                value={form.eventDate}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, eventDate: e.target.value }))
                }
                className="w-full rounded-xl border border-[#dfd2bc] bg-white px-3.5 py-2.5 text-sm text-[#1f1a15] transition focus:border-[#b8892e] focus:ring-2 focus:ring-[#b8892e]/20 focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="ev-time"
                className="block text-sm font-semibold text-[#5c4f41]"
              >
                وقت الحفل
              </label>
              <input
                id="ev-time"
                type="time"
                value={form.eventTime}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, eventTime: e.target.value }))
                }
                className="w-full rounded-xl border border-[#dfd2bc] bg-white px-3.5 py-2.5 text-sm text-[#1f1a15] transition focus:border-[#b8892e] focus:ring-2 focus:ring-[#b8892e]/20 focus:outline-none"
              />
            </div>
          </div>

          {/* Welcome Note */}
          <div className="space-y-1.5">
            <label
              htmlFor="ev-welcome"
              className="block text-sm font-semibold text-[#5c4f41]"
            >
              عبارة ترحيبية (اختياري)
            </label>
            <textarea
              id="ev-welcome"
              rows={2}
              value={form.welcomeNote}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, welcomeNote: e.target.value }))
              }
              placeholder="مثال: بحضوركم تكتمل فرحتنا وتزدان ليلتنا، أهلاً وسهلاً بكم."
              className="w-full resize-none rounded-xl border border-[#dfd2bc] bg-white px-3.5 py-2.5 text-sm text-[#1f1a15] transition focus:border-[#b8892e] focus:ring-2 focus:ring-[#b8892e]/20 focus:outline-none"
            />
          </div>

          {/* Template selector on Create */}
          {modalMode === "create" && (
            <fieldset className="space-y-2.5">
              <legend className="text-sm font-bold text-[#3c3126]">
                قالب تصميم كروت QR الابتدائي
              </legend>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {TEMPLATE_LIST.map((tpl) => {
                  const selected = form.templateId === tpl.id;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => {
                        setUserPickedTemplate(true);
                        setForm((prev) => ({ ...prev, templateId: tpl.id }));
                      }}
                      className={`flex cursor-pointer flex-col items-start gap-1.5 rounded-xl border-2 p-3 text-right transition ${
                        selected
                          ? "border-[#b8892e] bg-[#fdf6e7] shadow-xs"
                          : "border-[#ebe2d2] bg-white hover:border-[#d3be97]"
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="flex items-center gap-1">
                          {tpl.previewColors.map((hex, idx) => (
                            <span
                              key={`${tpl.id}-${idx}`}
                              className="h-3.5 w-3.5 rounded-full border border-black/15"
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                        </span>
                        {selected && (
                          <Check className="h-4 w-4 text-[#b8892e]" />
                        )}
                      </div>
                      <span className="text-xs font-bold text-[#1f1a15]">
                        {tpl.nameAr}
                      </span>
                      <span className="text-[11px] text-[#75624d]">
                        {tpl.badgeAr}
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          )}

          {formError && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-700"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          {/* Footer buttons */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#efe6d6] pt-4">
            <div>
              {modalMode === "edit" && events.length > 1 && (
                <button
                  type="button"
                  onClick={openDeleteConfirm}
                  disabled={isSubmitting}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-red-200 bg-red-50/70 px-3.5 py-2 text-sm font-semibold text-red-700 transition hover:bg-red-100 disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>حذف المناسبة</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={closeEventModal}
                disabled={isSubmitting}
                className="cursor-pointer rounded-xl border border-[#dfd2bc] bg-white px-4 py-2.5 text-sm font-semibold text-[#5c4f41] transition hover:bg-[#f6efe2] disabled:opacity-50"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[#b8892e] px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#9c7222] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>جاري الحفظ...</span>
                  </>
                ) : (
                  <span>
                    {modalMode === "create"
                      ? "إنشاء المناسبة"
                      : "حفظ التعديلات"}
                  </span>
                )}
              </button>
            </div>
          </div>
        </form>
      </dialog>

      {/* Native <dialog> Destructive Confirmation Modal (autoFocus on safe Cancel action) */}
      <dialog
        ref={deleteDialogRef}
        aria-labelledby="delete-event-title"
        className="m-auto w-[min(92vw,420px)] rounded-3xl border border-red-200 bg-white p-6 text-[#1f1a15] shadow-2xl overscroll-contain open:flex open:flex-col open:gap-4 backdrop:bg-[#1f1a15]/60 backdrop:backdrop-blur-[2px] backdrop:overflow-hidden backdrop:overscroll-contain"
      >
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-red-50 text-red-600">
            <Trash2 className="h-5 w-5" />
          </span>
          <div className="space-y-1">
            <h1
              id="delete-event-title"
              className="text-base font-bold text-[#1f1a15]"
            >
              تأكيد حذف المناسبة
            </h1>
            <p className="text-sm leading-relaxed text-[#5c4f41]">
              سيتم حذف مناسبة{" "}
              <strong className="text-[#1f1a15]">«{headline}»</strong> وجميع
              دعوات الضيوف المرتبطة بها ({totalGuests} ضيف) نهائياً. لا يمكن
              التراجع عن هذا الإجراء.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            autoFocus
            onClick={closeDeleteConfirm}
            disabled={isDeleting}
            className="cursor-pointer rounded-xl border border-[#dfd2bc] bg-white px-4 py-2 text-sm font-semibold text-[#3c3126] transition hover:bg-[#f6efe2] disabled:opacity-50"
          >
            إلغاء والاحتفاظ بها
          </button>
          <button
            type="button"
            onClick={handleConfirmDelete}
            disabled={isDeleting}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-sm font-bold text-white shadow-xs transition hover:bg-red-700 disabled:opacity-60"
          >
            {isDeleting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>جاري الحذف...</span>
              </>
            ) : (
              <span>نعم، حذف المناسبة</span>
            )}
          </button>
        </div>
      </dialog>
    </>
  );
}
