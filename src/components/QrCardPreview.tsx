"use client";

import { Check, Copy, Download, Loader2, Printer, Share2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { buildGuestPassUrl } from "@/lib/qr-payload";
import {
  downloadInvitationPng,
  getCardDimensions,
  printSingleInvitation,
  renderInvitationToCanvas,
  resolveGuestSeatLabel,
  type RenderCardOptions,
} from "@/lib/qr-renderer";
import type { DesignConfig } from "@/lib/types";

export interface QrCardPreviewProps {
  event: RenderCardOptions["event"];
  guest: RenderCardOptions["guest"];
  design: DesignConfig;
  origin?: string;
  isPreviewDraft?: boolean;
  showCheckedInStamp?: boolean;
  className?: string;
  showActions?: boolean;
  onCopySuccess?: (msg: string) => void;
}

function buildEventDisplayName(event: RenderCardOptions["event"]): string {
  const groom = event.groomName.trim();
  const bride = event.brideName.trim();
  if (event.eventType === "wedding" && groom && bride) {
    return `حفل زفاف ${groom} و ${bride}`;
  }
  return event.eventTitle.trim() || [groom, bride].filter(Boolean).join(" و ") || "مناسبتنا الخاصة";
}

function buildWhatsAppMessage(
  event: RenderCardOptions["event"],
  guest: RenderCardOptions["guest"],
  passUrl: string,
): string {
  const eventTitle = buildEventDisplayName(event);
  const lines = [
    `دعوة خاصة إلى ${guest.guestName.trim() || "ضيفنا الكريم"} ✨`,
    `يسعدنا حضوركم ${eventTitle}`,
  ];

  if (event.hallName.trim()) {
    lines.push(`📍 المكان: ${event.hallName.trim()}`);
  }
  if (event.eventDate.trim() || event.eventTime.trim()) {
    const dt = [event.eventDate.trim(), event.eventTime.trim()].filter(Boolean).join(" - ");
    lines.push(`📅 الموعد: ${dt}`);
  }
  const resolvedSeat = resolveGuestSeatLabel(guest);
  if (resolvedSeat) {
    lines.push(`💺 مكان الكرسي: ${resolvedSeat}`);
  }
  if (guest.code.trim()) {
    lines.push(`🎟️ كود الدعوة: ${guest.code.trim()}`);
  }
  lines.push("");
  lines.push("رابط بطاقة الدخول الموثّقة برمز QR:");
  lines.push(passUrl);

  return lines.join("\n");
}

async function copyTextWithFallback(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }

  if (typeof document !== "undefined") {
    try {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand("copy");
      document.body.removeChild(textarea);
      return copied;
    } catch {
      return false;
    }
  }
  return false;
}

const subscribeNoop = () => () => {};
const getClientOriginSnapshot = () =>
  typeof window !== "undefined" ? window.location.origin : "https://dawati.local";
const getServerOriginSnapshot = () => "https://dawati.local";

export function QrCardPreview({
  event,
  guest,
  design,
  origin,
  isPreviewDraft = false,
  showCheckedInStamp = false,
  className = "",
  showActions = false,
  onCopySuccess,
}: QrCardPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const browserOrigin = useSyncExternalStore(
    subscribeNoop,
    getClientOriginSnapshot,
    getServerOriginSnapshot,
  );
  const [hasRenderedOnce, setHasRenderedOnce] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [isPrinting, setIsPrinting] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [statusAnnouncement, setStatusAnnouncement] = useState("");

  const effectiveOrigin = origin?.trim() || browserOrigin;

  const qrValue = useMemo(() => {
    const cleanCode = guest.code.trim() || "DW-PREVIEW-0001";
    const cleanSig = guest.signature?.trim();
    if (cleanSig) {
      return buildGuestPassUrl(effectiveOrigin, cleanCode, cleanSig);
    }
    const base = effectiveOrigin.replace(/\/+$/, "");
    return `${base}/pass/${encodeURIComponent(cleanCode)}`;
  }, [effectiveOrigin, guest.code, guest.signature]);

  const renderOptions: RenderCardOptions = useMemo(
    () => ({
      event,
      guest,
      design,
      qrValue,
      isPreviewDraft,
      showCheckedInStamp,
    }),
    [event, guest, design, qrValue, isPreviewDraft, showCheckedInStamp],
  );

  const dimensions = useMemo(
    () => getCardDimensions(design.cardAspect),
    [design.cardAspect],
  );

  useEffect(() => {
    let cancelled = false;
    const rafId = window.requestAnimationFrame(() => {
      const canvas = canvasRef.current;
      if (!canvas || cancelled) {
        return;
      }
      renderInvitationToCanvas(canvas, renderOptions)
        .then(() => {
          if (!cancelled) {
            setHasRenderedOnce(true);
          }
        })
        .catch(() => {
          // Canvas draw failures are non-fatal in preview
        });
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [renderOptions]);

  const canvasDescription = useMemo(() => {
    const resolvedSeat = resolveGuestSeatLabel(guest);
    const parts = [
      `كارت دعوة ${buildEventDisplayName(event)}`,
      guest.guestName.trim() ? `للضيف ${guest.guestName.trim()}` : "",
      resolvedSeat ? `مكان الكرسي ${resolvedSeat}` : "",
      event.hallName.trim() ? `في ${event.hallName.trim()}` : "",
      guest.code.trim() ? `كود ${guest.code.trim()}` : "",
    ].filter(Boolean);
    return parts.join(" — ");
  }, [event, guest]);

  const whatsappUrl = useMemo(() => {
    const message = buildWhatsAppMessage(event, guest, qrValue);
    return `https://wa.me/?text=${encodeURIComponent(message)}`;
  }, [event, guest, qrValue]);

  const handleDownloadPng = async () => {
    if (isDownloading) {
      return;
    }
    setIsDownloading(true);
    try {
      await downloadInvitationPng({
        ...renderOptions,
        isPreviewDraft: false,
      });
      setStatusAnnouncement("تم تحميل كارت الدعوة بصيغة PNG بنجاح.");
    } finally {
      setIsDownloading(false);
    }
  };

  const handlePrint = async () => {
    if (isPrinting) {
      return;
    }
    setIsPrinting(true);
    try {
      await printSingleInvitation({
        ...renderOptions,
        isPreviewDraft: false,
      });
      setStatusAnnouncement("تم تجهيز كارت الدعوة للطباعة.");
    } finally {
      setIsPrinting(false);
    }
  };

  const handleCopyLink = async () => {
    const ok = await copyTextWithFallback(qrValue);
    if (ok) {
      setCopiedLink(true);
      const msg = "تم نسخ رابط الدعوة بنجاح";
      setStatusAnnouncement(msg);
      onCopySuccess?.(msg);
      window.setTimeout(() => {
        setCopiedLink(false);
      }, 2200);
    } else {
      setStatusAnnouncement("تعذّر نسخ الرابط تلقائياً.");
    }
  };

  return (
    <div className={`flex flex-col items-center gap-3.5 ${className}`}>
      <div
        className="relative w-full overflow-hidden rounded-2xl border border-[#e6ddd0] bg-[#f4efe6] shadow-[0_14px_38px_rgba(31,26,21,0.12)]"
        style={{
          aspectRatio: `${dimensions.width} / ${dimensions.height}`,
        }}
      >
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={canvasDescription}
          className="block h-full w-full"
        />

        {!hasRenderedOnce && (
          <div
            aria-hidden="true"
            className="absolute inset-0 flex items-center justify-center bg-[#faf7f2]/85 backdrop-blur-xs"
          >
            <div className="flex items-center gap-2 rounded-full border border-[#e6ddd0] bg-white px-4 py-2 text-sm font-medium text-[#6f5d48] shadow-xs">
              <Loader2 className="h-4 w-4 animate-spin text-[#b8892e]" />
              <span>جاري تجهيز الكارت...</span>
            </div>
          </div>
        )}
      </div>

      {showActions && !isPreviewDraft && (
        <div className="grid w-full grid-cols-1 gap-2.5 min-[360px]:grid-cols-2">
          <button
            type="button"
            onClick={handleDownloadPng}
            disabled={isDownloading}
            className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#1f1a15] px-3.5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#352d24] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] disabled:cursor-not-allowed disabled:opacity-65"
          >
            {isDownloading ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="h-4 w-4" aria-hidden="true" />
            )}
            <span>تحميل PNG</span>
          </button>

          <button
            type="button"
            onClick={handlePrint}
            disabled={isPrinting}
            className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#d6c9b6] bg-white px-3.5 py-2.5 text-sm font-semibold text-[#1f1a15] shadow-xs transition hover:border-[#b8892e] hover:bg-[#fcf8f0] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] disabled:cursor-not-allowed disabled:opacity-65"
          >
            {isPrinting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Printer className="h-4 w-4 text-[#8c6720]" aria-hidden="true" />
            )}
            <span>طباعة الكارت</span>
          </button>

          <button
            type="button"
            onClick={handleCopyLink}
            className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#d6c9b6] bg-white px-3.5 py-2.5 text-sm font-semibold text-[#1f1a15] shadow-xs transition hover:border-[#b8892e] hover:bg-[#fcf8f0] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e]"
          >
            {copiedLink ? (
              <Check className="h-4 w-4 text-[#059669]" aria-hidden="true" />
            ) : (
              <Copy className="h-4 w-4 text-[#8c6720]" aria-hidden="true" />
            )}
            <span>{copiedLink ? "تم النسخ ✓" : "نسخ رابط الدعوة"}</span>
          </button>

          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#059669] px-3.5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#047857] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#059669]"
          >
            <Share2 className="h-4 w-4" aria-hidden="true" />
            <span>مشاركة واتساب</span>
          </a>
        </div>
      )}

      <span className="sr-only" role="status" aria-live="polite">
        {statusAnnouncement}
      </span>
    </div>
  );
}
