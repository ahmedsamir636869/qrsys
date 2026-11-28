"use client";

import {
  AlertCircle,
  AlertTriangle,
  ArrowUpLeft,
  Check,
  CheckCircle2,
  Copy,
  Database,
  ExternalLink,
  Info,
  Loader2,
  Palette,
  Plus,
  QrCode,
  RefreshCw,
  ScanLine,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { DesignStudio, type StudioTabId } from "@/components/DesignStudio";
import { EventHeaderBar } from "@/components/EventHeaderBar";
import { GateScanner } from "@/components/GateScanner";
import { GuestsManager } from "@/components/GuestsManager";
import { QuickGenerator } from "@/components/QuickGenerator";
import {
  apiCreateEvent,
  apiDeleteEvent,
  apiGetStorageStatus,
  apiListEvents,
  apiListGuests,
  apiUpdateEvent,
  type StorageStatusResponse,
} from "@/lib/api-client";
import { DESIGN_PRESETS } from "@/lib/default-design";
import { TEMPLATE_LIST } from "@/lib/templates";
import type {
  CreateEventInput,
  DesignConfig,
  EventWithStats,
  GuestRecord,
  TemplateId,
  UpdateEventInput,
} from "@/lib/types";

export interface AppWorkspaceProps {
  initialEvents: EventWithStats[];
  initialEventId: string | null;
  initialGuests: GuestRecord[];
}

type WorkspaceTab = "generator" | "design" | "guests" | "scanner";

const TAB_NAV_EVENT = "dawati:tab-nav";

const VALID_WORKSPACE_TABS = new Set<WorkspaceTab>([
  "generator",
  "design",
  "guests",
  "scanner",
]);

const VALID_STUDIO_TABS = new Set<StudioTabId>([
  "templates",
  "colors-qr",
  "typography-frame",
  "content-visibility",
]);

function parseWorkspaceTab(raw: string | null): WorkspaceTab {
  if (raw && VALID_WORKSPACE_TABS.has(raw as WorkspaceTab)) {
    return raw as WorkspaceTab;
  }
  return "generator";
}

function parseStudioTab(raw: string | null): StudioTabId | undefined {
  if (raw && VALID_STUDIO_TABS.has(raw as StudioTabId)) {
    return raw as StudioTabId;
  }
  return undefined;
}

function subscribeToUrlLocation(callback: () => void): () => void {
  window.addEventListener("popstate", callback);
  window.addEventListener(TAB_NAV_EVENT, callback);
  return () => {
    window.removeEventListener("popstate", callback);
    window.removeEventListener(TAB_NAV_EVENT, callback);
  };
}

function getClientSearchSnapshot(): string {
  return window.location.search;
}

function getServerSearchSnapshot(): string {
  return "";
}

function smoothScrollToTop(): void {
  if (typeof window === "undefined") return;
  const prefersReduced =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top: 0, behavior: prefersReduced ? "auto" : "smooth" });
}

type ToastType = "success" | "warning" | "error" | "info";

interface ToastItem {
  id: string;
  type: ToastType;
  message: string;
  durationMs: number;
}

interface ToastCardProps {
  toast: ToastItem;
  onDismiss: (id: string) => void;
}

function ToastCard({ toast, onDismiss }: ToastCardProps) {
  const [isPaused, setIsPaused] = useState(false);

  useEffect(() => {
    if (isPaused) return;
    const timer = window.setTimeout(() => {
      onDismiss(toast.id);
    }, toast.durationMs);
    return () => window.clearTimeout(timer);
  }, [isPaused, toast.id, toast.durationMs, onDismiss]);

  const styleMap: Record<ToastType, string> = {
    success:
      "border-emerald-200 bg-emerald-50 text-emerald-950 shadow-emerald-950/10",
    warning: "border-amber-300 bg-amber-50 text-amber-950 shadow-amber-950/10",
    error: "border-red-200 bg-red-50 text-red-950 shadow-red-950/10",
    info: "border-[#e2cfa7] bg-[#fffdf7] text-[#1f1a15] shadow-[#1f1a15]/10",
  };

  const iconMap: Record<ToastType, React.ReactNode> = {
    success: <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />,
    warning: <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />,
    error: <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />,
    info: <Info className="h-4 w-4 shrink-0 text-[#b8892e]" />,
  };

  return (
    <div
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      onFocus={() => setIsPaused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsPaused(false);
        }
      }}
      className={`pointer-events-auto flex items-start justify-between gap-3 rounded-2xl border px-4 py-3 text-sm font-semibold shadow-lg transition motion-reduce:transition-none ${styleMap[toast.type]}`}
    >
      <div className="flex items-start gap-2.5 leading-snug">
        <span className="mt-0.5">{iconMap[toast.type]}</span>
        <span>{toast.message}</span>
      </div>
      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        aria-label="إغلاق الإشعار"
        className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-lg opacity-70 transition hover:bg-black/5 hover:opacity-100 focus-visible:ring-2 focus-visible:ring-[#b8892e] focus-visible:outline-none"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

function extractSupabaseProjectRef(host: string | null): string | null {
  if (!host) return null;
  const cleanHost = host.trim().toLowerCase().split(":")[0] ?? "";
  if (
    !cleanHost.endsWith(".supabase.co") &&
    !cleanHost.endsWith(".supabase.in")
  ) {
    return null;
  }
  const ref = cleanHost.split(".")[0] ?? "";
  return /^[a-z0-9-]+$/i.test(ref) ? ref : null;
}

function isPointerOutsideDialog(
  e: React.PointerEvent<HTMLDialogElement>,
  dialog: HTMLDialogElement,
): boolean {
  const rect = dialog.getBoundingClientRect();
  return (
    e.clientX < rect.left ||
    e.clientX > rect.right ||
    e.clientY < rect.top ||
    e.clientY > rect.bottom
  );
}

export function AppWorkspace({
  initialEvents,
  initialEventId,
  initialGuests,
}: AppWorkspaceProps) {
  const [events, setEvents] = useState<EventWithStats[]>(initialEvents);
  const [activeEventId, setActiveEventId] = useState<string | null>(
    initialEventId ?? initialEvents[0]?.id ?? null,
  );
  const [guests, setGuests] = useState<GuestRecord[]>(initialGuests);

  // SSR-safe URL-synced workspace tab & optional design studio section
  const urlSearch = useSyncExternalStore(
    subscribeToUrlLocation,
    getClientSearchSnapshot,
    getServerSearchSnapshot,
  );

  const activeTab = useMemo<WorkspaceTab>(() => {
    const params = new URLSearchParams(urlSearch);
    return parseWorkspaceTab(params.get("tab"));
  }, [urlSearch]);

  const designInitialTab = useMemo<StudioTabId | undefined>(() => {
    if (activeTab !== "design") return undefined;
    const params = new URLSearchParams(urlSearch);
    return parseStudioTab(params.get("section"));
  }, [activeTab, urlSearch]);

  const navigateToTab = useCallback(
    (
      nextTab: WorkspaceTab,
      options?: { designSection?: StudioTabId; replace?: boolean },
    ) => {
      if (typeof window !== "undefined") {
        const url = new URL(window.location.href);
        url.searchParams.set("tab", nextTab);
        if (nextTab === "design" && options?.designSection) {
          url.searchParams.set("section", options.designSection);
        } else {
          url.searchParams.delete("section");
        }

        const nextHref = `${url.pathname}${url.search}${url.hash}`;
        const currentHref = `${window.location.pathname}${window.location.search}${window.location.hash}`;
        const historyState = {
          tab: nextTab,
          designSection:
            nextTab === "design" ? options?.designSection : undefined,
        };

        if (options?.replace) {
          window.history.replaceState(historyState, "", nextHref);
        } else if (nextHref !== currentHref) {
          window.history.pushState(historyState, "", nextHref);
        }

        window.dispatchEvent(new Event(TAB_NAV_EVENT));
        smoothScrollToTop();
      }
    },
    [],
  );

  useEffect(() => {
    const onPopState = () => {
      smoothScrollToTop();
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const [isLoadingGuests, setIsLoadingGuests] = useState(false);
  const [isSavingDesign, setIsSavingDesign] = useState(false);
  const [isSwitchingTemplate, setIsSwitchingTemplate] = useState(false);
  const [isBootstrappingEvent, setIsBootstrappingEvent] = useState(false);

  // Supabase storage status + setup dialog state
  const [storageStatus, setStorageStatus] =
    useState<StorageStatusResponse | null>(null);
  const [isCheckingStorage, setIsCheckingStorage] = useState(false);
  const [storageCheckMessage, setStorageCheckMessage] = useState<string | null>(
    null,
  );
  const [sqlCopied, setSqlCopied] = useState(false);
  const supabaseDialogRef = useRef<HTMLDialogElement>(null);
  const supabasePressedOutsideRef = useRef(false);
  const copyResetTimerRef = useRef<number | null>(null);

  // Toast notifications + ARIA live announcement
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");
  const toastSeqRef = useRef(0);
  const fetchSeqRef = useRef(0);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const notify = useCallback((type: ToastType, message: string) => {
    toastSeqRef.current += 1;
    const id = `toast-${toastSeqRef.current}`;
    const durationMs = type === "error" || type === "warning" ? 6500 : 4200;

    setToasts((prev) => [...prev.slice(-3), { id, type, message, durationMs }]);
    setLiveAnnouncement(message);

    // Progressive enhancement: native ariaNotify() when available
    if (typeof document !== "undefined") {
      const docWithAriaNotify = document as Document & {
        ariaNotify?: (text: string) => void;
      };
      if (typeof docWithAriaNotify.ariaNotify === "function") {
        try {
          docWithAriaNotify.ariaNotify(message);
        } catch {
          // Live region fallback remains active
        }
      }
    }
  }, []);

  // Non-blocking background check of Supabase storage status on mount
  useEffect(() => {
    let cancelled = false;
    void apiGetStorageStatus()
      .then((status) => {
        if (!cancelled) {
          setStorageStatus(status);
        }
      })
      .catch(() => {
        // Silent fallback: never fail loudly if offline or status check unavailable
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Configure progressive closedby="any" and reset returnValue on close per `dialog` guidance
  useEffect(() => {
    const dlg = supabaseDialogRef.current;
    if (!dlg) return;
    dlg.setAttribute("closedby", "any");
    const onClose = () => {
      dlg.returnValue = "";
    };
    dlg.addEventListener("close", onClose);
    return () => dlg.removeEventListener("close", onClose);
  }, []);

  useEffect(() => {
    return () => {
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
    };
  }, []);

  const activeEvent = useMemo<EventWithStats | null>(() => {
    if (events.length === 0) return null;
    if (activeEventId) {
      const match = events.find((e) => e.id === activeEventId);
      if (match) return match;
    }
    return events[0] ?? null;
  }, [events, activeEventId]);

  const loadGuestsForEvent = useCallback(
    async (eventId: string) => {
      const seq = ++fetchSeqRef.current;
      setIsLoadingGuests(true);
      try {
        const list = await apiListGuests(eventId);
        if (seq === fetchSeqRef.current) {
          setGuests(list);
        }
      } catch (err) {
        if (seq === fetchSeqRef.current) {
          notify(
            "error",
            err instanceof Error ? err.message : "تعذر تحميل قائمة الضيوف",
          );
        }
      } finally {
        if (seq === fetchSeqRef.current) {
          setIsLoadingGuests(false);
        }
      }
    },
    [notify],
  );

  const refreshActiveEventData = useCallback(
    async (overrideEventId?: string) => {
      const targetId = overrideEventId ?? activeEvent?.id ?? null;
      const seq = ++fetchSeqRef.current;
      try {
        const [freshEvents, freshGuests] = await Promise.all([
          apiListEvents(),
          targetId ? apiListGuests(targetId) : Promise.resolve([]),
        ]);
        if (seq !== fetchSeqRef.current) return;

        setEvents(freshEvents);
        if (targetId && freshEvents.some((ev) => ev.id === targetId)) {
          setActiveEventId(targetId);
          setGuests(freshGuests);
        } else if (freshEvents[0]) {
          const fallbackId = freshEvents[0].id;
          setActiveEventId(fallbackId);
          const fallbackGuests = await apiListGuests(fallbackId);
          if (seq === fetchSeqRef.current) {
            setGuests(fallbackGuests);
          }
        } else {
          setActiveEventId(null);
          setGuests([]);
        }
      } catch (err) {
        if (seq === fetchSeqRef.current) {
          notify(
            "error",
            err instanceof Error ? err.message : "تعذر تحديث البيانات",
          );
        }
      }
    },
    [activeEvent?.id, notify],
  );

  const handleSelectEvent = useCallback(
    (nextEventId: string) => {
      if (nextEventId === activeEvent?.id) return;
      setActiveEventId(nextEventId);
      void loadGuestsForEvent(nextEventId);
    },
    [activeEvent?.id, loadGuestsForEvent],
  );

  const handleCreateEvent = useCallback(
    async (input: CreateEventInput) => {
      const created = await apiCreateEvent(input);
      const freshEvents = await apiListEvents();
      setEvents(freshEvents);
      setActiveEventId(created.id);
      setGuests([]);
      notify("success", `تم إنشاء مناسبة «${created.eventTitle}» بنجاح`);
    },
    [notify],
  );

  const handleUpdateEvent = useCallback(
    async (id: string, patch: UpdateEventInput) => {
      const updated = await apiUpdateEvent(id, patch);
      setEvents((prev) =>
        prev.map((ev) => (ev.id === updated.id ? updated : ev)),
      );
      notify("success", "تم حفظ بيانات المناسبة بنجاح");
    },
    [notify],
  );

  const handleDeleteEvent = useCallback(
    async (id: string) => {
      await apiDeleteEvent(id);
      const freshEvents = await apiListEvents();
      setEvents(freshEvents);
      const next = freshEvents[0] ?? null;
      setActiveEventId(next?.id ?? null);
      if (next) {
        await loadGuestsForEvent(next.id);
      } else {
        setGuests([]);
      }
      notify("info", "تم حذف المناسبة بنجاح");
    },
    [loadGuestsForEvent, notify],
  );

  const handleSaveDesign = useCallback(
    async (design: DesignConfig) => {
      if (!activeEvent) return;
      setIsSavingDesign(true);
      try {
        const updated = await apiUpdateEvent(activeEvent.id, { design });
        setEvents((prev) =>
          prev.map((ev) => (ev.id === updated.id ? updated : ev)),
        );
        notify("success", "تم حفظ تصميم كروت الدعوة وتطبيقه بنجاح ✓");
      } catch (err) {
        notify(
          "error",
          err instanceof Error ? err.message : "تعذر حفظ التصميم",
        );
        throw err;
      } finally {
        setIsSavingDesign(false);
      }
    },
    [activeEvent, notify],
  );

  const handleQuickSelectTemplate = useCallback(
    async (templateId: TemplateId) => {
      if (!activeEvent) return;
      setIsSwitchingTemplate(true);
      try {
        const preset = DESIGN_PRESETS[templateId];
        const updated = await apiUpdateEvent(activeEvent.id, {
          design: { ...preset },
        });
        setEvents((prev) =>
          prev.map((ev) => (ev.id === updated.id ? updated : ev)),
        );
        const tplInfo = TEMPLATE_LIST.find((t) => t.id === templateId);
        notify(
          "success",
          tplInfo
            ? `تم تطبيق قالب «${tplInfo.nameAr}» على جميع الكروت`
            : "تم تغيير قالب التصميم بنجاح",
        );
      } catch (err) {
        notify(
          "error",
          err instanceof Error ? err.message : "تعذر تغيير قالب التصميم",
        );
      } finally {
        setIsSwitchingTemplate(false);
      }
    },
    [activeEvent, notify],
  );

  const handleCreateDefaultFirstEvent = async () => {
    setIsBootstrappingEvent(true);
    try {
      await handleCreateEvent({
        eventType: "wedding",
        groomName: "أحمد",
        brideName: "سارة",
        hallName: "القاعة الملكية",
        eventDate: "",
        eventTime: "20:00",
        welcomeNote: "بحضوركم تكتمل فرحتنا وتزدان ليلتنا.",
        design: { ...DESIGN_PRESETS["royal-gold"] },
      });
    } catch (err) {
      notify(
        "error",
        err instanceof Error ? err.message : "تعذر إنشاء المناسبة",
      );
    } finally {
      setIsBootstrappingEvent(false);
    }
  };

  const openSupabaseDialog = () => {
    setStorageCheckMessage(null);
    setSqlCopied(false);
    supabaseDialogRef.current?.showModal();
  };

  const closeSupabaseDialog = () => {
    supabaseDialogRef.current?.close();
  };

  const handleCopyMigrationSql = async () => {
    const sql = storageStatus?.migrationSql ?? "";
    if (!sql.trim()) return;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(sql);
      } else {
        const area = document.createElement("textarea");
        area.value = sql;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        document.execCommand("copy");
        area.remove();
      }
      setSqlCopied(true);
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
      copyResetTimerRef.current = window.setTimeout(() => {
        setSqlCopied(false);
      }, 2500);
    } catch {
      setStorageCheckMessage(
        "تعذر النسخ التلقائي — يمكنك تحديد الكود أدناه ونسخه يدوياً.",
      );
    }
  };

  const handleRecheckStorageStatus = async () => {
    if (isCheckingStorage) return;
    setIsCheckingStorage(true);
    setStorageCheckMessage(null);
    try {
      const fresh = await apiGetStorageStatus();
      setStorageStatus(fresh);
      if (fresh.tablesReady) {
        closeSupabaseDialog();
        notify("success", "تم الاتصال بـ Supabase بنجاح ✓");
        await refreshActiveEventData();
      } else {
        setStorageCheckMessage(
          "الجداول غير موجودة بعد في Supabase — تأكد من تنفيذ كود SQL في SQL Editor ثم أعد الفحص.",
        );
      }
    } catch {
      setStorageCheckMessage(
        "تعذر فحص الاتصال حالياً، يرجى التأكد من اتصال الشبكة والمحاولة مرة أخرى.",
      );
    } finally {
      setIsCheckingStorage(false);
    }
  };

  const supabaseProjectRef = useMemo(
    () => extractSupabaseProjectRef(storageStatus?.projectHost ?? null),
    [storageStatus?.projectHost],
  );
  const supabaseSqlEditorUrl = supabaseProjectRef
    ? `https://supabase.com/dashboard/project/${supabaseProjectRef}/sql/new`
    : "https://supabase.com/dashboard";

  const checkedInCount = activeEvent?.stats.checkedInCount ?? 0;
  const totalGuests = activeEvent?.stats.totalGuests ?? guests.length;

  const navItems: Array<{
    id: WorkspaceTab;
    label: string;
    mobileLabel: string;
    icon: React.ReactNode;
    badge?: string;
  }> = [
    {
      id: "generator",
      label: "إنشاء QR سريع",
      mobileLabel: "إنشاء QR",
      icon: <QrCode className="h-4 w-4" />,
    },
    {
      id: "design",
      label: "قوالب وتخصيص الديزاين",
      mobileLabel: "الديزاين",
      icon: <Palette className="h-4 w-4" />,
    },
    {
      id: "guests",
      label: "الضيوف والحضور",
      mobileLabel: "الضيوف",
      icon: <Users className="h-4 w-4" />,
      badge: `${checkedInCount}/${totalGuests}`,
    },
    {
      id: "scanner",
      label: "مسح QR والدخول",
      mobileLabel: "المسح",
      icon: <ScanLine className="h-4 w-4" />,
    },
  ];

  return (
    <div className="min-h-screen bg-[#faf7f2] text-[#1f1a15]">
      {/* Sticky Top Navigation Header */}
      <header className="sticky top-0 z-40 border-b border-[#e5d9c3] bg-[#fffdf9]/95 backdrop-blur-md">
        <div className="mx-auto max-w-7xl px-3 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between gap-2 py-2.5 lg:gap-2.5 lg:py-3">
            {/* Clickable Brand Logo -> Returns Home cleanly */}
            <button
              type="button"
              onClick={() => navigateToTab("generator")}
              aria-label="دعوتي QR — العودة إلى إنشاء QR سريع"
              className="group flex shrink-0 cursor-pointer items-center gap-2 rounded-2xl text-right transition hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[#b8892e] focus-visible:outline-none sm:gap-2.5"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#c89a3b] to-[#986d1c] text-white shadow-sm transition group-hover:scale-[1.03]">
                <Sparkles className="h-4.5 w-4.5" />
              </span>
              <span className="block leading-tight whitespace-nowrap">
                <span className="block font-[family-name:var(--font-amiri)] text-lg font-bold tracking-tight text-[#1f1a15] sm:text-xl">
                  دعوتي <span className="text-[#b8892e]">QR</span>
                </span>
                <span className="hidden text-[11px] font-medium text-[#75624d] xl:block">
                  دعوات الأفراح والحفلات الموثّقة
                </span>
              </span>
            </button>

            {/* External Gate Screen Link & Supabase Status Pill (mobile/desktop) */}
            <div className="flex shrink-0 items-center gap-1.5 lg:order-3">
              {isLoadingGuests && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#fdf6e7] px-2.5 py-1 text-xs font-semibold text-[#8c651d]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span className="hidden xl:inline">جاري التحديث...</span>
                </span>
              )}

              {storageStatus?.tablesReady ? (
                <span
                  title={
                    storageStatus.projectHost
                      ? `متصل بقاعدة بيانات Supabase (${storageStatus.projectHost})`
                      : "متصل بقاعدة بيانات Supabase"
                  }
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-emerald-200/90 bg-emerald-50/80 px-2 py-1.5 text-[11px] font-bold text-emerald-800 sm:px-2.5 sm:py-2 sm:text-xs"
                >
                  <Database className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  <span className="hidden sm:inline">Supabase متصل ✓</span>
                  <span className="sm:hidden">متصل ✓</span>
                </span>
              ) : storageStatus?.supabaseConfigured ? (
                <button
                  type="button"
                  onClick={openSupabaseDialog}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl border border-amber-300 bg-amber-50 px-2 py-1.5 text-[11px] font-bold text-amber-900 shadow-xs transition hover:border-amber-400 hover:bg-amber-100 focus-visible:ring-2 focus-visible:ring-[#b8892e] focus-visible:outline-none sm:px-2.5 sm:py-2 sm:text-xs"
                >
                  <Database className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                  <span>تفعيل Supabase</span>
                </button>
              ) : null}

              <Link
                href="/scan"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-bold text-emerald-800 shadow-xs transition hover:border-emerald-300 hover:bg-emerald-100 sm:gap-1.5 sm:px-3 sm:py-2 sm:text-xs"
              >
                <ScanLine className="h-3.5 w-3.5 shrink-0 text-emerald-700 sm:h-4 sm:w-4" />
                <span>شاشة البوابة</span>
                <ArrowUpLeft className="h-3.5 w-3.5 shrink-0" />
              </Link>
            </div>

            {/* Desktop Primary Navigation Tabs (hidden on mobile; mobile uses fixed bottom nav) */}
            <nav
              aria-label="الأقسام الرئيسية"
              className="hidden items-center gap-1 lg:order-2 lg:flex lg:w-auto"
            >
              {navItems.map((item) => {
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => navigateToTab(item.id)}
                    className={`relative flex flex-none cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 py-2 text-xs font-bold transition focus-visible:ring-2 focus-visible:ring-[#b8892e] focus-visible:outline-none xl:px-3 xl:text-[13px] ${
                      isActive
                        ? "bg-[#fdf6e7] text-[#1f1a15] after:absolute after:inset-x-2 after:bottom-0 after:border-b-[3px] after:border-[#b8892e] after:content-['']"
                        : "text-[#6b5e50] hover:bg-[#f7f1e5] hover:text-[#1f1a15]"
                    }`}
                  >
                    <span
                      className={
                        isActive ? "text-[#b8892e]" : "text-[#8e7d69]"
                      }
                    >
                      {item.icon}
                    </span>
                    <span>{item.label}</span>
                    {item.badge !== undefined && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${
                          isActive
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-[#efe7d8] text-[#5c4f41]"
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>
        </div>
      </header>

      {/* Workspace Body */}
      <main className="mx-auto max-w-7xl space-y-4 px-3 pt-4 pb-24 sm:px-6 lg:space-y-5 lg:px-8 lg:pt-5 lg:pb-8">
        {!activeEvent ? (
          <section className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-[#dcc9a7] bg-white px-6 py-16 text-center shadow-xs">
            <span className="mb-4 flex h-16 w-16 items-center justify-center rounded-3xl bg-[#fdf6e7] text-[#b8892e]">
              <Sparkles className="h-8 w-8" />
            </span>
            <h2 className="font-[family-name:var(--font-amiri)] text-2xl font-bold text-[#1f1a15]">
              أهلاً بك في دعوتي QR
            </h2>
            <p className="mt-2 max-w-md text-sm text-[#75624d]">
              ابدأ بإنشاء أول مناسبة (حفل زفاف أو حفلة خاصة) لتصميم وإصدار كروت
              QR الموثّقة لضيوفك فوراً.
            </p>
            <button
              type="button"
              onClick={handleCreateDefaultFirstEvent}
              disabled={isBootstrappingEvent}
              className="mt-6 inline-flex cursor-pointer items-center gap-2 rounded-2xl bg-[#b8892e] px-6 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#9c7222] disabled:opacity-60"
            >
              {isBootstrappingEvent ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
              <span>إنشاء أول مناسبة الآن</span>
            </button>
          </section>
        ) : (
          <>
            <EventHeaderBar
              events={events}
              activeEvent={activeEvent}
              onSelectEvent={handleSelectEvent}
              onCreateEvent={handleCreateEvent}
              onUpdateEvent={handleUpdateEvent}
              onDeleteEvent={handleDeleteEvent}
            />

            <section aria-label="مساحة العمل النشطة">
              {activeTab === "generator" && (
                <QuickGenerator
                  activeEvent={activeEvent}
                  guests={guests}
                  onDataChanged={() => refreshActiveEventData(activeEvent.id)}
                  onQuickSelectTemplate={handleQuickSelectTemplate}
                  isSwitchingTemplate={isSwitchingTemplate}
                  onOpenDesignStudio={(section) =>
                    navigateToTab("design", {
                      designSection: section ?? "templates",
                    })
                  }
                  onOpenGuestsTab={() => navigateToTab("guests")}
                  onNotify={notify}
                />
              )}

              {activeTab === "design" && (
                <DesignStudio
                  event={activeEvent}
                  sampleGuest={guests[0] ?? null}
                  onSaveDesign={handleSaveDesign}
                  isSaving={isSavingDesign}
                  initialTab={designInitialTab}
                  onBack={() => navigateToTab("generator")}
                />
              )}

              {activeTab === "guests" && (
                <GuestsManager
                  activeEvent={activeEvent}
                  guests={guests}
                  onDataChanged={() => refreshActiveEventData(activeEvent.id)}
                  onOpenGeneratorTab={() => navigateToTab("generator")}
                  onNotify={notify}
                />
              )}

              {activeTab === "scanner" && (
                <GateScanner
                  activeEvent={activeEvent}
                  onGuestCheckedIn={() =>
                    void refreshActiveEventData(activeEvent.id)
                  }
                  onBack={() => navigateToTab("generator")}
                />
              )}
            </section>
          </>
        )}
      </main>

      {/* Native <dialog> Supabase Schema Activation Guide */}
      <dialog
        ref={supabaseDialogRef}
        aria-labelledby="supabase-setup-modal-title"
        onPointerDown={(e) => {
          const dlg = supabaseDialogRef.current;
          if (!dlg) return;
          supabasePressedOutsideRef.current = isPointerOutsideDialog(e, dlg);
        }}
        onPointerUp={(e) => {
          const dlg = supabaseDialogRef.current;
          if (!dlg) return;
          if (
            supabasePressedOutsideRef.current &&
            isPointerOutsideDialog(e, dlg)
          ) {
            dlg.close();
          }
          supabasePressedOutsideRef.current = false;
        }}
        className="m-auto w-[min(94vw,680px)] max-h-[90dvh] rounded-3xl border border-[#e5d9c3] bg-[#fffdf9] p-0 text-[#1f1a15] shadow-2xl overscroll-contain open:flex open:flex-col backdrop:bg-[#1f1a15]/55 backdrop:backdrop-blur-[2px] backdrop:overflow-hidden backdrop:overscroll-contain"
      >
        <div className="flex items-center justify-between border-b border-[#efe6d6] bg-[#faf5ea] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
              <Database className="h-5 w-5" />
            </span>
            <div>
              <h1
                id="supabase-setup-modal-title"
                className="text-base font-bold text-[#1f1a15] sm:text-lg"
              >
                تفعيل قاعدة بيانات Supabase
              </h1>
              {storageStatus?.projectHost && (
                <p className="font-mono text-xs text-[#75624d]" dir="ltr">
                  {storageStatus.projectHost}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={closeSupabaseDialog}
            aria-label="إغلاق نافذة إعداد Supabase"
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl text-[#6b5e50] transition hover:bg-[#efe6d6] hover:text-[#1f1a15]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
          {/* Status explanation */}
          <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-4 text-sm leading-relaxed text-amber-950">
            <p className="font-bold">
              {storageStatus?.hintAr ||
                "الاتصال بمشروع Supabase جاهز، ويتبقى إنشاء الجداول لمرة واحدة فقط."}
            </p>
            <p className="mt-1.5 text-xs text-amber-900/90">
              يعمل النظام حالياً بشكل طبيعي عبر التخزين المحلي الاحتياطي، وسيتحوّل
              تلقائياً إلى Supabase فور تنفيذ كود الـ SQL أدناه دون الحاجة لإعادة
              تشغيل الخادم.
            </p>
          </div>

          {/* Quick Actions: Open SQL Editor + Copy SQL */}
          <div className="flex flex-wrap items-center gap-2.5">
            <a
              href={supabaseSqlEditorUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-xl bg-[#1f1a15] px-4 py-2.5 text-xs font-bold text-[#fdf8ee] shadow-xs transition hover:bg-[#352c24] sm:text-sm"
            >
              <ExternalLink className="h-4 w-4 text-[#e2bc69]" />
              <span>فتح Supabase SQL Editor</span>
            </a>

            <button
              type="button"
              onClick={() => void handleCopyMigrationSql()}
              disabled={!storageStatus?.migrationSql}
              className={`inline-flex cursor-pointer items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm ${
                sqlCopied
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                  : "border-[#dfd2bc] bg-white text-[#1f1a15] hover:border-[#b8892e] hover:bg-[#fdf8ee]"
              }`}
            >
              {sqlCopied ? (
                <>
                  <Check className="h-4 w-4 text-emerald-600" />
                  <span>تم نسخ كود SQL ✓</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4 text-[#b8892e]" />
                  <span>نسخ كود SQL بالكامل</span>
                </>
              )}
            </button>
          </div>

          {/* Read-only scrollable SQL preview */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#6b5e50]">
              <span className="font-bold text-[#3c3126]">
                معاينة ملف الترحيل (SQL)
              </span>
              {storageStatus?.migrationPath && (
                <code
                  dir="ltr"
                  className="rounded-md bg-[#f5efe4] px-2 py-0.5 font-mono text-[11px] text-[#5c4f41]"
                >
                  {storageStatus.migrationPath}
                </code>
              )}
            </div>
            <pre
              dir="ltr"
              tabIndex={0}
              aria-label="كود SQL لإنشاء جداول Supabase"
              className="max-h-60 overflow-auto rounded-2xl border border-[#2f2821] bg-[#1c1814] p-4 text-left font-mono text-xs leading-relaxed text-[#f3eadc]"
            >
              <code>
                {storageStatus?.migrationSql ||
                  "-- لم يتم العثور على نص ملف SQL"}
              </code>
            </pre>
          </div>

          {storageCheckMessage && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-950"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <span>{storageCheckMessage}</span>
            </div>
          )}

          {/* Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#efe6d6] pt-4">
            <button
              type="button"
              onClick={() => void handleRecheckStorageStatus()}
              disabled={isCheckingStorage}
              className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[#b8892e] px-5 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-[#9c7222] disabled:cursor-not-allowed disabled:opacity-65"
            >
              {isCheckingStorage ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>جاري فحص الاتصال...</span>
                </>
              ) : (
                <>
                  <RefreshCw className="h-4 w-4" />
                  <span>إعادة فحص الاتصال الآن</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={closeSupabaseDialog}
              className="cursor-pointer rounded-xl border border-[#dfd2bc] bg-white px-4 py-2.5 text-sm font-semibold text-[#5c4f41] transition hover:bg-[#f6efe2]"
            >
              إغلاق
            </button>
          </div>
        </div>
      </dialog>

      {/* Fixed Thumb-Friendly Mobile Bottom Navigation Bar */}
      <nav
        aria-label="التنقل السفلي السريع"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-[#e5d9c3] bg-[#fffdf9]/95 shadow-[0_-6px_24px_rgba(31,26,21,0.07)] backdrop-blur-md lg:hidden"
      >
        <div className="mx-auto grid max-w-lg grid-cols-4 gap-1 px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={`mobile-${item.id}`}
                type="button"
                aria-current={isActive ? "page" : undefined}
                onClick={() => navigateToTab(item.id)}
                className={`relative flex cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-[11px] font-bold transition focus-visible:ring-2 focus-visible:ring-[#b8892e] focus-visible:outline-none ${
                  isActive
                    ? "bg-[#fdf6e7] text-[#1f1a15] before:absolute before:inset-x-3 before:top-0 before:border-t-[3px] before:border-[#b8892e] before:content-['']"
                    : "text-[#6b5e50] hover:bg-[#f7f1e5] hover:text-[#1f1a15]"
                }`}
              >
                <span className="relative flex items-center justify-center">
                  <span
                    className={
                      isActive ? "text-[#b8892e]" : "text-[#8e7d69]"
                    }
                  >
                    {item.icon}
                  </span>
                  {item.badge !== undefined && (
                    <span
                      className={`absolute -top-1.5 -left-4 rounded-full px-1.5 py-0.25 text-[9px] font-extrabold leading-tight ${
                        isActive
                          ? "bg-emerald-600 text-white"
                          : "bg-[#efe7d8] text-[#5c4f41]"
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </span>
                <span className="truncate">{item.mobileLabel}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Accessible Live Region + Persistent Toast Notification Stack */}
      <p className="sr-only">إشعارات النظام</p>
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      <div
        role="region"
        aria-label="الإشعارات"
        className="pointer-events-none fixed bottom-20 start-4 z-50 flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2 lg:bottom-5"
      >
        {toasts.map((toast) => (
          <ToastCard key={toast.id} toast={toast} onDismiss={dismissToast} />
        ))}
      </div>
    </div>
  );
}
