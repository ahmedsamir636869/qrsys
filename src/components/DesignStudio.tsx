"use client";

import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  Frame,
  LayoutTemplate,
  Loader2,
  Palette,
  QrCode,
  RotateCcw,
  Save,
  Sparkles,
  Type,
  Undo2,
  Wand2,
} from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import { DESIGN_PRESETS } from "@/lib/default-design";
import { formatSeatDisplay } from "@/lib/qr-payload";
import {
  COLOR_HARMONY_PRESETS,
  TEMPLATE_LIST,
  checkQrContrast,
  getTemplateMeta,
} from "@/lib/templates";
import type {
  CardAspect,
  CardBorderStyle,
  CardFontFamily,
  DesignConfig,
  EventRecord,
  GuestRecord,
  QrDotStyle,
  QrEmblem,
  QrEyeStyle,
  TemplateId,
} from "@/lib/types";

import { QrCardPreview } from "./QrCardPreview";

export type StudioTabId =
  | "templates"
  | "colors-qr"
  | "typography-frame"
  | "content-visibility";

export interface DesignStudioProps {
  event: EventRecord;
  sampleGuest?: GuestRecord | null;
  onSaveDesign: (design: DesignConfig) => Promise<void>;
  isSaving?: boolean;
  initialTab?: StudioTabId;
  onBack?: () => void;
}

const STUDIO_TABS: Array<{ id: StudioTabId; label: string }> = [
  { id: "templates", label: "القوالب الجاهزة" },
  { id: "colors-qr", label: "الألوان وشكل QR" },
  { id: "typography-frame", label: "الخطوط والإطار" },
  { id: "content-visibility", label: "النصوص والعناصر" },
];

const QR_DOT_OPTIONS: Array<{ value: QrDotStyle; label: string; hint: string }> = [
  { value: "square", label: "مربعات كلاسيكية", hint: "حادة وعالية الدقة" },
  { value: "rounded", label: "مربعات ناعمة", hint: "حواف مستديرة أنيقة" },
  { value: "dots", label: "نقاط دائرية", hint: "لمسة عصرية ناعمة" },
  { value: "diamond", label: "معينات فاخرة", hint: "طابع هندسي راقٍ" },
];

const QR_EYE_OPTIONS: Array<{ value: QrEyeStyle; label: string }> = [
  { value: "square", label: "زوايا حادة" },
  { value: "rounded", label: "زوايا ناعمة" },
  { value: "extra-rounded", label: "دائرية فاخرة" },
];

const QR_EMBLEM_OPTIONS: Array<{ value: QrEmblem; label: string; badge: string }> = [
  { value: "none", label: "بدون شعار", badge: "—" },
  { value: "rings", label: "خاتما الزفاف", badge: "💍" },
  { value: "heart", label: "قلب رومانسي", badge: "♥" },
  { value: "initials", label: "حروف المناسبة", badge: "أ·س" },
  { value: "party", label: "نجمة احتفالية", badge: "✦" },
];

const FONT_OPTIONS: Array<{
  value: CardFontFamily;
  label: string;
  sample: string;
  cssFamily: string;
}> = [
  {
    value: "amiri",
    label: "أميري (Amiri)",
    sample: "دعوة حفل زفاف ملكي",
    cssFamily: 'var(--font-amiri), "Amiri", serif',
  },
  {
    value: "cairo",
    label: "القاهرة (Cairo)",
    sample: "دعوة حضور رسمية واضحة",
    cssFamily: 'var(--font-cairo), "Cairo", sans-serif',
  },
  {
    value: "tajawal",
    label: "تجوال (Tajawal)",
    sample: "يسعدنا حضوركم ومشاركتنا",
    cssFamily: 'var(--font-tajawal), "Tajawal", sans-serif',
  },
  {
    value: "aref-ruqaa",
    label: "عارف رقعة (Aref Ruqaa)",
    sample: "ليلة العمر بكل الحب",
    cssFamily: 'var(--font-aref-ruqaa), "Aref Ruqaa", serif',
  },
];

const BORDER_OPTIONS: Array<{ value: CardBorderStyle; label: string; desc: string }> = [
  { value: "ornate", label: "زخرفي ملكي", desc: "زوايا مزخرفة وإطار مزدوج" },
  { value: "double", label: "إطار مزدوج", desc: "خطوط متوازية بلمسة سهرة" },
  { value: "arch", label: "قوس معماري", desc: "قوس علوي ناعم للأفراح" },
  { value: "minimal", label: "بسيط عصري", desc: "إطار هادئ وخطوط نظيفة" },
];

const ASPECT_OPTIONS: Array<{ value: CardAspect; label: string; dims: string }> = [
  { value: "invitation", label: "دعوة طولية", dims: "1080 × 1560" },
  { value: "badge", label: "بطاقة دخول", dims: "1080 × 1320" },
  { value: "square", label: "مربع للمشاركة", dims: "1080 × 1080" },
];

const QUICK_HEADER_PHRASES = [
  "بسم الله الرحمن الرحيم — يتشرف بدعوتكم لحضور حفل زفاف",
  "بكل الحب والسرور ندعوكم لمشاركتنا فرحتنا",
  "نتشرف بدعوتكم لحضور أمسية استثنائية",
  "يسعدنا حضوركم ومشاركتنا أجمل اللحظات",
  "دعوة حضور رسمية",
];

const COLOR_FIELDS: Array<{
  key:
    | "backgroundColor"
    | "surfaceColor"
    | "accentColor"
    | "textColor"
    | "mutedTextColor"
    | "qrDarkColor"
    | "qrLightColor";
  label: string;
  hint: string;
}> = [
  { key: "backgroundColor", label: "خلفية الكارت", hint: "اللون الأساسي للبطاقة" },
  { key: "surfaceColor", label: "بطاقة بيانات الضيف", hint: "صندوق الاسم والكرسي" },
  { key: "accentColor", label: "اللون الذهبي / المميز", hint: "الإطار والزخارف والشارات" },
  { key: "textColor", label: "لون النصوص الرئيسية", hint: "الأسماء والعناوين" },
  { key: "mutedTextColor", label: "لون النصوص الثانوية", hint: "عبارة الترحيب والتسميات" },
  { key: "qrDarkColor", label: "لون مربعات QR", hint: "يفضل لون داكن واضح" },
  { key: "qrLightColor", label: "خلفية رمز QR", hint: "يفضل أبيض أو فاتح جداً" },
];

const VALID_HEX_REGEX = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function expandToSixDigitHex(hex: string): string {
  const cleaned = hex.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(cleaned)) {
    return cleaned.toUpperCase();
  }
  const short = cleaned.match(/^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/);
  if (short) {
    return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toUpperCase();
  }
  return "#1F1A15";
}

function designsAreEqual(a: DesignConfig, b: DesignConfig): boolean {
  return (
    a.templateId === b.templateId &&
    a.backgroundColor.toLowerCase() === b.backgroundColor.toLowerCase() &&
    a.surfaceColor.toLowerCase() === b.surfaceColor.toLowerCase() &&
    a.accentColor.toLowerCase() === b.accentColor.toLowerCase() &&
    a.textColor.toLowerCase() === b.textColor.toLowerCase() &&
    a.mutedTextColor.toLowerCase() === b.mutedTextColor.toLowerCase() &&
    a.qrDarkColor.toLowerCase() === b.qrDarkColor.toLowerCase() &&
    a.qrLightColor.toLowerCase() === b.qrLightColor.toLowerCase() &&
    a.qrDotStyle === b.qrDotStyle &&
    a.qrEyeStyle === b.qrEyeStyle &&
    a.qrEmblem === b.qrEmblem &&
    a.borderStyle === b.borderStyle &&
    a.fontFamily === b.fontFamily &&
    a.cardAspect === b.cardAspect &&
    a.headerPhrase === b.headerPhrase &&
    a.qrCaption === b.qrCaption &&
    a.showDate === b.showDate &&
    a.showHall === b.showHall &&
    a.showSeat === b.showSeat &&
    a.showVerifiedSeal === b.showVerifiedSeal
  );
}

interface ColorControlProps {
  id: string;
  label: string;
  hint: string;
  value: string;
  onChange: (hex: string) => void;
}

function ColorControl({ id, label, hint, value, onChange }: ColorControlProps) {
  const [editingText, setEditingText] = useState<string | null>(null);

  const pickerValue = expandToSixDigitHex(value);
  const displayText = editingText ?? value.toUpperCase();
  const textId = `${id}-hex`;

  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-[#e7dfd2] bg-white p-3">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-sm font-bold text-[#1f1a15]">
          {label}
        </label>
        <span className="text-xs text-[#6f5d48]">{hint}</span>
      </div>

      <div className="flex items-center gap-2.5">
        <input
          id={id}
          type="color"
          value={pickerValue}
          onChange={(e) => {
            const next = e.target.value.toUpperCase();
            setEditingText(null);
            onChange(next);
          }}
          style={{ forcedColorAdjust: "none" }}
          className="h-11 w-14 shrink-0 cursor-pointer rounded-lg border border-[#cfc3b0] bg-transparent p-1 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e]"
        />
        <label htmlFor={textId} className="sr-only">
          كود اللون السداسي لـ {label}
        </label>
        <input
          id={textId}
          type="text"
          dir="ltr"
          value={displayText}
          maxLength={7}
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="none"
          onChange={(e) => {
            const raw = e.target.value.trim();
            setEditingText(raw);
            const normalized = raw.startsWith("#") ? raw : `#${raw}`;
            if (VALID_HEX_REGEX.test(normalized)) {
              onChange(normalized.toUpperCase());
            }
          }}
          onBlur={() => {
            const candidate = editingText ?? value;
            const normalized = candidate.startsWith("#") ? candidate : `#${candidate}`;
            if (VALID_HEX_REGEX.test(normalized)) {
              onChange(expandToSixDigitHex(normalized));
            }
            setEditingText(null);
          }}
          className="min-h-[44px] w-full rounded-lg border border-[#cfc3b0] bg-[#fcfaf7] px-3 py-2 font-mono text-base text-[#1f1a15] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e]"
        />
      </div>
    </div>
  );
}

export function DesignStudio({
  event,
  sampleGuest,
  onSaveDesign,
  isSaving = false,
  initialTab,
  onBack,
}: DesignStudioProps) {
  const uid = useId();
  const eventKey = `${event.id}:${event.updatedAt}`;
  const [draftState, setDraftState] = useState<{
    eventKey: string;
    config: DesignConfig;
  }>(() => ({
    eventKey,
    config: { ...event.design },
  }));

  const resolvedInitialTab: StudioTabId = initialTab ?? "templates";
  const [tabState, setTabState] = useState<{
    syncedInitialTab: StudioTabId;
    current: StudioTabId;
  }>(() => ({
    syncedInitialTab: resolvedInitialTab,
    current: resolvedInitialTab,
  }));

  const activeTab: StudioTabId =
    tabState.syncedInitialTab === resolvedInitialTab
      ? tabState.current
      : resolvedInitialTab;

  const setActiveTab = (nextTab: StudioTabId) => {
    setTabState({
      syncedInitialTab: resolvedInitialTab,
      current: nextTab,
    });
  };

  const [previewCheckedIn, setPreviewCheckedIn] = useState(false);
  const [mobilePreviewExpanded, setMobilePreviewExpanded] = useState(true);
  const [savingMode, setSavingMode] = useState<"save" | "save-and-back" | null>(null);
  const [statusMessage, setStatusMessage] = useState("");
  const tabRefs = useRef<Partial<Record<StudioTabId, HTMLButtonElement | null>>>({});

  const draft = draftState.eventKey === eventKey ? draftState.config : event.design;
  const busySaving = isSaving || savingMode !== null;

  const setDraft = (
    updater: DesignConfig | ((prev: DesignConfig) => DesignConfig),
  ) => {
    setDraftState((prevState) => {
      const base =
        prevState.eventKey === eventKey ? prevState.config : { ...event.design };
      const next = typeof updater === "function" ? updater(base) : updater;
      return {
        eventKey,
        config: next,
      };
    });
  };

  const hasUnsavedChanges = useMemo(
    () => !designsAreEqual(draft, event.design),
    [draft, event.design],
  );

  const contrast = useMemo(
    () => checkQrContrast(draft.qrDarkColor, draft.qrLightColor),
    [draft.qrDarkColor, draft.qrLightColor],
  );

  const activeTemplateMeta = useMemo(
    () => getTemplateMeta(draft.templateId),
    [draft.templateId],
  );

  const activeTabIndex = useMemo(
    () => STUDIO_TABS.findIndex((t) => t.id === activeTab),
    [activeTab],
  );

  const prevTab = activeTabIndex > 0 ? STUDIO_TABS[activeTabIndex - 1] : null;
  const nextTab =
    activeTabIndex >= 0 && activeTabIndex < STUDIO_TABS.length - 1
      ? STUDIO_TABS[activeTabIndex + 1]
      : null;

  const previewGuest = useMemo(() => {
    if (sampleGuest) {
      return {
        guestName: sampleGuest.guestName,
        seatLocation: formatSeatDisplay(
          sampleGuest.tableNumber,
          sampleGuest.seatNumber,
          sampleGuest.seatLocation,
        ),
        tableNumber: sampleGuest.tableNumber,
        seatNumber: sampleGuest.seatNumber,
        code: sampleGuest.code,
        signature: sampleGuest.signature,
        checkedIn: previewCheckedIn ? true : sampleGuest.checkedIn,
        checkedInAt: previewCheckedIn
          ? sampleGuest.checkedInAt || new Date().toISOString()
          : sampleGuest.checkedInAt,
        category: sampleGuest.category,
      };
    }
    return {
      guestName: "الأستاذ محمود العلي",
      seatLocation: "طاولة 1 • مقعد 2",
      code: "DW-DEMO-2026",
      signature: "a1b2c3d4e5f60708",
      checkedIn: previewCheckedIn,
      checkedInAt: previewCheckedIn ? new Date().toISOString() : null,
      category: "VIP",
    };
  }, [sampleGuest, previewCheckedIn]);

  const updateDraft = <K extends keyof DesignConfig>(key: K, value: DesignConfig[K]) => {
    setDraft((prev) => ({
      ...prev,
      [key]: value,
    }));
  };

  const applyTemplatePreset = (templateId: TemplateId) => {
    const preset = DESIGN_PRESETS[templateId];
    setDraft({ ...preset });
    setStatusMessage(`تم تطبيق قالب "${getTemplateMeta(templateId).nameAr}" في المعاينة.`);
  };

  const handleResetToTemplateDefaults = () => {
    const preset = DESIGN_PRESETS[draft.templateId];
    setDraft({ ...preset });
    setStatusMessage(
      `تمت استعادة الإعدادات الافتراضية لقالب "${activeTemplateMeta.nameAr}".`,
    );
  };

  const handleDiscardChanges = () => {
    setDraft({ ...event.design });
    setStatusMessage("تم التراجع عن التعديلات غير المحفوظة.");
  };

  const handleAutoFixQrContrast = () => {
    setDraft((prev) => ({
      ...prev,
      qrDarkColor: "#141414",
      qrLightColor: "#FFFFFF",
    }));
    setStatusMessage("تم ضبط ألوان رمز QR لتباين مثالي 18.4:1.");
  };

  const persistDesign = async (returnAfter: boolean) => {
    if (busySaving) {
      return;
    }
    setSavingMode(returnAfter ? "save-and-back" : "save");
    setStatusMessage("جاري حفظ التصميم وتطبيقه على جميع الدعوات...");
    try {
      await onSaveDesign({
        ...draft,
        headerPhrase: draft.headerPhrase.trim().slice(0, 160),
        qrCaption: draft.qrCaption.trim().slice(0, 120),
      });
      setStatusMessage("تم حفظ التصميم بنجاح وتطبيقه على جميع كروت الدعوة.");
      if (returnAfter && onBack) {
        onBack();
      }
    } catch {
      setStatusMessage("تعذّر حفظ التصميم. يرجى المحاولة مرة أخرى.");
    } finally {
      setSavingMode(null);
    }
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    await persistDesign(false);
  };

  const handleSelectStudioTab = (targetTab: StudioTabId) => {
    setActiveTab(targetTab);
    const btn = tabRefs.current[targetTab];
    btn?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    const count = STUDIO_TABS.length;
    let nextIndex: number | null = null;

    // RTL-aware horizontal navigation: ArrowLeft advances forward, ArrowRight goes back
    if (e.key === "ArrowLeft") {
      nextIndex = (currentIndex + 1) % count;
    } else if (e.key === "ArrowRight") {
      nextIndex = (currentIndex - 1 + count) % count;
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = count - 1;
    }

    if (nextIndex !== null) {
      e.preventDefault();
      const targetTab = STUDIO_TABS[nextIndex];
      setActiveTab(targetTab.id);
      const btn = tabRefs.current[targetTab.id];
      btn?.focus();
      btn?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  };

  return (
    <section className="space-y-4">
      <form
        aria-labelledby={`${uid}-heading`}
        onSubmit={handleSubmit}
        className="space-y-4"
      >
        {/* Top Studio Bar with Unmistakable Back, Discard, Save & Save-and-Back Controls */}
        <div className="flex flex-col gap-3.5 rounded-2xl border border-[#e6ddd0] bg-white p-4 shadow-xs sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2.5">
              {onBack && (
                <button
                  type="button"
                  onClick={onBack}
                  className="inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#d6c9b6] bg-[#fcf8f0] px-3.5 py-2 text-sm font-bold text-[#1f1a15] transition hover:border-[#b8892e] hover:bg-[#f6eddc] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e]"
                >
                  <ArrowRight className="h-4 w-4 text-[#8c6720]" aria-hidden="true" />
                  <span>العودة لإنشاء QR</span>
                </button>
              )}

              <h2
                id={`${uid}-heading`}
                className="flex items-center gap-2 text-lg font-extrabold text-[#1f1a15] sm:text-xl"
              >
                <Sparkles className="h-5 w-5 text-[#b8892e]" aria-hidden="true" />
                <span>استوديو تصميم كارت الدعوة ورمز QR</span>
              </h2>

              {hasUnsavedChanges ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#d97706]/40 bg-[#fef3c7] px-3 py-1 text-xs font-bold text-[#92400e]">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>تعديلات غير محفوظة</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#059669]/35 bg-[#ecfdf5] px-3 py-1 text-xs font-bold text-[#065f46]">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>التصميم محفوظ ومُطبّق</span>
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {hasUnsavedChanges && (
                <button
                  type="button"
                  onClick={handleDiscardChanges}
                  disabled={busySaving}
                  className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#e2d6c3] bg-[#faf7f2] px-3.5 py-2 text-sm font-semibold text-[#544637] transition hover:border-[#b8892e] hover:bg-[#f4ede0] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Undo2 className="h-4 w-4 text-[#8c6720]" aria-hidden="true" />
                  <span>تراجع عن التعديلات</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleResetToTemplateDefaults}
                disabled={busySaving}
                className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#d6c9b6] bg-white px-3.5 py-2 text-sm font-semibold text-[#1f1a15] transition hover:border-[#b8892e] hover:bg-[#fcf8f0] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] disabled:cursor-not-allowed disabled:opacity-60"
              >
                <RotateCcw className="h-4 w-4 text-[#8c6720]" aria-hidden="true" />
                <span>استعادة افتراضي القالب</span>
              </button>

              <button
                type="submit"
                disabled={busySaving}
                className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#b8892e] px-4 py-2 text-sm font-bold text-white shadow-xs transition hover:bg-[#9c7222] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#1f1a15] disabled:cursor-not-allowed disabled:opacity-65"
              >
                {savingMode === "save" || (isSaving && savingMode !== "save-and-back") ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Save className="h-4 w-4" aria-hidden="true" />
                )}
                <span>
                  {savingMode === "save" || (isSaving && savingMode !== "save-and-back")
                    ? "جاري الحفظ..."
                    : "حفظ التصميم"}
                </span>
              </button>

              {hasUnsavedChanges && onBack && (
                <button
                  type="button"
                  onClick={() => void persistDesign(true)}
                  disabled={busySaving}
                  className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#059669] px-4 py-2 text-sm font-bold text-white shadow-xs transition hover:bg-[#047857] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#059669] disabled:cursor-not-allowed disabled:opacity-65"
                >
                  {savingMode === "save-and-back" ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Check className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>
                    {savingMode === "save-and-back" ? "جاري الحفظ..." : "حفظ والعودة ✓"}
                  </span>
                </button>
              )}
            </div>
          </div>

          <p className="text-sm text-[#6f5d48]">
            اختر قالباً جاهزاً أو خصّص الألوان وشكل رمز QR والخطوط — ستنعكس التغييرات فوراً على
            جميع كروت الضيوف عند الحفظ.
          </p>
        </div>

        {/* Contrast Warning Banner (never color alone: icon + explicit text + 1-click fix) */}
        {!contrast.isSafe && (
          <div
            role="alert"
            className="flex flex-col gap-3 rounded-2xl border-2 border-[#dc2626]/45 bg-[#fef2f2] p-4 text-[#991b1b] sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle
                className="mt-0.5 h-5 w-5 shrink-0 text-[#dc2626]"
                aria-hidden="true"
              />
              <div className="space-y-0.5">
                <p className="text-sm font-extrabold">
                  تحذير قابلية المسح — نسبة تباين QR ({contrast.ratio}:1)
                </p>
                <p className="text-sm leading-relaxed">{contrast.warningAr}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleAutoFixQrContrast}
              className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#991b1b] px-4 py-2 text-sm font-bold text-white transition hover:bg-[#7f1d1d] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#991b1b]"
            >
              <Wand2 className="h-4 w-4" aria-hidden="true" />
              <span>إصلاح التباين تلقائياً</span>
            </button>
          </div>
        )}

        {/* Main 2-Column Studio Workspace (Mobile: Preview first & collapsible; Desktop: Sticky beside controls) */}
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
          {/* Controls Column (second on mobile, first/right in RTL on desktop) */}
          <div className="order-last space-y-4 lg:order-first lg:col-span-7">
            <div className="rounded-2xl border border-[#e6ddd0] bg-white shadow-xs">
              {/* Accessible single-row tablist */}
              <div
                role="tablist"
                aria-label="أقسام تخصيص تصميم الكارت"
                className="flex overflow-x-auto border-b border-[#ece4d7] px-2 pt-2"
              >
                {STUDIO_TABS.map((tab, idx) => {
                  const selected = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      ref={(el) => {
                        tabRefs.current[tab.id] = el;
                      }}
                      id={`${uid}-tab-${tab.id}`}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      tabIndex={selected ? 0 : -1}
                      onClick={(e) => {
                        setActiveTab(tab.id);
                        e.currentTarget.scrollIntoView({
                          block: "nearest",
                          inline: "nearest",
                        });
                      }}
                      onKeyDown={(e) => handleTabKeyDown(e, idx)}
                      className={`relative flex min-h-[48px] shrink-0 cursor-pointer items-center gap-2 rounded-t-xl px-4 py-3 text-sm font-bold whitespace-nowrap transition focus-visible:outline-3 focus-visible:outline-offset-[-3px] focus-visible:outline-[#b8892e] ${
                        selected
                          ? "bg-[#fcf8f0]/75 text-[#1f1a15] after:absolute after:inset-x-2 after:bottom-0 after:border-b-[3px] after:border-[#b8892e] after:content-['']"
                          : "text-[#6f5d48] hover:bg-[#faf7f2] hover:text-[#1f1a15]"
                      }`}
                    >
                      {tab.id === "templates" && (
                        <LayoutTemplate className="h-4 w-4" aria-hidden="true" />
                      )}
                      {tab.id === "colors-qr" && (
                        <Palette className="h-4 w-4" aria-hidden="true" />
                      )}
                      {tab.id === "typography-frame" && (
                        <Frame className="h-4 w-4" aria-hidden="true" />
                      )}
                      {tab.id === "content-visibility" && (
                        <Type className="h-4 w-4" aria-hidden="true" />
                      )}
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Tab Panel 1: Templates Gallery */}
              <div
                role="tabpanel"
                aria-labelledby={`${uid}-tab-templates`}
                hidden={activeTab !== "templates"}
              >
                <div className="space-y-4 p-4 sm:p-5">
                  <fieldset className="space-y-3">
                    <legend className="text-base font-extrabold text-[#1f1a15]">
                      اختر من 6 قوالب فاخرة للأفراح والحفلات
                    </legend>
                    <p className="text-sm text-[#6f5d48]">
                      النقر على أي قالب يُطبّق ألوانه وخطه وزخارفه فوراً، مع إمكانية تعديل كل تفصيلة
                      بعدها بحرية.
                    </p>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {TEMPLATE_LIST.map((tpl) => {
                        const isSelected = draft.templateId === tpl.id;
                        const recLabel =
                          tpl.recommendedFor === "wedding"
                            ? "مثالي للأفراح"
                            : tpl.recommendedFor === "party"
                              ? "مثالي للحفلات"
                              : "للأفراح والحفلات";

                        return (
                          <button
                            key={tpl.id}
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() => applyTemplatePreset(tpl.id)}
                            className={`group flex cursor-pointer flex-col gap-3 rounded-2xl border-2 p-4 text-start transition focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] ${
                              isSelected
                                ? "border-[#b8892e] bg-[#fcf8f0] shadow-xs"
                                : "border-[#e7dfd2] bg-white hover:border-[#cbb898]"
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span
                                  aria-hidden="true"
                                  className="inline-flex overflow-hidden rounded-full border border-[#cfc3b0] shadow-xs"
                                  style={{ forcedColorAdjust: "none" }}
                                >
                                  {tpl.previewColors.map((hex, i) => (
                                    <span
                                      key={`${tpl.id}-c-${i}`}
                                      className="h-6 w-6"
                                      style={{
                                        backgroundColor: hex,
                                        forcedColorAdjust: "none",
                                      }}
                                    />
                                  ))}
                                </span>
                                <span className="rounded-full bg-[#f4efe6] px-2.5 py-0.5 text-xs font-bold text-[#6f5d48]">
                                  {tpl.badgeAr}
                                </span>
                              </div>

                              {isSelected && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-[#b8892e] px-2.5 py-0.5 text-xs font-bold text-white">
                                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>مُختار</span>
                                </span>
                              )}
                            </div>

                            <div className="space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-base font-extrabold text-[#1f1a15]">
                                  {tpl.nameAr}
                                </span>
                                <span className="text-xs font-medium text-[#7c6a54]">
                                  {recLabel}
                                </span>
                              </div>
                              <p className="text-xs leading-relaxed text-[#6f5d48]">
                                {tpl.subtitleAr}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                </div>
              </div>

              {/* Tab Panel 2: Colors & QR Styling */}
              <div
                role="tabpanel"
                aria-labelledby={`${uid}-tab-colors-qr`}
                hidden={activeTab !== "colors-qr"}
              >
                <div className="space-y-6 p-4 sm:p-5">
                  {/* Live QR Contrast Health Card */}
                  <div
                    className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 ${
                      contrast.isSafe
                        ? "border-[#059669]/35 bg-[#ecfdf5] text-[#065f46]"
                        : "border-[#dc2626]/40 bg-[#fef2f2] text-[#991b1b]"
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      {contrast.isSafe ? (
                        <CheckCircle2
                          className="h-5 w-5 shrink-0 text-[#059669]"
                          aria-hidden="true"
                        />
                      ) : (
                        <AlertTriangle
                          className="h-5 w-5 shrink-0 text-[#dc2626]"
                          aria-hidden="true"
                        />
                      )}
                      <div>
                        <p className="text-sm font-extrabold">
                          {contrast.isSafe
                            ? contrast.level === "excellent"
                              ? "تباين رمز QR ممتاز وآمن 100% للمسح"
                              : "تباين رمز QR جيد ومناسب للمسح"
                            : "تباين رمز QR ضعيف أو معكوس"}
                        </p>
                        <p className="text-xs opacity-90">
                          نسبة التباين الحالية:{" "}
                          <strong dir="ltr" className="font-mono">
                            {contrast.ratio}:1
                          </strong>{" "}
                          (الحد الآمن الموصى به 3.5:1 فأعلى)
                        </p>
                      </div>
                    </div>

                    {!contrast.isSafe && (
                      <button
                        type="button"
                        onClick={handleAutoFixQrContrast}
                        className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#991b1b] px-3.5 py-1.5 text-xs font-bold text-white transition hover:bg-[#7f1d1d] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#991b1b]"
                      >
                        <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>ضبط تباين آمن</span>
                      </button>
                    )}
                  </div>

                  {/* Quick Curated Color Harmonies */}
                  <fieldset className="space-y-2.5">
                    <legend className="text-sm font-extrabold text-[#1f1a15]">
                      تناسقات ألوان جاهزة بضغطة واحدة
                    </legend>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {COLOR_HARMONY_PRESETS.map((harmony) => (
                        <button
                          key={harmony.id}
                          type="button"
                          onClick={() => {
                            setDraft((prev) => ({
                              ...prev,
                              ...harmony.colors,
                            }));
                            setStatusMessage(`تم تطبيق تناسق الألوان "${harmony.nameAr}".`);
                          }}
                          className="flex min-h-[48px] cursor-pointer items-center gap-2.5 rounded-xl border border-[#e7dfd2] bg-[#fcfaf7] px-3 py-2 text-start text-xs font-bold text-[#1f1a15] transition hover:border-[#b8892e] hover:bg-white focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e]"
                        >
                          <span
                            aria-hidden="true"
                            className="inline-flex shrink-0 overflow-hidden rounded-full border border-[#cfc3b0]"
                            style={{ forcedColorAdjust: "none" }}
                          >
                            <span
                              className="h-5 w-3.5"
                              style={{
                                backgroundColor: harmony.colors.backgroundColor,
                                forcedColorAdjust: "none",
                              }}
                            />
                            <span
                              className="h-5 w-3.5"
                              style={{
                                backgroundColor: harmony.colors.accentColor,
                                forcedColorAdjust: "none",
                              }}
                            />
                            <span
                              className="h-5 w-3.5"
                              style={{
                                backgroundColor: harmony.colors.textColor,
                                forcedColorAdjust: "none",
                              }}
                            />
                          </span>
                          <span className="truncate">{harmony.nameAr}</span>
                        </button>
                      ))}
                    </div>
                  </fieldset>

                  {/* 7 Custom Color Pickers */}
                  <fieldset className="space-y-3">
                    <legend className="text-sm font-extrabold text-[#1f1a15]">
                      تخصيص الألوان بالتفصيل
                    </legend>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {COLOR_FIELDS.map((field) => (
                        <ColorControl
                          key={field.key}
                          id={`${uid}-color-${field.key}`}
                          label={field.label}
                          hint={field.hint}
                          value={draft[field.key]}
                          onChange={(hex) => updateDraft(field.key, hex)}
                        />
                      ))}
                    </div>
                  </fieldset>

                  {/* QR Dot Style */}
                  <fieldset className="space-y-2.5">
                    <legend className="flex items-center gap-2 text-sm font-extrabold text-[#1f1a15]">
                      <QrCode className="h-4 w-4 text-[#b8892e]" aria-hidden="true" />
                      <span>شكل نقاط رمز QR</span>
                    </legend>
                    <div className="grid grid-cols-2 gap-2.5">
                      {QR_DOT_OPTIONS.map((opt) => {
                        const selected = draft.qrDotStyle === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => updateDraft("qrDotStyle", opt.value)}
                            className={`flex min-h-[56px] cursor-pointer flex-col items-start justify-center rounded-xl border-2 px-3.5 py-2.5 text-start transition focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] ${
                              selected
                                ? "border-[#b8892e] bg-[#fcf8f0] text-[#1f1a15]"
                                : "border-[#e7dfd2] bg-white text-[#4b3e30] hover:border-[#cbb898]"
                            }`}
                          >
                            <span className="flex w-full items-center justify-between text-sm font-bold">
                              <span>{opt.label}</span>
                              {selected && (
                                <Check className="h-4 w-4 text-[#b8892e]" aria-hidden="true" />
                              )}
                            </span>
                            <span className="text-xs text-[#75624d]">{opt.hint}</span>
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>

                  {/* QR Eye Style */}
                  <fieldset className="space-y-2.5">
                    <legend className="text-sm font-extrabold text-[#1f1a15]">
                      شكل زوايا رمز QR (العيون)
                    </legend>
                    <div className="grid grid-cols-3 gap-2.5">
                      {QR_EYE_OPTIONS.map((opt) => {
                        const selected = draft.qrEyeStyle === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => updateDraft("qrEyeStyle", opt.value)}
                            className={`inline-flex min-h-[48px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border-2 px-3 py-2 text-sm font-bold transition focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] ${
                              selected
                                ? "border-[#b8892e] bg-[#fcf8f0] text-[#1f1a15]"
                                : "border-[#e7dfd2] bg-white text-[#4b3e30] hover:border-[#cbb898]"
                            }`}
                          >
                            {selected && (
                              <Check className="h-4 w-4 text-[#b8892e]" aria-hidden="true" />
                            )}
                            <span>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>

                  {/* QR Center Emblem */}
                  <fieldset className="space-y-2.5">
                    <legend className="text-sm font-extrabold text-[#1f1a15]">
                      الشعار الأوسط داخل رمز QR (مع تصحيح أخطاء عالي H)
                    </legend>
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                      {QR_EMBLEM_OPTIONS.map((opt) => {
                        const selected = draft.qrEmblem === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => updateDraft("qrEmblem", opt.value)}
                            className={`flex min-h-[48px] cursor-pointer items-center justify-between gap-2 rounded-xl border-2 px-3 py-2 text-sm font-bold transition focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] ${
                              selected
                                ? "border-[#b8892e] bg-[#fcf8f0] text-[#1f1a15]"
                                : "border-[#e7dfd2] bg-white text-[#4b3e30] hover:border-[#cbb898]"
                            }`}
                          >
                            <span className="flex items-center gap-2">
                              <span
                                aria-hidden="true"
                                className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[#f4efe6] text-sm text-[#8c6720]"
                              >
                                {opt.badge}
                              </span>
                              <span>{opt.label}</span>
                            </span>
                            {selected && (
                              <Check
                                className="h-4 w-4 shrink-0 text-[#b8892e]"
                                aria-hidden="true"
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                </div>
              </div>

              {/* Tab Panel 3: Typography, Border & Aspect */}
              <div
                role="tabpanel"
                aria-labelledby={`${uid}-tab-typography-frame`}
                hidden={activeTab !== "typography-frame"}
              >
                <div className="space-y-6 p-4 sm:p-5">
                  {/* Font Family */}
                  <fieldset className="space-y-2.5">
                    <legend className="text-sm font-extrabold text-[#1f1a15]">
                      الخط العربي للعناوين وأسماء الضيوف
                    </legend>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {FONT_OPTIONS.map((font) => {
                        const selected = draft.fontFamily === font.value;
                        return (
                          <button
                            key={font.value}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => updateDraft("fontFamily", font.value)}
                            className={`flex cursor-pointer flex-col items-start gap-1.5 rounded-xl border-2 p-3.5 text-start transition focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] ${
                              selected
                                ? "border-[#b8892e] bg-[#fcf8f0]"
                                : "border-[#e7dfd2] bg-white hover:border-[#cbb898]"
                            }`}
                          >
                            <span className="flex w-full items-center justify-between text-xs font-bold text-[#6f5d48]">
                              <span>{font.label}</span>
                              {selected && (
                                <Check className="h-4 w-4 text-[#b8892e]" aria-hidden="true" />
                              )}
                            </span>
                            <span
                              className="text-lg font-bold text-[#1f1a15]"
                              style={{ fontFamily: font.cssFamily }}
                            >
                              {font.sample}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>

                  {/* Border Style */}
                  <fieldset className="space-y-2.5">
                    <legend className="text-sm font-extrabold text-[#1f1a15]">
                      نمط الإطار والزخرفة
                    </legend>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {BORDER_OPTIONS.map((border) => {
                        const selected = draft.borderStyle === border.value;
                        return (
                          <button
                            key={border.value}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => updateDraft("borderStyle", border.value)}
                            className={`flex min-h-[58px] cursor-pointer flex-col items-start justify-center rounded-xl border-2 px-4 py-2.5 text-start transition focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] ${
                              selected
                                ? "border-[#b8892e] bg-[#fcf8f0]"
                                : "border-[#e7dfd2] bg-white hover:border-[#cbb898]"
                            }`}
                          >
                            <span className="flex w-full items-center justify-between text-sm font-bold text-[#1f1a15]">
                              <span>{border.label}</span>
                              {selected && (
                                <Check className="h-4 w-4 text-[#b8892e]" aria-hidden="true" />
                              )}
                            </span>
                            <span className="text-xs text-[#6f5d48]">{border.desc}</span>
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>

                  {/* Card Aspect Ratio */}
                  <fieldset className="space-y-2.5">
                    <legend className="text-sm font-extrabold text-[#1f1a15]">
                      مقاس الكارت وأبعاده
                    </legend>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                      {ASPECT_OPTIONS.map((aspect) => {
                        const selected = draft.cardAspect === aspect.value;
                        return (
                          <button
                            key={aspect.value}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => updateDraft("cardAspect", aspect.value)}
                            className={`flex min-h-[64px] cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 px-3 py-2.5 text-center transition focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] ${
                              selected
                                ? "border-[#b8892e] bg-[#fcf8f0] text-[#1f1a15]"
                                : "border-[#e7dfd2] bg-white text-[#4b3e30] hover:border-[#cbb898]"
                            }`}
                          >
                            <span className="flex items-center gap-1.5 text-sm font-bold">
                              {selected && (
                                <Check className="h-4 w-4 text-[#b8892e]" aria-hidden="true" />
                              )}
                              <span>{aspect.label}</span>
                            </span>
                            <span dir="ltr" className="font-mono text-xs text-[#75624d]">
                              {aspect.dims}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                </div>
              </div>

              {/* Tab Panel 4: Texts & Visibility Toggles */}
              <div
                role="tabpanel"
                aria-labelledby={`${uid}-tab-content-visibility`}
                hidden={activeTab !== "content-visibility"}
              >
                <div className="space-y-6 p-4 sm:p-5">
                  <fieldset className="space-y-4">
                    <legend className="text-sm font-extrabold text-[#1f1a15]">
                      العبارات المطبوعة على الكارت
                    </legend>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor={`${uid}-header-phrase`}
                          className="text-sm font-bold text-[#1f1a15]"
                        >
                          عبارة أعلى الدعوة
                        </label>
                        <span className="text-xs text-[#6f5d48]">
                          {draft.headerPhrase.length} / 160
                        </span>
                      </div>
                      <input
                        id={`${uid}-header-phrase`}
                        name="headerPhrase"
                        type="text"
                        maxLength={160}
                        value={draft.headerPhrase}
                        onChange={(e) => updateDraft("headerPhrase", e.target.value)}
                        aria-describedby={`${uid}-header-phrase-hint`}
                        className="min-h-[48px] w-full rounded-xl border border-[#cfc3b0] bg-[#fcfaf7] px-3.5 py-2.5 text-base text-[#1f1a15] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e]"
                      />
                      <p id={`${uid}-header-phrase-hint`} className="text-xs text-[#6f5d48]">
                        اختر عبارة جاهزة أو اكتب عبارتك الخاصة:
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {QUICK_HEADER_PHRASES.map((phrase) => (
                          <button
                            key={phrase}
                            type="button"
                            onClick={() => updateDraft("headerPhrase", phrase)}
                            className="cursor-pointer rounded-full border border-[#dfd5c5] bg-white px-3 py-1.5 text-xs font-medium text-[#544637] transition hover:border-[#b8892e] hover:bg-[#fcf8f0] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e]"
                          >
                            {phrase}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor={`${uid}-qr-caption`}
                          className="text-sm font-bold text-[#1f1a15]"
                        >
                          عبارة أسفل رمز QR
                        </label>
                        <span className="text-xs text-[#6f5d48]">
                          {draft.qrCaption.length} / 120
                        </span>
                      </div>
                      <input
                        id={`${uid}-qr-caption`}
                        name="qrCaption"
                        type="text"
                        maxLength={120}
                        value={draft.qrCaption}
                        onChange={(e) => updateDraft("qrCaption", e.target.value)}
                        className="min-h-[48px] w-full rounded-xl border border-[#cfc3b0] bg-[#fcfaf7] px-3.5 py-2.5 text-base text-[#1f1a15] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e]"
                      />
                    </div>
                  </fieldset>

                  <fieldset className="space-y-3">
                    <legend className="text-sm font-extrabold text-[#1f1a15]">
                      العناصر الظاهرة في الكارت
                    </legend>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {(
                        [
                          {
                            key: "showDate",
                            label: "عرض التاريخ والوقت",
                            desc: "إظهار موعد الحفل أعلى رمز QR",
                          },
                          {
                            key: "showHall",
                            label: "عرض اسم القاعة / المكان",
                            desc: "إظهار شارة القاعة أسفل العنوان",
                          },
                          {
                            key: "showSeat",
                            label: "عرض مكان الكرسي",
                            desc: "إبراز الطاولة والمقعد للضيف",
                          },
                          {
                            key: "showVerifiedSeal",
                            label: "عرض ختم التوثيق (✓)",
                            desc: "عبارة (دعوة موثّقة برمز QR ✓)",
                          },
                        ] as const
                      ).map((item) => {
                        const inputId = `${uid}-toggle-${item.key}`;
                        return (
                          <div
                            key={item.key}
                            className="flex items-start gap-3 rounded-xl border border-[#e7dfd2] bg-[#fcfaf7] p-3.5"
                          >
                            <input
                              id={inputId}
                              name={item.key}
                              type="checkbox"
                              checked={draft[item.key]}
                              onChange={(e) => updateDraft(item.key, e.target.checked)}
                              className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-[#b8892e] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e]"
                            />
                            <label htmlFor={inputId} className="cursor-pointer space-y-0.5">
                              <span className="block text-sm font-bold text-[#1f1a15]">
                                {item.label}
                              </span>
                              <span className="block text-xs text-[#6f5d48]">{item.desc}</span>
                            </label>
                          </div>
                        );
                      })}
                    </div>
                  </fieldset>
                </div>
              </div>

              {/* Guided Prev / Next Studio Section Flow Footer */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[#ece4d7] bg-[#fcfaf7] px-4 py-3 sm:px-5">
                {prevTab ? (
                  <button
                    type="button"
                    onClick={() => handleSelectStudioTab(prevTab.id)}
                    className="inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#d6c9b6] bg-white px-3.5 py-2 text-xs font-bold text-[#1f1a15] transition hover:border-[#b8892e] hover:bg-[#fcf8f0] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] sm:text-sm"
                  >
                    <ArrowRight className="h-4 w-4 text-[#8c6720]" aria-hidden="true" />
                    <span>السابق: {prevTab.label}</span>
                  </button>
                ) : onBack ? (
                  <button
                    type="button"
                    onClick={onBack}
                    className="inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#d6c9b6] bg-white px-3.5 py-2 text-xs font-bold text-[#1f1a15] transition hover:border-[#b8892e] hover:bg-[#fcf8f0] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] sm:text-sm"
                  >
                    <ArrowRight className="h-4 w-4 text-[#8c6720]" aria-hidden="true" />
                    <span>العودة لإنشاء QR</span>
                  </button>
                ) : (
                  <span />
                )}

                {nextTab ? (
                  <button
                    type="button"
                    onClick={() => handleSelectStudioTab(nextTab.id)}
                    className="inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#1f1a15] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#352d24] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] sm:text-sm"
                  >
                    <span>التالي: {nextTab.label}</span>
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      if (hasUnsavedChanges) {
                        void persistDesign(Boolean(onBack));
                      } else if (onBack) {
                        onBack();
                      }
                    }}
                    disabled={busySaving}
                    className="inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#059669] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#047857] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#059669] disabled:cursor-not-allowed disabled:opacity-65 sm:text-sm"
                  >
                    <Check className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {hasUnsavedChanges
                        ? onBack
                          ? "حفظ والعودة لإنشاء QR ✓"
                          : "حفظ التصميم ✓"
                        : onBack
                          ? "تم — العودة لإنشاء QR"
                          : "التصميم جاهز ✓"}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Live Card Preview Column (Top & collapsible on mobile, Sticky side-by-side on desktop) */}
          <aside
            aria-label="معاينة حية لكارت الدعوة"
            className="order-first space-y-3 lg:order-last lg:sticky lg:top-20 lg:col-span-5"
          >
            <div className="rounded-2xl border border-[#e6ddd0] bg-white p-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <span className="text-sm font-extrabold text-[#1f1a15]">
                    معاينة حية — {activeTemplateMeta.nameAr}
                  </span>
                  <div className="flex items-center gap-2 text-xs text-[#6f5d48]">
                    <span>بدقة الطباعة</span>
                    <span aria-hidden="true">•</span>
                    <span
                      className={`inline-flex items-center gap-1 font-bold ${
                        contrast.isSafe ? "text-[#047857]" : "text-[#b91c1c]"
                      }`}
                    >
                      {contrast.isSafe ? (
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>تباين {contrast.ratio}:1</span>
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-pressed={previewCheckedIn}
                    onClick={() => setPreviewCheckedIn((prev) => !prev)}
                    className={`inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] ${
                      previewCheckedIn
                        ? "border-[#059669] bg-[#ecfdf5] text-[#047857]"
                        : "border-[#d6c9b6] bg-[#fcfaf7] text-[#544637] hover:border-[#b8892e]"
                    }`}
                  >
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{previewCheckedIn ? "✓ ختم الدخول ظاهر" : "ختم الدخول"}</span>
                  </button>

                  <button
                    type="button"
                    aria-expanded={mobilePreviewExpanded}
                    onClick={() => setMobilePreviewExpanded((prev) => !prev)}
                    className="inline-flex min-h-[38px] cursor-pointer items-center gap-1 rounded-xl border border-[#d6c9b6] bg-white px-3 py-1.5 text-xs font-bold text-[#1f1a15] transition hover:border-[#b8892e] hover:bg-[#fcf8f0] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] lg:hidden"
                  >
                    {mobilePreviewExpanded ? (
                      <>
                        <ChevronUp className="h-3.5 w-3.5 text-[#8c6720]" aria-hidden="true" />
                        <span>إخفاء المعاينة</span>
                      </>
                    ) : (
                      <>
                        <ChevronDown className="h-3.5 w-3.5 text-[#8c6720]" aria-hidden="true" />
                        <span>إظهار المعاينة الحيّة</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div
                className={`mt-3 mx-auto max-w-[300px] sm:max-w-[340px] lg:block lg:max-w-[390px] ${
                  mobilePreviewExpanded ? "block" : "hidden"
                }`}
              >
                <QrCardPreview
                  event={event}
                  guest={previewGuest}
                  design={draft}
                  isPreviewDraft={false}
                  showCheckedInStamp={previewCheckedIn}
                  showActions={false}
                />
              </div>
            </div>
          </aside>
        </div>

        {/* Floating Sticky Unsaved Changes Bar (always reachable while scrolling deep inside pickers) */}
        {hasUnsavedChanges && (
          <div
            role="region"
            aria-label="إجراءات حفظ التعديلات"
            className="sticky bottom-20 z-30 rounded-2xl border-2 border-[#b8892e]/55 bg-[#fffdf9]/95 p-3.5 shadow-[0_12px_36px_rgba(31,26,21,0.18)] backdrop-blur-md lg:bottom-4"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#fef3c7] text-[#b45309]">
                  <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-[#1f1a15]">
                    تعديلات غير محفوظة على التصميم
                  </p>
                  <p className="text-xs text-[#6f5d48]">
                    احفظ لتطبيق الشكل الجديد على جميع بطاقات الضيوف، أو تراجع للعودة للشكل السابق.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDiscardChanges}
                  disabled={busySaving}
                  className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#d6c9b6] bg-white px-3.5 py-2 text-sm font-semibold text-[#544637] transition hover:border-[#b8892e] hover:bg-[#fcf8f0] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Undo2 className="h-4 w-4 text-[#8c6720]" aria-hidden="true" />
                  <span>تراجع</span>
                </button>

                <button
                  type="submit"
                  disabled={busySaving}
                  className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#b8892e] px-4 py-2 text-sm font-bold text-white shadow-xs transition hover:bg-[#9c7222] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#1f1a15] disabled:cursor-not-allowed disabled:opacity-65"
                >
                  {savingMode === "save" || (isSaving && savingMode !== "save-and-back") ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Save className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>
                    {savingMode === "save" || (isSaving && savingMode !== "save-and-back")
                      ? "جاري الحفظ..."
                      : "حفظ التصميم"}
                  </span>
                </button>

                {onBack && (
                  <button
                    type="button"
                    onClick={() => void persistDesign(true)}
                    disabled={busySaving}
                    className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#059669] px-4 py-2 text-sm font-bold text-white shadow-xs transition hover:bg-[#047857] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#059669] disabled:cursor-not-allowed disabled:opacity-65"
                  >
                    {savingMode === "save-and-back" ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Check className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>
                      {savingMode === "save-and-back"
                        ? "جاري الحفظ..."
                        : "حفظ والعودة لإنشاء QR ✓"}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        <span className="sr-only" role="status" aria-live="polite">
          {statusMessage}
        </span>
      </form>
    </section>
  );
}
