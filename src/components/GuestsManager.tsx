"use client";

import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Loader2,
  Pencil,
  Printer,
  QrCode,
  RotateCcw,
  Search,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { QrCardPreview } from "@/components/QrCardPreview";
import {
  apiCheckIn,
  apiDeleteGuest,
  apiUndoCheckIn,
  apiUpdateGuest,
} from "@/lib/api-client";
import {
  buildCompactQrPayload,
  buildGuestPassUrl,
  formatSeatDisplay,
} from "@/lib/qr-payload";
import { downloadBatchZip, printInvitations } from "@/lib/qr-renderer";
import type { EventWithStats, GuestRecord } from "@/lib/types";

export interface GuestsManagerProps {
  activeEvent: EventWithStats;
  guests: GuestRecord[];
  onDataChanged: () => Promise<void>;
  onOpenGeneratorTab: () => void;
  onNotify: (
    type: "success" | "warning" | "error" | "info",
    message: string,
  ) => void;
}

const STANDARD_CATEGORIES = [
  "ضيف",
  "VIP",
  "عائلة العريس",
  "عائلة العروسة",
  "أصدقاء",
  "عام",
];

const emptySubscribe = () => () => {};

function useWindowOrigin(): string {
  return useSyncExternalStore(
    emptySubscribe,
    () => window.location.origin,
    () => "",
  );
}

function formatArabicCheckInTime(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("ar-EG", {
      hour: "numeric",
      minute: "2-digit",
    }).format(date);
  } catch {
    return date.toLocaleTimeString();
  }
}

function escapeCsvCell(value: string): string {
  const safe = value.replace(/\r?\n/g, " ");
  if (/[",]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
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

export function GuestsManager({
  activeEvent,
  guests,
  onDataChanged,
  onOpenGeneratorTab,
  onNotify,
}: GuestsManagerProps) {
  const origin = useWindowOrigin();

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "checked_in" | "pending"
  >("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");

  // Batch action state
  const [zipProgress, setZipProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [isPrintingAll, setIsPrintingAll] = useState(false);

  // Per-row action state
  const [busyGuestId, setBusyGuestId] = useState<string | null>(null);

  // Modals
  const previewDialogRef = useRef<HTMLDialogElement>(null);
  const previewPressedOutsideRef = useRef(false);
  const [previewGuestId, setPreviewGuestId] = useState<string | null>(null);

  const editDialogRef = useRef<HTMLDialogElement>(null);
  const [editingGuest, setEditingGuest] = useState<GuestRecord | null>(null);
  const [editName, setEditName] = useState("");
  const [editTable, setEditTable] = useState("");
  const [editSeat, setEditSeat] = useState("");
  const [editSeatLocation, setEditSeatLocation] = useState("");
  const [editCategory, setEditCategory] = useState("ضيف");
  const [editPhone, setEditPhone] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editTouchedName, setEditTouchedName] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  const deleteDialogRef = useRef<HTMLDialogElement>(null);
  const [deletingGuest, setDeletingGuest] = useState<GuestRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Reset dialog returnValues on close & set progressive closedby="any" on preview modal
  useEffect(() => {
    const previewDlg = previewDialogRef.current;
    if (previewDlg) {
      previewDlg.setAttribute("closedby", "any");
    }
    const dialogs = [
      previewDlg,
      editDialogRef.current,
      deleteDialogRef.current,
    ];
    const handlers = dialogs.map((dlg) => {
      if (!dlg) return null;
      const onClose = () => {
        dlg.returnValue = "";
      };
      dlg.addEventListener("close", onClose);
      return { dlg, onClose };
    });
    return () => {
      for (const item of handlers) {
        if (item) {
          item.dlg.removeEventListener("close", item.onClose);
        }
      }
    };
  }, []);

  // Stats computed directly from live event guests
  const stats = useMemo(() => {
    const total = guests.length;
    let checkedIn = 0;
    for (const g of guests) {
      if (g.checkedIn) checkedIn += 1;
    }
    const pending = total - checkedIn;
    const rate = total === 0 ? 0 : Math.round((checkedIn / total) * 100);
    return { total, checkedIn, pending, rate };
  }, [guests]);

  const availableCategories = useMemo(() => {
    const set = new Set<string>();
    for (const g of guests) {
      if (g.category.trim()) set.add(g.category.trim());
    }
    return Array.from(set);
  }, [guests]);

  const filteredGuests = useMemo(() => {
    const q = search.trim().toLowerCase();
    return guests.filter((g) => {
      if (statusFilter === "checked_in" && !g.checkedIn) return false;
      if (statusFilter === "pending" && g.checkedIn) return false;
      if (categoryFilter !== "all" && g.category.trim() !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        g.guestName,
        g.code,
        g.seatLocation,
        g.tableNumber,
        g.seatNumber,
        formatSeatDisplay(g.tableNumber, g.seatNumber, g.seatLocation),
        g.category,
        g.phone,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [guests, search, statusFilter, categoryFilter]);

  const previewGuest = useMemo(
    () =>
      previewGuestId ? guests.find((g) => g.id === previewGuestId) ?? null : null,
    [previewGuestId, guests],
  );

  const openPreviewModal = (guest: GuestRecord) => {
    setPreviewGuestId(guest.id);
    previewDialogRef.current?.showModal();
  };

  const closePreviewModal = () => {
    previewDialogRef.current?.close();
  };

  const openEditModal = (guest: GuestRecord) => {
    setEditingGuest(guest);
    setEditName(guest.guestName);
    setEditTable(guest.tableNumber);
    setEditSeat(guest.seatNumber);
    setEditSeatLocation(guest.seatLocation);
    setEditCategory(guest.category || "ضيف");
    setEditPhone(guest.phone);
    setEditNotes(guest.notes);
    setEditTouchedName(false);
    setEditError(null);
    editDialogRef.current?.showModal();
  };

  const closeEditModal = () => {
    editDialogRef.current?.close();
  };

  const openDeleteModal = (guest: GuestRecord) => {
    setDeletingGuest(guest);
    deleteDialogRef.current?.showModal();
  };

  const closeDeleteModal = () => {
    deleteDialogRef.current?.close();
  };

  const handleManualCheckIn = async (guest: GuestRecord) => {
    setBusyGuestId(guest.id);
    try {
      const payload = buildCompactQrPayload(guest.code, guest.signature);
      const res = await apiCheckIn({
        payload,
        mode: "checkin",
        eventId: activeEvent.id,
      });
      if (res.status === "SUCCESS_CHECKED_IN") {
        onNotify(
          "success",
          `✓ تم التحقق وتسجيل دخول «${guest.guestName}» بنجاح`,
        );
      } else if (res.status === "ALREADY_CHECKED_IN") {
        onNotify("warning", res.message);
      } else {
        onNotify("error", res.message);
      }
      await onDataChanged();
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "تعذر تسجيل دخول الضيف",
      );
    } finally {
      setBusyGuestId(null);
    }
  };

  const handleUndoCheckIn = async (guest: GuestRecord) => {
    setBusyGuestId(guest.id);
    try {
      await apiUndoCheckIn(guest.id);
      onNotify("info", `تم إلغاء تسجيل دخول «${guest.guestName}»`);
      await onDataChanged();
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "تعذر إلغاء تسجيل الدخول",
      );
    } finally {
      setBusyGuestId(null);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!editingGuest) return;
    setEditTouchedName(true);
    setEditError(null);

    if (!editName.trim()) {
      setEditError("اسم الضيف مطلوب");
      return;
    }

    setIsSavingEdit(true);
    try {
      const result = await apiUpdateGuest(editingGuest.id, {
        guestName: editName.trim(),
        tableNumber: editTable.trim(),
        seatNumber: editSeat.trim(),
        seatLocation: editSeatLocation.trim(),
        category: editCategory.trim() || "ضيف",
        phone: editPhone.trim(),
        notes: editNotes.trim(),
      });
      closeEditModal();
      if (result.seatWarning) {
        onNotify("warning", result.seatWarning);
      } else {
        onNotify("success", `تم تحديث بيانات «${result.guest.guestName}»`);
      }
      await onDataChanged();
    } catch (err) {
      setEditError(
        err instanceof Error ? err.message : "تعذر تحديث بيانات الضيف",
      );
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingGuest) return;
    setIsDeleting(true);
    try {
      await apiDeleteGuest(deletingGuest.id);
      const removedName = deletingGuest.guestName;
      closeDeleteModal();
      setDeletingGuest(null);
      onNotify("success", `تم حذف دعوة «${removedName}»`);
      await onDataChanged();
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "تعذر حذف الضيف",
      );
    } finally {
      setIsDeleting(false);
    }
  };

  const batchTargets = filteredGuests.length > 0 ? filteredGuests : guests;
  const isFiltered =
    search.trim().length > 0 ||
    statusFilter !== "all" ||
    categoryFilter !== "all";

  const handleDownloadAllZip = async () => {
    if (batchTargets.length === 0 || zipProgress) return;
    setZipProgress({ done: 0, total: batchTargets.length });
    try {
      const effectiveOrigin =
        origin || (typeof window !== "undefined" ? window.location.origin : "");
      await downloadBatchZip(
        activeEvent,
        batchTargets,
        effectiveOrigin,
        (done, total) => setZipProgress({ done, total }),
      );
      onNotify("success", `تم تحميل ${batchTargets.length} كارت QR في ملف ZIP`);
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "تعذر تحميل ملف ZIP",
      );
    } finally {
      setZipProgress(null);
    }
  };

  const handlePrintAll = async () => {
    if (batchTargets.length === 0 || isPrintingAll) return;
    setIsPrintingAll(true);
    try {
      const effectiveOrigin =
        origin || (typeof window !== "undefined" ? window.location.origin : "");
      await printInvitations(activeEvent, batchTargets, effectiveOrigin);
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "تعذر فتح نافذة الطباعة",
      );
    } finally {
      setIsPrintingAll(false);
    }
  };

  const handleExportCsv = () => {
    if (batchTargets.length === 0) {
      onNotify("warning", "لا يوجد ضيوف لتصديرهم حالياً");
      return;
    }

    const headers = [
      "اسم الضيف",
      "مكان الكرسي",
      "الفئة",
      "كود QR",
      "حالة الدخول",
      "وقت الدخول",
    ];

    const lines = [headers.map(escapeCsvCell).join(",")];
    for (const g of batchTargets) {
      const seatText = formatSeatDisplay(
        g.tableNumber,
        g.seatNumber,
        g.seatLocation,
      );
      const statusText = g.checkedIn ? "دخل القاعة ✓" : "في الانتظار";
      const timeText = g.checkedInAt ? formatArabicCheckInTime(g.checkedInAt) : "";
      lines.push(
        [g.guestName, seatText, g.category, g.code, statusText, timeText]
          .map(escapeCsvCell)
          .join(","),
      );
    }

    const csvContent = `\uFEFF${lines.join("\r\n")}`;
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const safeTitle = (activeEvent.eventTitle || "dawati-guests")
      .replace(/[^\u0600-\u06FFa-zA-Z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    link.href = url;
    link.download = `${safeTitle || "dawati"}-guests.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    onNotify("success", `تم تصدير ${batchTargets.length} سجل إلى ملف Excel (CSV)`);
  };

  const editNameInvalid = editTouchedName && editName.trim().length === 0;

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Section Header with Prominent Quick Add CTA */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold text-[#1f1a15] sm:text-xl">
            الضيوف ومتابعة الحضور
          </h2>
          <p className="text-xs text-[#75624d] sm:text-sm">
            إدارة كروت QR، تسجيل الدخول اليدوي، وتحميل أو طباعة الدعوات دفعة
            واحدة
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenGeneratorTab}
          className="inline-flex cursor-pointer items-center gap-2 rounded-2xl bg-gradient-to-l from-[#b8892e] to-[#a17522] px-4 py-2.5 text-sm font-extrabold text-white shadow-[0_6px_16px_rgba(184,137,46,0.24)] transition hover:from-[#a87b26] hover:to-[#8f661c] focus-visible:ring-2 focus-visible:ring-[#b8892e] focus-visible:outline-none"
        >
          <UserPlus className="h-4 w-4" />
          <span>+ إضافة ضيف جديد</span>
        </button>
      </div>

      {/* Top 4 Stat Cards */}
      <section
        aria-label="إحصائيات الحضور"
        className="grid grid-cols-2 gap-3.5 lg:grid-cols-4"
      >
        <div className="rounded-2xl border border-[#e5d9c3] bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#75624d]">
              إجمالي الضيوف
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#faf3e4] text-[#9c7120]">
              <Users className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-extrabold text-[#1f1a15] sm:text-3xl">
            {stats.total}
          </p>
        </div>

        <div className="rounded-2xl border border-emerald-200 bg-gradient-to-b from-emerald-50/70 to-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-emerald-800">
              تم الدخول ✓
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
              <CheckCircle2 className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-extrabold text-emerald-700 sm:text-3xl">
            {stats.checkedIn}
          </p>
        </div>

        <div className="rounded-2xl border border-[#e5d9c3] bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#75624d]">
              لم يحضر بعد
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#f5efe4] text-[#6b5e50]">
              <Clock className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-extrabold text-[#3c3126] sm:text-3xl">
            {stats.pending}
          </p>
        </div>

        <div className="rounded-2xl border border-[#e5d9c3] bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#75624d]">
              نسبة الحضور
            </span>
            <span className="text-xs font-extrabold text-emerald-700">
              {stats.rate}%
            </span>
          </div>
          <p className="mt-2 text-2xl font-extrabold text-[#1f1a15] sm:text-3xl">
            {stats.rate}%
          </p>
          <div
            className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#efe7d8]"
            role="progressbar"
            aria-valuenow={stats.rate}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="نسبة حضور الضيوف"
          >
            <div
              className="h-full rounded-full bg-emerald-600 transition-all duration-300"
              style={{ width: `${stats.rate}%` }}
            />
          </div>
        </div>
      </section>

      {/* Filter & Batch Action Bar */}
      <div className="space-y-3 rounded-3xl border border-[#e5d9c3] bg-white p-4 shadow-xs sm:p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          {/* Search + Status + Category */}
          <div className="flex flex-1 flex-wrap items-center gap-2.5">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-[#9c8c7a]" />
              <label htmlFor="guest-search" className="sr-only">
                بحث في قائمة الضيوف
              </label>
              <input
                id="guest-search"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="ابحث بالاسم، مكان الكرسي، أو كود QR..."
                className="w-full rounded-xl border border-[#dfd2bc] bg-[#fffefb] py-2.5 pr-10 pl-8 text-sm text-[#1f1a15] placeholder:text-[#a89986] focus:border-[#b8892e] focus:ring-2 focus:ring-[#b8892e]/20 focus:outline-none"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label="مسح البحث"
                  className="absolute top-1/2 left-2.5 -translate-y-1/2 cursor-pointer rounded-md p-1 text-[#8a7a68] hover:bg-[#f2ebdf]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {/* Status Pills */}
            <div
              role="group"
              aria-label="تصفية حسب حالة الدخول"
              className="inline-flex rounded-xl border border-[#e5d9c3] bg-[#faf7f2] p-1"
            >
              <button
                type="button"
                aria-pressed={statusFilter === "all"}
                onClick={() => setStatusFilter("all")}
                className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                  statusFilter === "all"
                    ? "bg-white text-[#1f1a15] shadow-xs"
                    : "text-[#6b5e50] hover:text-[#1f1a15]"
                }`}
              >
                الكل ({stats.total})
              </button>
              <button
                type="button"
                aria-pressed={statusFilter === "checked_in"}
                onClick={() => setStatusFilter("checked_in")}
                className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                  statusFilter === "checked_in"
                    ? "bg-emerald-600 text-white shadow-xs"
                    : "text-emerald-800 hover:bg-emerald-50"
                }`}
              >
                تم الدخول ✓ ({stats.checkedIn})
              </button>
              <button
                type="button"
                aria-pressed={statusFilter === "pending"}
                onClick={() => setStatusFilter("pending")}
                className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                  statusFilter === "pending"
                    ? "bg-white text-[#1f1a15] shadow-xs"
                    : "text-[#6b5e50] hover:text-[#1f1a15]"
                }`}
              >
                لم يحضر بعد ({stats.pending})
              </button>
            </div>

            {/* Category Dropdown */}
            <div>
              <label htmlFor="guest-category-filter" className="sr-only">
                تصفية حسب الفئة
              </label>
              <select
                id="guest-category-filter"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                aria-label="تصفية حسب الفئة"
                className="cursor-pointer rounded-xl border border-[#dfd2bc] bg-white px-3 py-2.5 text-xs font-bold text-[#3c3126] focus:border-[#b8892e] focus:ring-2 focus:ring-[#b8892e]/20 focus:outline-none"
              >
                <option value="all">جميع الفئات</option>
                {availableCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Batch Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadAllZip}
              disabled={batchTargets.length === 0 || Boolean(zipProgress)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#1f1a15] px-3.5 py-2.5 text-xs font-bold text-[#fdf8ee] shadow-xs transition hover:bg-[#352c24] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {zipProgress ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin text-[#e2bc69]" />
                  <span>
                    جاري التجهيز {zipProgress.done} / {zipProgress.total}...
                  </span>
                </>
              ) : (
                <>
                  <Download className="h-4 w-4 text-[#e2bc69]" />
                  <span>
                    {isFiltered
                      ? `تحميل المحدد (${batchTargets.length}) ZIP`
                      : "تحميل كل الكروت (ZIP)"}
                  </span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handlePrintAll}
              disabled={batchTargets.length === 0 || isPrintingAll}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#dfd2bc] bg-white px-3.5 py-2.5 text-xs font-bold text-[#3c3126] transition hover:border-[#b8892e] hover:bg-[#fdf8ee] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isPrintingAll ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#b8892e]" />
              ) : (
                <Printer className="h-4 w-4 text-[#b8892e]" />
              )}
              <span>طباعة الكل</span>
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={batchTargets.length === 0}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#dfd2bc] bg-white px-3.5 py-2.5 text-xs font-bold text-[#3c3126] transition hover:border-emerald-600 hover:bg-emerald-50/50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <FileSpreadsheet className="h-4 w-4 text-emerald-700" />
              <span>تصدير Excel (CSV)</span>
            </button>
          </div>
        </div>
      </div>

      {/* Empty States or Guest List */}
      {guests.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-[#dcc9a7] bg-white px-6 py-14 text-center">
          <span className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#fdf6e7] text-[#b8892e]">
            <Users className="h-7 w-7" />
          </span>
          <h3 className="text-lg font-bold text-[#1f1a15]">
            لم تتم إضافة ضيوف لهذه المناسبة بعد
          </h3>
          <p className="mt-1 max-w-md text-sm text-[#75624d]">
            ابدأ بإضافة ضيوفك بسهولة من شاشة الإنشاء السريع لتوليد كروت QR
            الخاصة بهم فوراً.
          </p>
          <button
            type="button"
            onClick={onOpenGeneratorTab}
            className="mt-5 inline-flex cursor-pointer items-center gap-2 rounded-2xl bg-[#b8892e] px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#9c7222]"
          >
            <UserPlus className="h-4 w-4" />
            <span>إضافة أول ضيف الآن</span>
          </button>
        </div>
      ) : filteredGuests.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-3xl border border-[#e5d9c3] bg-white px-6 py-12 text-center">
          <Search className="mb-2 h-8 w-8 text-[#c3ae8a]" />
          <p className="text-base font-bold text-[#1f1a15]">
            لا يوجد ضيوف مطابقون لخيارات البحث الحالية
          </p>
          <button
            type="button"
            onClick={() => {
              setSearch("");
              setStatusFilter("all");
              setCategoryFilter("all");
            }}
            className="mt-3 cursor-pointer rounded-xl border border-[#dfd2bc] bg-[#faf7f2] px-4 py-2 text-xs font-bold text-[#3c3126] hover:border-[#b8892e]"
          >
            إعادة ضبط الفلاتر
          </button>
        </div>
      ) : (
        <>
          {/* Desktop Accessible Responsive Table per modern-web-guidance `responsive-table` */}
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="guests-table-caption"
            className="hidden max-h-[68vh] overflow-auto rounded-3xl border border-[#e5d9c3] bg-white shadow-xs md:block"
          >
            <table className="w-full border-separate border-spacing-0 text-right">
              <caption id="guests-table-caption" className="sr-only">
                قائمة ضيوف {activeEvent.eventTitle} وحالة تسجيل الدخول
              </caption>
              <thead className="sticky top-0 z-20 bg-[#faf5ea] text-xs font-bold text-[#5c4f41]">
                <tr>
                  <th
                    scope="col"
                    className="sticky start-0 z-30 border-b border-[#e8dcc7] bg-[#faf5ea] px-5 py-3.5"
                  >
                    الضيف والفئة
                  </th>
                  <th
                    scope="col"
                    className="border-b border-[#e8dcc7] px-4 py-3.5"
                  >
                    مكان الكرسي
                  </th>
                  <th
                    scope="col"
                    className="border-b border-[#e8dcc7] px-4 py-3.5"
                  >
                    كود الدعوة
                  </th>
                  <th
                    scope="col"
                    className="border-b border-[#e8dcc7] px-4 py-3.5"
                  >
                    حالة الدخول والتحقق
                  </th>
                  <th
                    scope="col"
                    className="border-b border-[#e8dcc7] px-5 py-3.5 text-left"
                  >
                    الإجراءات
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f2ebdf] text-sm">
                {filteredGuests.map((guest) => {
                  const seatText = formatSeatDisplay(
                    guest.tableNumber,
                    guest.seatNumber,
                    guest.seatLocation,
                  );
                  const isBusy = busyGuestId === guest.id;
                  return (
                    <tr
                      key={guest.id}
                      className="group transition hover:bg-[#fcfaf5]"
                    >
                      <th
                        scope="row"
                        className="sticky start-0 z-10 border-b border-[#f2ebdf] bg-white px-5 py-3.5 text-right font-normal group-hover:bg-[#fcfaf5]"
                      >
                        <div className="flex flex-col gap-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-[#1f1a15]">
                              {guest.guestName}
                            </span>
                            <span className="rounded-full border border-[#eadcc2] bg-[#fdf8ee] px-2 py-0.5 text-[11px] font-bold text-[#8c651d]">
                              {guest.category || "عام"}
                            </span>
                          </div>
                          {(guest.phone || guest.notes) && (
                            <span className="text-xs text-[#8a7a68]">
                              {[guest.phone, guest.notes]
                                .filter(Boolean)
                                .join(" • ")}
                            </span>
                          )}
                        </div>
                      </th>

                      <td className="border-b border-[#f2ebdf] px-4 py-3.5 font-medium text-[#3c3126]">
                        {seatText}
                      </td>

                      <td className="border-b border-[#f2ebdf] px-4 py-3.5">
                        <span
                          dir="ltr"
                          className="inline-block rounded-lg border border-[#ebe2d2] bg-[#faf7f2] px-2.5 py-1 font-mono text-xs font-bold text-[#5c4f41]"
                        >
                          {guest.code}
                        </span>
                      </td>

                      <td className="border-b border-[#f2ebdf] px-4 py-3.5">
                        {guest.checkedIn ? (
                          <div
                            className="inline-flex flex-col gap-1"
                            title="تم التحقق — صاحب الـ QR"
                          >
                            <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-extrabold text-emerald-700">
                              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-emerald-600 text-white">
                                <Check className="h-3 w-3 stroke-[3]" />
                              </span>
                              <span>✓ دخل القاعة</span>
                            </span>
                            <span className="text-[11px] font-medium text-emerald-800/85">
                              تم التحقق — صاحب الـ QR
                              {guest.checkedInAt && (
                                <>
                                  {" • "}
                                  <time
                                    dateTime={guest.checkedInAt}
                                    suppressHydrationWarning
                                  >
                                    {formatArabicCheckInTime(guest.checkedInAt)}
                                  </time>
                                </>
                              )}
                            </span>
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#e5ddd0] bg-[#f7f4ee] px-3 py-1 text-xs font-semibold text-[#6b5e50]">
                            <Clock className="h-3.5 w-3.5 text-[#9c8c7a]" />
                            <span>في الانتظار</span>
                          </span>
                        )}
                      </td>

                      <td className="border-b border-[#f2ebdf] px-5 py-3.5">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openPreviewModal(guest)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[#e2cfa7] bg-[#fdf8ee] px-2.5 py-1.5 text-xs font-bold text-[#8c651d] transition hover:bg-[#f6e8c8]"
                          >
                            <QrCode className="h-3.5 w-3.5" />
                            <span>عرض QR</span>
                          </button>

                          {guest.checkedIn ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleUndoCheckIn(guest)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[#dfd2bc] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#5c4f41] transition hover:border-amber-400 hover:bg-amber-50 hover:text-amber-900 disabled:opacity-50"
                            >
                              {isBusy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <RotateCcw className="h-3.5 w-3.5" />
                              )}
                              <span>إلغاء الدخول</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleManualCheckIn(guest)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-xl bg-emerald-600 px-2.5 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-50"
                            >
                              {isBusy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <UserCheck className="h-3.5 w-3.5" />
                              )}
                              <span>تسجيل دخول ✓</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => openEditModal(guest)}
                            aria-label={`تعديل بيانات ${guest.guestName}`}
                            title="تعديل"
                            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-[#e5d9c3] bg-white text-[#5c4f41] transition hover:border-[#b8892e] hover:text-[#1f1a15]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => openDeleteModal(guest)}
                            aria-label={`حذف ${guest.guestName}`}
                            title="حذف"
                            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-red-200 bg-white text-red-600 transition hover:bg-red-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Card View */}
          <div className="space-y-3 md:hidden">
            {filteredGuests.map((guest) => {
              const seatText = formatSeatDisplay(
                guest.tableNumber,
                guest.seatNumber,
                guest.seatLocation,
              );
              const isBusy = busyGuestId === guest.id;
              return (
                <article
                  key={guest.id}
                  className="space-y-3 rounded-2xl border border-[#e5d9c3] bg-white p-4 shadow-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="truncate text-base font-bold text-[#1f1a15]">
                        {guest.guestName}
                      </h3>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full border border-[#eadcc2] bg-[#fdf8ee] px-2 py-0.5 text-[11px] font-bold text-[#8c651d]">
                          {guest.category || "عام"}
                        </span>
                        <span
                          dir="ltr"
                          className="rounded-md bg-[#faf7f2] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#6b5e50]"
                        >
                          {guest.code}
                        </span>
                      </div>
                    </div>

                    {guest.checkedIn ? (
                      <div className="shrink-0 text-left" title="تم التحقق — صاحب الـ QR">
                        <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-extrabold text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                          <span>✓ دخل القاعة</span>
                        </span>
                        {guest.checkedInAt && (
                          <p className="mt-0.5 text-[11px] text-emerald-800">
                            <time
                              dateTime={guest.checkedInAt}
                              suppressHydrationWarning
                            >
                              {formatArabicCheckInTime(guest.checkedInAt)}
                            </time>
                          </p>
                        )}
                      </div>
                    ) : (
                      <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-[#e5ddd0] bg-[#f7f4ee] px-2.5 py-1 text-xs font-semibold text-[#6b5e50]">
                        <Clock className="h-3 w-3 shrink-0" />
                        <span>في الانتظار</span>
                      </span>
                    )}
                  </div>

                  <p className="rounded-xl bg-[#faf7f2] px-3 py-2 text-xs font-semibold text-[#3c3126]">
                    مكان الكرسي: <span className="font-bold">{seatText}</span>
                  </p>

                  {guest.checkedIn && (
                    <p className="text-[11px] font-medium text-emerald-700">
                      ✓ تم التحقق — صاحب الـ QR
                    </p>
                  )}

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => openPreviewModal(guest)}
                      className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#e2cfa7] bg-[#fdf8ee] px-3 py-2 text-xs font-bold text-[#8c651d] transition hover:bg-[#f6e8c8]"
                    >
                      <QrCode className="h-3.5 w-3.5 shrink-0" />
                      <span>عرض الكارت / QR</span>
                    </button>

                    {guest.checkedIn ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleUndoCheckIn(guest)}
                        className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#dfd2bc] bg-white px-3 py-2 text-xs font-semibold text-[#5c4f41] transition hover:bg-amber-50 disabled:opacity-50"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span>إلغاء الدخول</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleManualCheckIn(guest)}
                        className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <UserCheck className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span>تسجيل دخول ✓</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => openEditModal(guest)}
                      className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#e5d9c3] bg-white px-3 py-2 text-xs font-semibold text-[#3c3126] transition hover:border-[#b8892e]"
                    >
                      <Pencil className="h-3.5 w-3.5 shrink-0" />
                      <span>تعديل</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openDeleteModal(guest)}
                      className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50/60 px-3 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-100"
                    >
                      <Trash2 className="h-3.5 w-3.5 shrink-0" />
                      <span>حذف</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      {/* MODAL 1: Native <dialog> Full QR Card Preview (light dismiss enabled) */}
      <dialog
        ref={previewDialogRef}
        aria-labelledby="qr-preview-modal-title"
        onPointerDown={(e) => {
          const dlg = previewDialogRef.current;
          if (!dlg) return;
          previewPressedOutsideRef.current = isPointerOutsideDialog(e, dlg);
        }}
        onPointerUp={(e) => {
          const dlg = previewDialogRef.current;
          if (!dlg) return;
          if (
            previewPressedOutsideRef.current &&
            isPointerOutsideDialog(e, dlg)
          ) {
            dlg.close();
          }
          previewPressedOutsideRef.current = false;
        }}
        className="m-auto w-[min(94vw,480px)] max-h-[92dvh] rounded-3xl border border-[#e5d9c3] bg-[#fffdf9] p-0 text-[#1f1a15] shadow-2xl overscroll-contain open:flex open:flex-col backdrop:bg-[#1f1a15]/60 backdrop:backdrop-blur-[2px] backdrop:overflow-hidden backdrop:overscroll-contain"
      >
        <div className="flex items-center justify-between border-b border-[#efe6d6] bg-[#faf5ea] px-5 py-3.5">
          <div>
            <h1
              id="qr-preview-modal-title"
              className="text-base font-bold text-[#1f1a15]"
            >
              {previewGuest ? `بطاقة دعوة: ${previewGuest.guestName}` : "بطاقة الدعوة"}
            </h1>
            {previewGuest && (
              <p className="font-mono text-xs text-[#75624d]" dir="ltr">
                {previewGuest.code}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={closePreviewModal}
            aria-label="إغلاق المعاينة"
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl text-[#6b5e50] transition hover:bg-[#efe6d6] hover:text-[#1f1a15]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {previewGuest && (
            <>
              <QrCardPreview
                event={activeEvent}
                guest={{
                  guestName: previewGuest.guestName,
                  seatLocation: formatSeatDisplay(
                    previewGuest.tableNumber,
                    previewGuest.seatNumber,
                    previewGuest.seatLocation,
                  ),
                  code: previewGuest.code,
                  signature: previewGuest.signature,
                  checkedIn: previewGuest.checkedIn,
                  checkedInAt: previewGuest.checkedInAt,
                  category: previewGuest.category,
                }}
                design={activeEvent.design}
                origin={origin}
                isPreviewDraft={false}
                showCheckedInStamp={true}
                showActions={true}
                onCopySuccess={(msg) => onNotify("success", msg)}
              />

              <div className="flex items-center justify-between gap-2 border-t border-[#efe6d6] pt-3">
                <a
                  href={buildGuestPassUrl(
                    "",
                    previewGuest.code,
                    previewGuest.signature,
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#e2cfa7] bg-[#fdf8ee] px-3.5 py-2 text-xs font-bold text-[#8c651d] transition hover:bg-[#f7ebd1]"
                >
                  <span>فتح صفحة بطاقة الضيف</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>

                <button
                  type="button"
                  onClick={closePreviewModal}
                  className="cursor-pointer rounded-xl border border-[#dfd2bc] bg-white px-4 py-2 text-xs font-bold text-[#5c4f41] hover:bg-[#f6efe2]"
                >
                  إغلاق
                </button>
              </div>
            </>
          )}
        </div>
      </dialog>

      {/* MODAL 2: Native <dialog> Edit Guest Modal */}
      <dialog
        ref={editDialogRef}
        aria-labelledby="edit-guest-modal-title"
        className="m-auto w-[min(94vw,540px)] max-h-[90dvh] rounded-3xl border border-[#e5d9c3] bg-[#fffdf9] p-0 text-[#1f1a15] shadow-2xl overscroll-contain open:flex open:flex-col backdrop:bg-[#1f1a15]/55 backdrop:backdrop-blur-[2px] backdrop:overflow-hidden backdrop:overscroll-contain"
      >
        <div className="flex items-center justify-between border-b border-[#efe6d6] bg-[#faf5ea] px-5 py-4">
          <h1
            id="edit-guest-modal-title"
            className="text-base font-bold text-[#1f1a15]"
          >
            تعديل بيانات الضيف
          </h1>
          <button
            type="button"
            onClick={closeEditModal}
            aria-label="إغلاق نافذة التعديل"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl text-[#6b5e50] hover:bg-[#efe6d6]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form
          onSubmit={handleSaveEdit}
          noValidate
          className="flex-1 overflow-y-auto p-5 space-y-4"
        >
          <div className="space-y-1.5">
            <label
              htmlFor="edit-guest-name"
              className="block text-sm font-bold text-[#3c3126]"
            >
              اسم الضيف <span className="text-red-600">*</span>
            </label>
            <input
              id="edit-guest-name"
              type="text"
              required
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              onBlur={() => setEditTouchedName(true)}
              aria-invalid={editNameInvalid ? "true" : "false"}
              aria-describedby={editNameInvalid ? "edit-name-err" : undefined}
              className={`w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-[#1f1a15] focus:ring-2 focus:outline-none ${
                editNameInvalid
                  ? "border-red-500 bg-red-50/40 focus:border-red-600 focus:ring-red-200"
                  : "border-[#dfd2bc] focus:border-[#b8892e] focus:ring-[#b8892e]/20"
              }`}
            />
            {editNameInvalid && (
              <p
                id="edit-name-err"
                className="flex items-center gap-1 text-xs font-medium text-red-600"
              >
                <AlertCircle className="h-3.5 w-3.5" />
                <span>اسم الضيف مطلوب</span>
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label
                htmlFor="edit-table"
                className="block text-xs font-bold text-[#5c4f41]"
              >
                رقم الطاولة / الصف
              </label>
              <input
                id="edit-table"
                type="text"
                value={editTable}
                onChange={(e) => setEditTable(e.target.value)}
                placeholder="مثال: طاولة 1"
                className="w-full rounded-xl border border-[#dfd2bc] bg-white px-3 py-2 text-sm text-[#1f1a15] focus:border-[#b8892e] focus:ring-2 focus:ring-[#b8892e]/20 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="edit-seat"
                className="block text-xs font-bold text-[#5c4f41]"
              >
                رقم الكرسي / المقعد
              </label>
              <input
                id="edit-seat"
                type="text"
                value={editSeat}
                onChange={(e) => setEditSeat(e.target.value)}
                placeholder="مثال: كرسي 1"
                className="w-full rounded-xl border border-[#dfd2bc] bg-white px-3 py-2 text-sm text-[#1f1a15] focus:border-[#b8892e] focus:ring-2 focus:ring-[#b8892e]/20 focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="edit-seat-location"
              className="block text-xs font-bold text-[#5c4f41]"
            >
              وصف مكان الكرسي / القسم
            </label>
            <input
              id="edit-seat-location"
              type="text"
              value={editSeatLocation}
              onChange={(e) => setEditSeatLocation(e.target.value)}
              className="w-full rounded-xl border border-[#dfd2bc] bg-white px-3 py-2 text-sm text-[#1f1a15] focus:border-[#b8892e] focus:ring-2 focus:ring-[#b8892e]/20 focus:outline-none"
            />
            <p className="text-xs text-[#75624d]">
              سيظهر على الكارت:{" "}
              <strong className="text-[#1f1a15]">
                {formatSeatDisplay(editTable, editSeat, editSeatLocation)}
              </strong>
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="edit-category"
              className="block text-xs font-bold text-[#5c4f41]"
            >
              الفئة
            </label>
            <div className="flex flex-wrap gap-1.5">
              {STANDARD_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={editCategory === cat}
                  onClick={() => setEditCategory(cat)}
                  className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-bold transition ${
                    editCategory === cat
                      ? "border-[#b8892e] bg-[#1f1a15] text-[#fdf6e7]"
                      : "border-[#dfd2bc] bg-white text-[#5c4f41] hover:border-[#b8892e]"
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
            <input
              id="edit-category"
              type="text"
              value={editCategory}
              onChange={(e) => setEditCategory(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-[#dfd2bc] bg-white px-3 py-2 text-sm text-[#1f1a15] focus:border-[#b8892e] focus:ring-2 focus:ring-[#b8892e]/20 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label
                htmlFor="edit-phone"
                className="block text-xs font-bold text-[#5c4f41]"
              >
                رقم الهاتف / الواتساب
              </label>
              <input
                id="edit-phone"
                type="tel"
                dir="ltr"
                value={editPhone}
                onChange={(e) => setEditPhone(e.target.value)}
                className="w-full rounded-xl border border-[#dfd2bc] bg-white px-3 py-2 text-left text-sm text-[#1f1a15] focus:border-[#b8892e] focus:ring-2 focus:ring-[#b8892e]/20 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="edit-notes"
                className="block text-xs font-bold text-[#5c4f41]"
              >
                ملاحظات
              </label>
              <input
                id="edit-notes"
                type="text"
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                className="w-full rounded-xl border border-[#dfd2bc] bg-white px-3 py-2 text-sm text-[#1f1a15] focus:border-[#b8892e] focus:ring-2 focus:ring-[#b8892e]/20 focus:outline-none"
              />
            </div>
          </div>

          {editError && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{editError}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 border-t border-[#efe6d6] pt-4">
            <button
              type="button"
              onClick={closeEditModal}
              disabled={isSavingEdit}
              className="cursor-pointer rounded-xl border border-[#dfd2bc] bg-white px-4 py-2 text-sm font-semibold text-[#5c4f41] hover:bg-[#f6efe2]"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={isSavingEdit}
              className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[#b8892e] px-5 py-2 text-sm font-bold text-white shadow-xs transition hover:bg-[#9c7222] disabled:opacity-60"
            >
              {isSavingEdit ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>جاري الحفظ...</span>
                </>
              ) : (
                <span>حفظ التغييرات</span>
              )}
            </button>
          </div>
        </form>
      </dialog>

      {/* MODAL 3: Native <dialog> Delete Confirmation (autoFocus on safe Cancel button) */}
      <dialog
        ref={deleteDialogRef}
        aria-labelledby="delete-guest-modal-title"
        className="m-auto w-[min(92vw,420px)] rounded-3xl border border-red-200 bg-white p-6 text-[#1f1a15] shadow-2xl overscroll-contain open:flex open:flex-col open:gap-4 backdrop:bg-[#1f1a15]/60 backdrop:backdrop-blur-[2px] backdrop:overflow-hidden backdrop:overscroll-contain"
      >
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-red-50 text-red-600">
            <Trash2 className="h-5 w-5" />
          </span>
          <div className="space-y-1">
            <h1
              id="delete-guest-modal-title"
              className="text-base font-bold text-[#1f1a15]"
            >
              تأكيد حذف دعوة الضيف
            </h1>
            <p className="text-sm leading-relaxed text-[#5c4f41]">
              هل أنت متأكد من حذف دعوة{" "}
              <strong className="text-[#1f1a15]">
                «{deletingGuest?.guestName}»
              </strong>
              ؟ سيتوقف كود الـ QR الخاص بها عن العمل عند البوابة.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            autoFocus
            onClick={closeDeleteModal}
            disabled={isDeleting}
            className="cursor-pointer rounded-xl border border-[#dfd2bc] bg-white px-4 py-2 text-sm font-semibold text-[#3c3126] transition hover:bg-[#f6efe2] disabled:opacity-50"
          >
            إلغاء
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
              <span>نعم، حذف الدعوة</span>
            )}
          </button>
        </div>
      </dialog>
    </div>
  );
}
