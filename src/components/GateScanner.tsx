"use client";

import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  BadgeCheck,
  Building2,
  Camera,
  CameraOff,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileImage,
  Keyboard,
  Loader2,
  MapPin,
  Pause,
  Play,
  QrCode,
  RefreshCw,
  RotateCcw,
  ScanLine,
  ShieldCheck,
  ShieldX,
  Ticket,
  Upload,
  Users,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";

import {
  buildCompactQrPayload,
  formatSeatDisplay,
  parseQrPayload,
} from "@/lib/qr-payload";
import { playCheckInSound, unlockAudioContext } from "@/lib/sound-feedback";
import type {
  ApiResponse,
  CheckInMode,
  CheckInResult,
  EventRecord,
  EventWithStats,
  RecentScanItem,
  ScanOutcome,
} from "@/lib/types";

export interface GateScannerProps {
  activeEvent?: EventWithStats | null;
  onGuestCheckedIn?: () => void;
  onBack?: () => void;
}

type ScanTab = "camera" | "upload" | "manual";
type CameraStatus = "idle" | "starting" | "running" | "paused" | "error";

interface CameraOption {
  id: string;
  label: string;
}

interface Html5QrcodeInstance {
  start: (
    cameraIdOrConfig: string | MediaTrackConstraints,
    configuration: {
      fps?: number;
      qrbox?:
        | number
        | { width: number; height: number }
        | ((
            viewfinderWidth: number,
            viewfinderHeight: number,
          ) => { width: number; height: number });
      aspectRatio?: number;
      disableFlip?: boolean;
    },
    qrCodeSuccessCallback: (decodedText: string) => void,
    qrCodeErrorCallback?: (errorMessage: string) => void,
  ) => Promise<null>;
  pause: (shouldPauseVideo?: boolean) => void;
  resume: () => void;
  stop: () => Promise<void>;
  clear: () => void;
  scanFile: (imageFile: File, showImage?: boolean) => Promise<string>;
  isScanning?: boolean;
}

const SCAN_TABS: readonly { id: ScanTab; label: string }[] = [
  { id: "camera", label: "كاميرا البوابة" },
  { id: "upload", label: "رفع صورة كارت QR" },
  { id: "manual", label: "إدخال الكود يدوياً" },
] as const;

const SAME_CODE_COOLDOWN_MS = 6000;
const AUTO_RESUME_DELAY_MS = 2500;

function getScanDedupKey(rawPayload: string): string {
  const parsed = parseQrPayload(rawPayload);
  return parsed.code ?? rawPayload.trim();
}

function formatEventTitle(
  event?: Pick<
    EventRecord,
    "eventType" | "groomName" | "brideName" | "eventTitle"
  > | null,
): string {
  if (!event) {
    return "مناسبة مسجلة";
  }
  if (event.eventType === "wedding" && event.groomName && event.brideName) {
    return `${event.groomName} & ${event.brideName}`;
  }
  return (
    event.eventTitle ||
    [event.groomName, event.brideName].filter(Boolean).join(" & ") ||
    "مناسبة خاصة"
  );
}

function formatArabicDateTime(iso?: string | null): string {
  if (!iso) {
    return "غير محدد";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  try {
    return new Intl.DateTimeFormat("ar-EG", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      day: "numeric",
      month: "short",
    }).format(date);
  } catch {
    return date.toLocaleString("ar");
  }
}

function formatShortArabicTime(iso?: string | null): string {
  if (!iso) {
    return "";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  try {
    return new Intl.DateTimeFormat("ar-EG", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).format(date);
  } catch {
    return date.toLocaleTimeString("ar");
  }
}

function mapCameraErrorToArabic(err: unknown): string {
  const raw =
    err instanceof Error
      ? `${err.name} ${err.message}`
      : typeof err === "string"
        ? err
        : "";
  const lower = raw.toLowerCase();

  if (
    lower.includes("notallowed") ||
    lower.includes("permission") ||
    lower.includes("denied")
  ) {
    return "تم رفض إذن الكاميرا من المتصفح. يمكنك السماح بالكاميرا من إعدادات المتصفح، أو استخدام «رفع صورة كارت QR» أو «إدخال الكود يدوياً» مباشرة.";
  }
  if (
    lower.includes("notfound") ||
    lower.includes("overconstrained") ||
    lower.includes("no camera") ||
    lower.includes("devices not found")
  ) {
    return "لم يتم العثور على كاميرا متاحة على هذا الجهاز. يمكنك استخدام «رفع صورة كارت QR» أو «إدخال الكود يدوياً» بسهولة.";
  }
  if (
    lower.includes("notreadable") ||
    lower.includes("trackstart") ||
    lower.includes("in use")
  ) {
    return "الكاميرا قيد الاستخدام في تطبيق أو نافذة أخرى. أغلق التطبيق الآخر ثم أعد المحاولة، أو استخدم رفع الصورة.";
  }
  if (
    lower.includes("secure") ||
    lower.includes("https") ||
    lower.includes("mediadevices")
  ) {
    return "يتطلب تشغيل الكاميرا فتح الموقع عبر HTTPS أو localhost. يمكنك الآن استخدام «رفع صورة كارت QR» أو «إدخال الكود يدوياً».";
  }

  return "تعذر تشغيل الكاميرا حالياً. جرّب إعادة المحاولة أو استخدم «رفع صورة كارت QR» أو «إدخال الكود يدوياً».";
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("IMAGE_LOAD_FAILED"));
    };
    img.src = objectUrl;
  });
}

function enhanceImageDataContrast(data: Uint8ClampedArray): void {
  let minLum = 255;
  let maxLum = 0;

  for (let i = 0; i < data.length; i += 16) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    if (lum < minLum) minLum = lum;
    if (lum > maxLum) maxLum = lum;
  }

  const range = Math.max(16, maxLum - minLum);

  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    const normalized = Math.max(0, Math.min(1, (lum - minLum) / range));
    const boosted = normalized < 0.48 ? Math.max(0, normalized * 0.65) : Math.min(1, 0.35 + normalized * 0.85);
    const val = Math.round(boosted * 255);
    data[i] = val;
    data[i + 1] = val;
    data[i + 2] = val;
    data[i + 3] = 255;
  }
}

/**
 * Multi-pass QR decoder designed specifically for full 1080x1560 invitation cards,
 * phone screenshots, tinted/styled QR palettes, and tight cropped QR codes.
 */
async function decodeQrFromImageFile(file: File): Promise<string | null> {
  const { default: jsQR } = await import("jsqr");

  try {
    const img = await loadImageElement(file);
    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;

    if (natW > 0 && natH > 0) {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d", { willReadFrequently: true });

      if (ctx) {
        const tryRegion = (
          sx: number,
          sy: number,
          sw: number,
          sh: number,
          scale: number,
          contrastBoost = false,
        ): string | null => {
          const maxDim = 2200;
          let targetW = Math.max(1, Math.round(sw * scale));
          let targetH = Math.max(1, Math.round(sh * scale));

          if (targetW > maxDim || targetH > maxDim) {
            const clamp = maxDim / Math.max(targetW, targetH);
            targetW = Math.max(1, Math.round(targetW * clamp));
            targetH = Math.max(1, Math.round(targetH * clamp));
          }

          canvas.width = targetW;
          canvas.height = targetH;

          // Fill white background so transparent PNGs decode cleanly
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, targetW, targetH);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";
          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);

          const imageData = ctx.getImageData(0, 0, targetW, targetH);
          if (contrastBoost) {
            enhanceImageDataContrast(imageData.data);
          }

          const decoded = jsQR(imageData.data, targetW, targetH, {
            inversionAttempts: "attemptBoth",
          });
          if (decoded && decoded.data && decoded.data.trim()) {
            return decoded.data.trim();
          }
          return null;
        };

        // Pass 1: Full image at multiple scales (1.0, 0.75, 0.5)
        for (const scale of [1.0, 0.75, 0.5]) {
          const hit = tryRegion(0, 0, natW, natH, scale, false);
          if (hit) return hit;
        }

        // Pass 2: Center-cropped 70% region (1080x1560 invitation cards & phone screenshots)
        const c70X = Math.round(natW * 0.15);
        const c70Y = Math.round(natH * 0.15);
        const c70W = Math.round(natW * 0.7);
        const c70H = Math.round(natH * 0.7);
        for (const scale of [1.0, 0.75]) {
          const hit = tryRegion(c70X, c70Y, c70W, c70H, scale, false);
          if (hit) return hit;
        }

        // Pass 3: Focused middle/lower-middle invitation QR bands
        const bands: Array<[number, number, number, number]> = [
          [0.12, 0.25, 0.76, 0.62],
          [0.18, 0.32, 0.64, 0.52],
          [0.1, 0.08, 0.8, 0.65],
        ];
        for (const [rx, ry, rw, rh] of bands) {
          const hit = tryRegion(
            Math.round(natW * rx),
            Math.round(natH * ry),
            Math.round(natW * rw),
            Math.round(natH * rh),
            1.0,
            false,
          );
          if (hit) return hit;
        }

        // Pass 4: High-contrast pass for metallic gold / blush / dark-theme QR cards
        const contrastFull = tryRegion(0, 0, natW, natH, 0.75, true);
        if (contrastFull) return contrastFull;

        const contrastCenter = tryRegion(c70X, c70Y, c70W, c70H, 1.0, true);
        if (contrastCenter) return contrastCenter;

        // Pass 5: Downscaled pass for very large 4K+ camera photos
        if (Math.max(natW, natH) > 1600) {
          const smallHit = tryRegion(0, 0, natW, natH, 0.35, false);
          if (smallHit) return smallHit;
        }
      }
    }
  } catch {
    // Fall through to Html5Qrcode.scanFile fallback
  }

  // Final Fallback: Html5Qrcode.scanFile
  const tempId = `dawati-file-scan-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const tempHost = document.createElement("div");
  tempHost.id = tempId;
  tempHost.style.position = "fixed";
  tempHost.style.left = "-9999px";
  tempHost.style.top = "-9999px";
  tempHost.style.width = "1px";
  tempHost.style.height = "1px";
  tempHost.style.overflow = "hidden";
  document.body.appendChild(tempHost);

  let tempScanner: Html5QrcodeInstance | null = null;
  try {
    const { Html5Qrcode } = await import("html5-qrcode");
    tempScanner = new Html5Qrcode(tempId, {
      verbose: false,
    }) as unknown as Html5QrcodeInstance;
    const decoded = await tempScanner.scanFile(file, false);
    if (decoded && decoded.trim()) {
      return decoded.trim();
    }
  } catch {
    // No QR code found
  } finally {
    try {
      tempScanner?.clear();
    } catch {
      // Ignore cleanup errors
    }
    tempHost.remove();
  }

  return null;
}

function getOutcomeBadge(outcome: ScanOutcome): {
  label: string;
  classes: string;
} {
  switch (outcome) {
    case "verified_entry":
      return {
        label: "تم الدخول ✓",
        classes:
          "bg-emerald-50 text-emerald-800 border border-emerald-200",
      };
    case "already_checked_in":
      return {
        label: "مسح مكرر",
        classes: "bg-amber-50 text-amber-800 border border-amber-200",
      };
    case "invalid_signature":
      return {
        label: "توقيع غير صالح",
        classes: "bg-rose-50 text-rose-800 border border-rose-200",
      };
    case "undo_checkin":
      return {
        label: "إلغاء دخول",
        classes: "bg-stone-100 text-stone-700 border border-stone-200",
      };
  }
}

export function GateScanner({
  activeEvent,
  onGuestCheckedIn,
  onBack,
}: GateScannerProps) {
  const baseId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const readerElementId = `gate-qr-reader-${baseId}`;
  const manualInputId = `manual-qr-input-${baseId}`;
  const manualHintId = `manual-qr-hint-${baseId}`;
  const manualErrorId = `manual-qr-error-${baseId}`;
  const cameraSelectId = `camera-select-${baseId}`;
  const fileInputId = `qr-file-upload-${baseId}`;

  const [mode, setMode] = useState<CheckInMode>("checkin");
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [activeTab, setActiveTab] = useState<ScanTab>("camera");

  // Camera state
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>("idle");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameras, setCameras] = useState<CameraOption[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>("");
  const [pauseAfterScan, setPauseAfterScan] = useState<boolean>(true);

  // Image upload state
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const [isDecodingImage, setIsDecodingImage] = useState<boolean>(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [lastUploadedFileName, setLastUploadedFileName] = useState<string>("");

  // Manual entry state
  const [manualInput, setManualInput] = useState<string>("");
  const [manualError, setManualError] = useState<string | null>(null);

  // Check-in result & processing state
  const [isCheckingIn, setIsCheckingIn] = useState<boolean>(false);
  const [isConfirmingEntry, setIsConfirmingEntry] = useState<boolean>(false);
  const [result, setResult] = useState<CheckInResult | null>(null);
  const [networkError, setNetworkError] = useState<string | null>(null);
  const [lastScannedPayload, setLastScannedPayload] = useState<string>("");
  const [resultStamp, setResultStamp] = useState<number>(0);

  // Recent scans feed
  const [recentScans, setRecentScans] = useState<RecentScanItem[]>([]);
  const [isLoadingScans, setIsLoadingScans] = useState<boolean>(false);

  // Refs for anti-spam cooldown, single-shot camera lock, camera lifecycle, and fresh callbacks
  const scannerRef = useRef<Html5QrcodeInstance | null>(null);
  const cameraSessionRef = useRef<number>(0);
  const isMountedRef = useRef<boolean>(true);
  const isProcessingRef = useRef<boolean>(false);
  const isCameraScanLockedRef = useRef<boolean>(false);
  const autoResumeTimerRef = useRef<number | null>(null);
  const lastScannedRef = useRef<{ key: string; time: number }>({
    key: "",
    time: 0,
  });

  const modeRef = useRef<CheckInMode>(mode);
  const soundEnabledRef = useRef<boolean>(soundEnabled);
  const pauseAfterScanRef = useRef<boolean>(pauseAfterScan);
  const activeEventRef = useRef<EventWithStats | null | undefined>(activeEvent);
  const onGuestCheckedInRef = useRef<(() => void) | undefined>(
    onGuestCheckedIn,
  );

  const manualInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const tabButtonRefs = useRef<Record<ScanTab, HTMLButtonElement | null>>({
    camera: null,
    upload: null,
    manual: null,
  });

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    pauseAfterScanRef.current = pauseAfterScan;
  }, [pauseAfterScan]);

  useEffect(() => {
    activeEventRef.current = activeEvent;
  }, [activeEvent]);

  useEffect(() => {
    onGuestCheckedInRef.current = onGuestCheckedIn;
  }, [onGuestCheckedIn]);

  const fetchRecentScans = useCallback(async (eventId?: string) => {
    setIsLoadingScans(true);
    try {
      const params = new URLSearchParams({ limit: "12" });
      if (eventId) {
        params.set("eventId", eventId);
      }
      const response = await fetch(`/api/scans?${params.toString()}`, {
        cache: "no-store",
      });
      const json = (await response.json()) as ApiResponse<RecentScanItem[]>;
      if (isMountedRef.current && response.ok && json.ok) {
        setRecentScans(json.data);
      }
    } catch {
      // Keep previous list on transient failure
    } finally {
      if (isMountedRef.current) {
        setIsLoadingScans(false);
      }
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams({ limit: "12" });
    if (activeEvent?.id) {
      params.set("eventId", activeEvent.id);
    }

    fetch(`/api/scans?${params.toString()}`, { cache: "no-store" })
      .then((res) =>
        res.ok
          ? (res.json() as Promise<ApiResponse<RecentScanItem[]>>)
          : null,
      )
      .then((json) => {
        if (!cancelled && json && json.ok) {
          setRecentScans(json.data);
        }
      })
      .catch(() => {
        // Keep previous list on transient network error
      });

    return () => {
      cancelled = true;
    };
  }, [activeEvent?.id]);

  const clearAutoResumeTimer = useCallback(() => {
    if (autoResumeTimerRef.current !== null) {
      window.clearTimeout(autoResumeTimerRef.current);
      autoResumeTimerRef.current = null;
    }
  }, []);

  const stopCameraSafely = useCallback(async () => {
    clearAutoResumeTimer();
    cameraSessionRef.current += 1;
    isCameraScanLockedRef.current = false;
    const instance = scannerRef.current;
    scannerRef.current = null;

    if (instance) {
      try {
        await instance.stop();
      } catch {
        // Ignore if scanner was not actively running
      }
      try {
        instance.clear();
      } catch {
        // Ignore DOM cleanup errors
      }
    }

    if (isMountedRef.current) {
      setCameraStatus("idle");
    }
  }, [clearAutoResumeTimer]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      void stopCameraSafely();
    };
  }, [stopCameraSafely]);

  const processCheckInPayload = useCallback(
    async (
      rawPayload: string,
      requestedMode: CheckInMode,
      options?: { isConfirmAction?: boolean },
    ) => {
      const cleaned = rawPayload.trim();
      if (!cleaned) {
        return;
      }

      if (isProcessingRef.current) {
        return;
      }

      isProcessingRef.current = true;
      if (options?.isConfirmAction) {
        setIsConfirmingEntry(true);
      } else {
        setIsCheckingIn(true);
      }
      setNetworkError(null);
      setUploadError(null);

      try {
        const response = await fetch("/api/checkin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            payload: cleaned,
            mode: requestedMode,
          }),
        });

        const json = (await response.json()) as ApiResponse<CheckInResult>;

        if (!isMountedRef.current) {
          return;
        }

        if (!response.ok || !json.ok) {
          const message = !json.ok
            ? json.error
            : "تعذر التواصل مع الخادم للتحقق من الدعوة.";
          setResult(null);
          setNetworkError(message);
          setResultStamp((prev) => prev + 1);
          if (soundEnabledRef.current) {
            playCheckInSound("error");
          }
          return;
        }

        const checkInResult = json.data;
        setResult(checkInResult);
        setLastScannedPayload(cleaned);
        setResultStamp((prev) => prev + 1);

        if (soundEnabledRef.current) {
          if (
            checkInResult.status === "SUCCESS_CHECKED_IN" ||
            checkInResult.status === "VERIFIED_NOT_CHECKED_IN"
          ) {
            playCheckInSound("success");
          } else if (checkInResult.status === "ALREADY_CHECKED_IN") {
            playCheckInSound("warning");
          } else {
            playCheckInSound("error");
          }
        }

        if (checkInResult.status === "SUCCESS_CHECKED_IN") {
          onGuestCheckedInRef.current?.();
        }

        void fetchRecentScans(activeEventRef.current?.id);
      } catch {
        if (!isMountedRef.current) {
          return;
        }
        setResult(null);
        setNetworkError(
          "حدث خطأ في الاتصال بالشبكة أثناء التحقق من الدعوة. يرجى المحاولة مرة أخرى.",
        );
        setResultStamp((prev) => prev + 1);
        if (soundEnabledRef.current) {
          playCheckInSound("error");
        }
      } finally {
        isProcessingRef.current = false;
        lastScannedRef.current = {
          key: getScanDedupKey(cleaned),
          time: Date.now(),
        };
        if (isMountedRef.current) {
          setIsCheckingIn(false);
          setIsConfirmingEntry(false);
        }
      }
    },
    [fetchRecentScans],
  );

  const startCamera = useCallback(
    async (explicitCameraId?: string) => {
      unlockAudioContext();
      setCameraError(null);

      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== "function"
      ) {
        setCameraStatus("error");
        setCameraError(
          "متصفحك أو رابط الاتصال الحالي لا يدعم تشغيل الكاميرا مباشرة. استخدم «رفع صورة كارت QR» أو «إدخال الكود يدوياً».",
        );
        return;
      }

      await stopCameraSafely();
      const sessionId = ++cameraSessionRef.current;
      isCameraScanLockedRef.current = false;
      setCameraStatus("starting");

      try {
        const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import(
          "html5-qrcode"
        );

        if (!isMountedRef.current || cameraSessionRef.current !== sessionId) {
          return;
        }

        let detectedCameras: CameraOption[] = [];
        try {
          const list = await Html5Qrcode.getCameras();
          detectedCameras = list.map((cam, index) => ({
            id: cam.id,
            label: cam.label?.trim() || `كاميرا ${index + 1}`,
          }));
          if (isMountedRef.current && cameraSessionRef.current === sessionId) {
            setCameras(detectedCameras);
          }
        } catch {
          // Proceeding with facingMode environment even if camera enumeration isn't permitted yet
        }

        if (!isMountedRef.current || cameraSessionRef.current !== sessionId) {
          return;
        }

        const readerEl = document.getElementById(readerElementId);
        if (!readerEl) {
          setCameraStatus("error");
          setCameraError("تعذر تهيئة نافذة الكاميرا. أعد المحاولة.");
          return;
        }

        const scanner = new Html5Qrcode(readerElementId, {
          verbose: false,
          formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
        }) as unknown as Html5QrcodeInstance;
        scannerRef.current = scanner;

        const targetCameraId =
          explicitCameraId !== undefined ? explicitCameraId : selectedCameraId;

        const scanConfig = {
          fps: 6,
          qrbox: (viewfinderWidth: number, viewfinderHeight: number) => {
            const minEdge = Math.min(viewfinderWidth, viewfinderHeight);
            const size = Math.max(170, Math.min(280, Math.floor(minEdge * 0.7)));
            return { width: size, height: size };
          },
        };

        const onDecoded = (decodedText: string) => {
          // 1. Synchronous single-shot guard: blocks any queued frames in the same second
          if (
            !isMountedRef.current ||
            cameraSessionRef.current !== sessionId ||
            scannerRef.current !== scanner ||
            isCameraScanLockedRef.current ||
            isProcessingRef.current
          ) {
            return;
          }

          const payload = decodedText.trim();
          if (!payload) {
            return;
          }

          const dedupKey = getScanDedupKey(payload);
          const now = Date.now();
          if (
            !pauseAfterScanRef.current &&
            lastScannedRef.current.key === dedupKey &&
            now - lastScannedRef.current.time < SAME_CODE_COOLDOWN_MS
          ) {
            return;
          }

          // 2. Lock & pause camera IMMEDIATELY before running any async work
          isCameraScanLockedRef.current = true;
          lastScannedRef.current = { key: dedupKey, time: now };

          try {
            scanner.pause(true);
          } catch {
            // Scanner may already be pausing/stopping
          }
          setCameraStatus("paused");

          // 3. Process exactly ONCE, then stay paused (default) or auto-resume after freeze delay
          void processCheckInPayload(payload, modeRef.current).finally(() => {
            if (
              !isMountedRef.current ||
              cameraSessionRef.current !== sessionId ||
              scannerRef.current !== scanner
            ) {
              return;
            }

            lastScannedRef.current = { key: dedupKey, time: Date.now() };

            if (!pauseAfterScanRef.current) {
              clearAutoResumeTimer();
              autoResumeTimerRef.current = window.setTimeout(() => {
                autoResumeTimerRef.current = null;
                if (
                  !isMountedRef.current ||
                  cameraSessionRef.current !== sessionId ||
                  scannerRef.current !== scanner
                ) {
                  return;
                }
                try {
                  scanner.resume();
                  isCameraScanLockedRef.current = false;
                  setCameraStatus("running");
                } catch {
                  isCameraScanLockedRef.current = false;
                }
              }, AUTO_RESUME_DELAY_MS);
            }
          });
        };

        const onFrameError = () => {
          // Expected when no QR code is currently inside the frame
        };

        const preferredSource: string | MediaTrackConstraints = targetCameraId
          ? targetCameraId
          : { facingMode: "environment" };

        try {
          await scanner.start(preferredSource, scanConfig, onDecoded, onFrameError);
        } catch (primaryErr) {
          // If rear camera isn't available on desktop/laptop, fall back to first camera or user camera
          if (!targetCameraId) {
            const fallbackSource: string | MediaTrackConstraints =
              detectedCameras[0]?.id ?? { facingMode: "user" };
            await scanner.start(
              fallbackSource,
              scanConfig,
              onDecoded,
              onFrameError,
            );
          } else {
            throw primaryErr;
          }
        }

        if (!isMountedRef.current || cameraSessionRef.current !== sessionId) {
          try {
            await scanner.stop();
            scanner.clear();
          } catch {
            // Ignore cleanup errors
          }
          return;
        }

        setCameraStatus("running");

        // Refresh camera labels after permission is granted
        if (detectedCameras.length === 0) {
          try {
            const refreshed = await Html5Qrcode.getCameras();
            if (isMountedRef.current && cameraSessionRef.current === sessionId) {
              setCameras(
                refreshed.map((cam, index) => ({
                  id: cam.id,
                  label: cam.label?.trim() || `كاميرا ${index + 1}`,
                })),
              );
            }
          } catch {
            // Optional enhancement
          }
        }
      } catch (err) {
        if (!isMountedRef.current || cameraSessionRef.current !== sessionId) {
          return;
        }
        await stopCameraSafely();
        setCameraStatus("error");
        setCameraError(mapCameraErrorToArabic(err));
      }
    },
    [
      clearAutoResumeTimer,
      processCheckInPayload,
      readerElementId,
      selectedCameraId,
      stopCameraSafely,
    ],
  );

  const resumeCameraScanning = useCallback(() => {
    clearAutoResumeTimer();
    unlockAudioContext();
    const instance = scannerRef.current;
    if (!instance) {
      isCameraScanLockedRef.current = false;
      void startCamera();
      return;
    }
    try {
      instance.resume();
      isCameraScanLockedRef.current = false;
      setCameraStatus("running");
    } catch {
      isCameraScanLockedRef.current = false;
      void startCamera();
    }
  }, [clearAutoResumeTimer, startCamera]);

  const handleTabSwitch = useCallback(
    (nextTab: ScanTab) => {
      if (nextTab === activeTab) {
        return;
      }
      if (activeTab === "camera") {
        void stopCameraSafely();
      }
      setActiveTab(nextTab);
    },
    [activeTab, stopCameraSafely],
  );

  const handleTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    const count = SCAN_TABS.length;
    let nextIndex: number | null = null;

    // RTL visual order: ArrowLeft moves forward (next), ArrowRight moves backward (prev)
    if (event.key === "ArrowLeft") {
      nextIndex = (index + 1) % count;
    } else if (event.key === "ArrowRight") {
      nextIndex = (index - 1 + count) % count;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = count - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      const targetTab = SCAN_TABS[nextIndex].id;
      handleTabSwitch(targetTab);
      tabButtonRefs.current[targetTab]?.focus();
    }
  };

  const handleCameraChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const nextId = event.target.value;
    setSelectedCameraId(nextId);
    if (cameraStatus === "running" || cameraStatus === "paused") {
      void startCamera(nextId);
    }
  };

  const handleImageFile = useCallback(
    async (file: File) => {
      unlockAudioContext();
      setUploadError(null);
      setNetworkError(null);

      const allowedTypes = new Set([
        "image/png",
        "image/jpeg",
        "image/jpg",
        "image/webp",
      ]);
      if (file.type && !allowedTypes.has(file.type.toLowerCase())) {
        setUploadError(
          "صيغة الملف غير مدعومة. يرجى رفع صورة بصيغة PNG أو JPG أو WebP.",
        );
        if (soundEnabledRef.current) {
          playCheckInSound("error");
        }
        return;
      }

      setIsDecodingImage(true);
      setLastUploadedFileName(file.name);

      try {
        const decoded = await decodeQrFromImageFile(file);
        if (!isMountedRef.current) {
          return;
        }
        if (!decoded) {
          setResult(null);
          setUploadError(
            "لم نتمكن من قراءة رمز QR داخل هذه الصورة. تأكد أن رمز الـ QR واضح وغير مقصوص، أو أدخل كود الدعوة يدوياً.",
          );
          if (soundEnabledRef.current) {
            playCheckInSound("error");
          }
          return;
        }

        await processCheckInPayload(decoded, modeRef.current);
      } finally {
        if (fileInputRef.current) {
          fileInputRef.current.value = "";
        }
        if (isMountedRef.current) {
          setIsDecodingImage(false);
        }
      }
    },
    [processCheckInPayload],
  );

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      void handleImageFile(file);
    }
  };

  const handleDropZoneDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!isDraggingFile) {
      setIsDraggingFile(true);
    }
  };

  const handleDropZoneDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDraggingFile(false);
  };

  const handleDropZoneDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDraggingFile(false);
    const file = event.dataTransfer.files?.[0];
    if (file) {
      void handleImageFile(file);
    }
  };

  const handleManualSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    unlockAudioContext();

    const trimmed = manualInput.trim();
    if (!trimmed) {
      setManualError(
        "يرجى إدخال كود الدعوة (مثل DW-XXXX-XXXX) أو لصق رابط البطاقة أولاً.",
      );
      manualInputRef.current?.focus();
      return;
    }

    setManualError(null);
    void processCheckInPayload(trimmed, mode);
  };

  const handleConfirmVerifiedGuest = () => {
    if (!result?.guest) {
      return;
    }
    unlockAudioContext();
    const payloadToSubmit =
      lastScannedPayload ||
      (result.guest.signature
        ? buildCompactQrPayload(result.guest.code, result.guest.signature)
        : result.guest.code);

    void processCheckInPayload(payloadToSubmit, "checkin", {
      isConfirmAction: true,
    });
  };

  const handleResetForNextGuest = useCallback(() => {
    setResult(null);
    setNetworkError(null);
    setUploadError(null);
    setLastScannedPayload("");
    lastScannedRef.current = { key: "", time: 0 };
    if (activeTab === "camera" && cameraStatus === "paused") {
      resumeCameraScanning();
    } else if (activeTab === "manual") {
      setManualInput("");
      setManualError(null);
      manualInputRef.current?.focus();
    }
  }, [activeTab, cameraStatus, resumeCameraScanning]);

  useEffect(() => {
    if (activeTab !== "camera" || cameraStatus !== "paused" || isCheckingIn) {
      return;
    }

    const handleGlobalKeyDown = (event: globalThis.KeyboardEvent) => {
      if (
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.isComposing
      ) {
        return;
      }
      if (event.key !== " " && event.key !== "Enter") {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          tag === "BUTTON" ||
          tag === "A" ||
          target.isContentEditable ||
          target.closest(
            "button, a, input, textarea, select, [contenteditable='true']",
          )
        ) {
          return;
        }
      }
      event.preventDefault();
      handleResetForNextGuest();
    };

    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => {
      window.removeEventListener("keydown", handleGlobalKeyDown);
    };
  }, [activeTab, cameraStatus, isCheckingIn, handleResetForNextGuest]);

  const crossEventMismatch = Boolean(
    activeEvent && result?.event && result.event.id !== activeEvent.id,
  );

  const manualDescribedBy = manualError
    ? `${manualHintId} ${manualErrorId}`
    : manualHintId;

  return (
    <div className="space-y-6">
      {/* Controls Header */}
      <section
        aria-label="إعدادات البوابة والمسح"
        className="rounded-2xl border border-[#e7dfd3] bg-white p-4 shadow-sm sm:p-5"
      >
        <div className="flex flex-col gap-3.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#b8892e]/12 text-[#9a6f20]">
                <ScanLine className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h2 className="text-base font-extrabold text-[#1f1a15] sm:text-lg">
                  بوابة التحقق وتسجيل الدخول
                </h2>
                <p className="truncate text-xs text-[#6b5e50]">
                  {activeEvent
                    ? `المناسبة النشطة: ${formatEventTitle(activeEvent)} — ${activeEvent.hallName}`
                    : "جاهز للتحقق من أي دعوة مسجلة عبر التوقيع الرقمي"}
                </p>
              </div>
            </div>

            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#d8c8ad] bg-[#faf7f2] px-3.5 py-2 text-xs font-bold text-[#1f1a15] transition hover:border-[#b8892e] hover:bg-[#f2eadc] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] sm:text-sm"
              >
                <ArrowRight className="h-4 w-4 shrink-0 text-[#9a6f20]" aria-hidden="true" />
                <span>العودة لإنشاء QR</span>
              </button>
            )}
          </div>

          <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
            {/* Mode Toggle */}
            <div
              role="group"
              aria-label="وضع التحقق عند المسح"
              className="grid w-full grid-cols-1 gap-1 rounded-xl border border-[#e7dfd3] bg-[#faf7f2] p-1 sm:inline-flex sm:w-auto sm:flex-wrap"
            >
              <button
                type="button"
                aria-pressed={mode === "checkin"}
                onClick={() => {
                  unlockAudioContext();
                  setMode("checkin");
                }}
                className={`inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] sm:text-sm ${
                  mode === "checkin"
                    ? "bg-emerald-600 text-white shadow-sm"
                    : "text-[#4a3f35] hover:bg-white/80"
                }`}
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>تسجيل دخول فوري عند المسح</span>
              </button>

              <button
                type="button"
                aria-pressed={mode === "verify_only"}
                onClick={() => {
                  unlockAudioContext();
                  setMode("verify_only");
                }}
                className={`inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] sm:text-sm ${
                  mode === "verify_only"
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "text-[#4a3f35] hover:bg-white/80"
                }`}
              >
                <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>فحص فقط بدون تسجيل</span>
              </button>
            </div>

            {/* Sound Toggle */}
            <button
              type="button"
              aria-pressed={soundEnabled}
              onClick={() => {
                const next = !soundEnabled;
                setSoundEnabled(next);
                if (next) {
                  unlockAudioContext();
                  playCheckInSound("success");
                }
              }}
              className={`inline-flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border px-4 py-2 text-sm font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] sm:min-h-12 sm:w-auto sm:py-2.5 ${
                soundEnabled
                  ? "border-[#d8c8ad] bg-[#faf7f2] text-[#1f1a15] hover:bg-[#f2eadc]"
                  : "border-stone-200 bg-stone-100 text-stone-500 hover:bg-stone-200/70"
              }`}
            >
              {soundEnabled ? (
                <Volume2
                  className="h-4 w-4 text-[#9a6f20]"
                  aria-hidden="true"
                />
              ) : (
                <VolumeX className="h-4 w-4 text-stone-500" aria-hidden="true" />
              )}
              <span>{soundEnabled ? "الصوت مفعل" : "الصوت مكتوم"}</span>
            </button>
          </div>
        </div>
      </section>

      {/* Main Split: Scanner Methods + Live Verification Result */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Scanner Input Column */}
        <div className="rounded-2xl border border-[#e7dfd3] bg-white p-4 shadow-sm sm:p-5 lg:col-span-6">
          {/* 3 Accessible Method Tabs */}
          <div
            role="tablist"
            aria-label="طرق مسح كود الدعوة"
            className="grid grid-cols-3 gap-2 rounded-xl bg-[#faf7f2] p-1.5"
          >
            {SCAN_TABS.map((tab, index) => {
              const isSelected = activeTab === tab.id;
              const Icon =
                tab.id === "camera"
                  ? Camera
                  : tab.id === "upload"
                    ? FileImage
                    : Keyboard;

              return (
                <button
                  key={tab.id}
                  ref={(node) => {
                    tabButtonRefs.current[tab.id] = node;
                  }}
                  type="button"
                  role="tab"
                  id={`${baseId}-tab-${tab.id}`}
                  aria-selected={isSelected}
                  aria-controls={`${baseId}-panel-${tab.id}`}
                  tabIndex={isSelected ? 0 : -1}
                  onClick={() => handleTabSwitch(tab.id)}
                  onKeyDown={(e) => handleTabKeyDown(e, index)}
                  className={`flex min-h-12 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg px-2 py-2 text-xs font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] sm:flex-row sm:gap-2 sm:text-sm ${
                    isSelected
                      ? "bg-white text-[#1f1a15] shadow-sm ring-1 ring-[#e2d4bc]"
                      : "text-[#6b5e50] hover:bg-white/60 hover:text-[#1f1a15]"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      isSelected ? "text-[#b8892e]" : "text-[#8a7a68]"
                    }`}
                    aria-hidden="true"
                  />
                  <span className="text-center leading-tight">{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* Tab Panel 1: Live Camera */}
          <div
            role="tabpanel"
            id={`${baseId}-panel-camera`}
            aria-labelledby={`${baseId}-tab-camera`}
            hidden={activeTab !== "camera"}
            className="mt-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {cameraStatus === "running" || cameraStatus === "paused" ? (
                  <>
                    <button
                      type="button"
                      onClick={() => void stopCameraSafely()}
                      className="inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-rose-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600"
                    >
                      <CameraOff className="h-4 w-4" aria-hidden="true" />
                      <span>إيقاف الكاميرا</span>
                    </button>

                    {cameraStatus === "paused" && (
                      <button
                        type="button"
                        onClick={handleResetForNextGuest}
                        className="inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                      >
                        <Play className="h-4 w-4" aria-hidden="true" />
                        <span>مسح الضيف التالي</span>
                      </button>
                    )}
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={cameraStatus === "starting"}
                    onClick={() => void startCamera()}
                    className="inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-xl bg-[#1f1a15] px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#342c24] disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e]"
                  >
                    {cameraStatus === "starting" ? (
                      <Loader2
                        className="h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <Camera className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>
                      {cameraStatus === "starting"
                        ? "جاري تشغيل الكاميرا..."
                        : "تشغيل كاميرا البوابة"}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  aria-pressed={pauseAfterScan}
                  onClick={() => setPauseAfterScan((prev) => !prev)}
                  title="إيقاف الكاميرا مؤقتاً بعد كل مسح لمنع القراءة المتكررة حتى تضغط مسح الضيف التالي"
                  className={`inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] ${
                    pauseAfterScan
                      ? "border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100"
                      : "border-[#d8c8ad] bg-[#faf7f2] text-[#4a3f35] hover:bg-[#f2eadc]"
                  }`}
                >
                  {pauseAfterScan ? (
                    <Pause className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5 text-[#9a6f20]" aria-hidden="true" />
                  )}
                  <span>
                    {pauseAfterScan
                      ? "توقف بعد كل مسح ✓"
                      : "مسح مستمر تلقائي"}
                  </span>
                </button>
              </div>

              {cameras.length > 1 && (
                <div className="flex min-w-0 items-center gap-2">
                  <label
                    htmlFor={cameraSelectId}
                    className="shrink-0 text-xs font-bold text-[#6b5e50]"
                  >
                    الكاميرا:
                  </label>
                  <select
                    id={cameraSelectId}
                    value={selectedCameraId}
                    onChange={handleCameraChange}
                    className="min-h-11 min-w-0 max-w-full cursor-pointer rounded-xl border border-[#d8c8ad] bg-[#faf7f2] px-3 py-2 text-xs font-semibold text-[#1f1a15] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e]"
                  >
                    <option value="">الكاميرا الخلفية (تلقائي)</option>
                    {cameras.map((cam) => (
                      <option key={cam.id} value={cam.id}>
                        {cam.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Camera Error Banner */}
            {cameraError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900"
              >
                <div className="flex items-start gap-3">
                  <AlertTriangle
                    className="mt-0.5 h-5 w-5 shrink-0 text-rose-600"
                    aria-hidden="true"
                  />
                  <div className="space-y-3">
                    <p className="font-semibold leading-relaxed">
                      {cameraError}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => handleTabSwitch("upload")}
                        className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-[#1f1a15] shadow-xs ring-1 ring-rose-200 transition hover:bg-rose-100/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e]"
                      >
                        <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>رفع صورة QR</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTabSwitch("manual")}
                        className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-[#1f1a15] shadow-xs ring-1 ring-rose-200 transition hover:bg-rose-100/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e]"
                      >
                        <Keyboard className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>إدخال الكود يدوياً</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Dedicated Scanner Viewport — Keep readerElementId completely empty for html5-qrcode */}
            <div className="relative min-h-[290px] overflow-hidden rounded-2xl border-2 border-dashed border-[#dfd2be] bg-[#161310]">
              <div id={readerElementId} className="w-full" />

              {cameraStatus !== "running" && cameraStatus !== "paused" && (
                <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-[#faf7f2] p-6 text-center">
                  <div className="mb-3 flex h-16 w-16 items-center justify-center rounded-2xl bg-[#b8892e]/12 text-[#9a6f20]">
                    <QrCode className="h-8 w-8" aria-hidden="true" />
                  </div>
                  <p className="text-base font-extrabold text-[#1f1a15]">
                    {cameraStatus === "starting"
                      ? "بانتظار إذن الكاميرا..."
                      : "اضغط «تشغيل كاميرا البوابة» للبدء"}
                  </p>
                  <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-[#6b5e50]">
                    وجّه الكاميرا نحو رمز QR على هاتف الضيف أو بطاقة الدعوة
                    المطبوعة. تتوقف الكاميرا تلقائياً فور قراءة الكود لمنع المسح
                    المتكرر في نفس الثانية.
                  </p>
                </div>
              )}

              {cameraStatus === "paused" && (
                <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#161310]/80 p-6 text-center text-white backdrop-blur-xs">
                  {isCheckingIn ? (
                    <>
                      <Loader2
                        className="mb-3 h-10 w-10 animate-spin text-emerald-400"
                        aria-hidden="true"
                      />
                      <p className="text-base font-extrabold">
                        جاري التحقق من الدعوة...
                      </p>
                    </>
                  ) : (
                    <>
                      <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/40">
                        <CheckCircle2 className="h-8 w-8" aria-hidden="true" />
                      </div>
                      <p className="text-base font-extrabold">
                        {pauseAfterScan
                          ? "تم التقاط الكود — الكاميرا متوقفة مؤقتاً"
                          : "تم المسح — جاري الاستعداد للضيف التالي..."}
                      </p>
                      <p className="mt-1 max-w-xs text-xs text-stone-300">
                        {pauseAfterScan
                          ? "راجع بيانات الضيف ثم اضغط الزر أدناه لمسح الضيف التالي."
                          : "سيتم استئناف الكاميرا تلقائياً بعد لحظات بدون تكرار."}
                      </p>
                      <button
                        type="button"
                        onClick={handleResetForNextGuest}
                        className="mt-4 inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-xl bg-emerald-500 px-6 py-2.5 text-sm font-extrabold text-white shadow-lg transition hover:bg-emerald-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
                      >
                        <Play className="h-4 w-4" aria-hidden="true" />
                        <span>
                          {pauseAfterScan
                            ? "مسح الضيف التالي"
                            : "استئناف المسح الآن"}
                        </span>
                      </button>
                      <p className="mt-2.5 hidden items-center gap-1.5 text-[11px] font-semibold text-stone-300 sm:inline-flex">
                        <span>اضغط</span>
                        <kbd className="rounded border border-white/25 bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-white">
                          Space
                        </kbd>
                        <span>لمسح التالي</span>
                      </p>
                    </>
                  )}
                </div>
              )}

              {cameraStatus === "running" && (
                <div className="pointer-events-none absolute inset-x-3 bottom-3 z-10 flex items-center justify-between rounded-xl bg-black/65 px-3.5 py-2 text-xs font-semibold text-white backdrop-blur-xs">
                  <span className="inline-flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 motion-safe:animate-pulse" />
                    <span>الكاميرا نشطة — وجّه رمز QR داخل الإطار</span>
                  </span>
                  {isCheckingIn && (
                    <span className="inline-flex items-center gap-1.5 text-emerald-300">
                      <Loader2
                        className="h-3.5 w-3.5 animate-spin"
                        aria-hidden="true"
                      />
                      <span>جاري التحقق...</span>
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Tab Panel 2: Image Upload Scanner */}
          <div
            role="tabpanel"
            id={`${baseId}-panel-upload`}
            aria-labelledby={`${baseId}-tab-upload`}
            hidden={activeTab !== "upload"}
            className="mt-5 space-y-4"
          >
            <div
              onDragOver={handleDropZoneDragOver}
              onDragLeave={handleDropZoneDragLeave}
              onDrop={handleDropZoneDrop}
              className={`rounded-2xl border-2 border-dashed p-6 text-center transition sm:p-8 ${
                isDraggingFile
                  ? "border-[#b8892e] bg-[#b8892e]/10"
                  : "border-[#d8c8ad] bg-[#faf7f2] hover:border-[#b8892e]"
              }`}
            >
              <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-white text-[#9a6f20] shadow-xs ring-1 ring-[#e7dfd3]">
                {isDecodingImage ? (
                  <Loader2
                    className="h-7 w-7 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Upload className="h-7 w-7" aria-hidden="true" />
                )}
              </div>

              <p className="text-base font-extrabold text-[#1f1a15]">
                {isDecodingImage
                  ? "جاري تحليل الصورة واستخراج رمز QR..."
                  : "اسحب صورة كارت الدعوة هنا أو اخترها من جهازك"}
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-[#6b5e50]">
                يدعم كروت الدعوة الكاملة (PNG / JPG / WebP) ولقطات شاشة الهاتف —
                فحص متعدد المستويات بدقة عالية.
              </p>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                <label
                  htmlFor={fileInputId}
                  className="inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-xl bg-[#1f1a15] px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#342c24] focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[#b8892e]"
                >
                  <input
                    ref={fileInputRef}
                    id={fileInputId}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleFileInputChange}
                    className="sr-only"
                  />
                  <FileImage className="h-4 w-4" aria-hidden="true" />
                  <span>اختر صورة كارت QR</span>
                </label>
              </div>

              {lastUploadedFileName && !isDecodingImage && (
                <p className="mt-3 text-xs text-[#6b5e50]">
                  آخر ملف تم فحصه:{" "}
                  <span className="font-bold text-[#1f1a15]" dir="ltr">
                    {lastUploadedFileName}
                  </span>
                </p>
              )}
            </div>

            {uploadError && (
              <div
                role="alert"
                className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-900"
              >
                <XCircle
                  className="mt-0.5 h-5 w-5 shrink-0 text-rose-600"
                  aria-hidden="true"
                />
                <div className="space-y-2">
                  <p>{uploadError}</p>
                  <button
                    type="button"
                    onClick={() => handleTabSwitch("manual")}
                    className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-white px-3 py-1 text-xs font-bold text-rose-900 ring-1 ring-rose-200 hover:bg-rose-100/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600"
                  >
                    <Keyboard className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>الانتقال إلى الإدخال اليدوي</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Tab Panel 3: Manual Entry */}
          <div
            role="tabpanel"
            id={`${baseId}-panel-manual`}
            aria-labelledby={`${baseId}-tab-manual`}
            hidden={activeTab !== "manual"}
            className="mt-5"
          >
            <form
              onSubmit={handleManualSubmit}
              noValidate
              className="space-y-4"
            >
              <div className="space-y-2">
                <label
                  htmlFor={manualInputId}
                  className="block text-sm font-bold text-[#1f1a15]"
                >
                  كود الدعوة أو رابط البطاقة
                </label>
                <p id={manualHintId} className="text-xs text-[#6b5e50]">
                  أدخل الكود مثل{" "}
                  <span
                    className="rounded bg-[#faf7f2] px-1.5 py-0.5 font-mono text-[#1f1a15]"
                    dir="ltr"
                  >
                    DW-XXXX-XXXX
                  </span>{" "}
                  أو الصق رابط الدعوة الكامل أو الرمز المدمج{" "}
                  <span
                    className="rounded bg-[#faf7f2] px-1.5 py-0.5 font-mono text-[#1f1a15]"
                    dir="ltr"
                  >
                    DW1:...
                  </span>
                  .
                </p>

                <div className="relative">
                  <input
                    ref={manualInputRef}
                    id={manualInputId}
                    name="payload"
                    type="text"
                    dir="ltr"
                    value={manualInput}
                    onChange={(e) => {
                      setManualInput(e.target.value);
                      if (manualError && e.target.value.trim().length > 0) {
                        setManualError(null);
                      }
                    }}
                    placeholder="DW-XXXX-XXXX"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    enterKeyHint="go"
                    required
                    aria-invalid={manualError ? "true" : "false"}
                    aria-describedby={manualDescribedBy}
                    className={`min-h-12 w-full rounded-xl border bg-white py-3 pr-4 pl-12 text-base font-semibold text-[#1f1a15] placeholder:text-stone-400 focus-visible:outline-2 focus-visible:outline-offset-2 ${
                      manualError
                        ? "border-rose-500 bg-rose-50/40 focus-visible:outline-rose-600"
                        : "border-[#cfc0aa] focus-visible:outline-[#b8892e]"
                    }`}
                  />

                  {manualInput.length > 0 && (
                    <button
                      type="button"
                      aria-label="مسح الكود المدخل"
                      onClick={() => {
                        setManualInput("");
                        setManualError(null);
                        manualInputRef.current?.focus();
                      }}
                      className="absolute top-1/2 left-2 inline-flex h-9 w-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg text-stone-500 transition hover:bg-stone-100 hover:text-stone-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e]"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </div>

                {manualError && (
                  <p
                    id={manualErrorId}
                    role="alert"
                    className="flex items-center gap-1.5 text-xs font-bold text-rose-700"
                  >
                    <AlertTriangle
                      className="h-4 w-4 shrink-0"
                      aria-hidden="true"
                    />
                    <span>{manualError}</span>
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={isCheckingIn}
                  className={`inline-flex min-h-12 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-extrabold text-white shadow-sm transition disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 ${
                    mode === "checkin"
                      ? "bg-emerald-600 hover:bg-emerald-700 focus-visible:outline-emerald-600"
                      : "bg-indigo-600 hover:bg-indigo-700 focus-visible:outline-indigo-600"
                  }`}
                >
                  {isCheckingIn ? (
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>
                    {mode === "checkin"
                      ? "تحقق وتسجيل دخول"
                      : "فحص الدعوة بدون تسجيل"}
                  </span>
                </button>

                {manualInput.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setManualInput("");
                      setManualError(null);
                      manualInputRef.current?.focus();
                    }}
                    className="inline-flex min-h-12 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#d8c8ad] bg-[#faf7f2] px-4 py-3 text-sm font-bold text-[#4a3f35] transition hover:bg-[#f2eadc] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e]"
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    <span>تفريغ</span>
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>

        {/* Live Verification Result Panel (Always mounted assertive live region) */}
        <div className="lg:col-span-6">
          <div
            aria-live="assertive"
            aria-atomic="true"
            className="h-full"
          >
            {networkError ? (
              <div
                key={`err-${resultStamp}`}
                className="flex h-full flex-col justify-between rounded-2xl border-2 border-rose-500 bg-gradient-to-b from-rose-50 to-white p-6 shadow-lg shadow-rose-900/10"
              >
                <div className="space-y-4 text-center">
                  <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-rose-600 text-white shadow-md">
                    <XCircle className="h-11 w-11" aria-hidden="true" />
                  </div>
                  <h3 className="text-xl font-extrabold text-rose-900">
                    تعذر إتمام التحقق
                  </h3>
                  <p className="text-sm font-semibold text-rose-800">
                    {networkError}
                  </p>
                </div>

                <div className="mt-6">
                  <button
                    type="button"
                    onClick={handleResetForNextGuest}
                    className="inline-flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#1f1a15] px-5 py-3 text-sm font-extrabold text-white transition hover:bg-[#342c24] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e]"
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    <span>مسح الضيف التالي</span>
                  </button>
                </div>
              </div>
            ) : result ? (
              <VerificationResultCard
                key={`res-${resultStamp}`}
                result={result}
                activeEvent={activeEvent}
                crossEventMismatch={crossEventMismatch}
                isConfirmingEntry={isConfirmingEntry}
                showSpaceHint={
                  activeTab === "camera" &&
                  cameraStatus === "paused" &&
                  !isCheckingIn
                }
                onConfirmEntry={handleConfirmVerifiedGuest}
                onReset={handleResetForNextGuest}
              />
            ) : (
              <div className="flex h-full min-h-[340px] flex-col items-center justify-center rounded-2xl border border-[#e7dfd3] bg-white p-8 text-center shadow-sm">
                <div className="mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-[#faf7f2] text-[#b8892e] ring-1 ring-[#e7dfd3]">
                  <ShieldCheck className="h-10 w-10" aria-hidden="true" />
                </div>
                <h3 className="text-lg font-extrabold text-[#1f1a15]">
                  بانتظار مسح بطاقة الضيف
                </h3>
                <p className="mt-2 max-w-sm text-sm leading-relaxed text-[#6b5e50]">
                  بمجرد مسح رمز QR عبر الكاميرا أو رفع صورة البطاقة أو إدخال
                  الكود، ستظهر هنا نتيجة التحقق بعلامة{" "}
                  <span className="font-extrabold text-emerald-700">✓</span>{" "}
                  ومكان الكرسي وبيانات الضيف فوراً.
                </p>
                <div className="mt-6 grid w-full max-w-sm grid-cols-3 gap-2 text-xs font-bold">
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-2.5 text-emerald-800">
                    ✓ دخول معتمد
                  </div>
                  <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-2.5 text-amber-800">
                    ! مسح مكرر
                  </div>
                  <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-2.5 text-rose-800">
                    ✕ غير صالح
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Live Recent Scans Feed */}
      <section
        aria-labelledby={`${baseId}-recent-heading`}
        className="rounded-2xl border border-[#e7dfd3] bg-white p-4 shadow-sm sm:p-5"
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#faf7f2] text-[#9a6f20] ring-1 ring-[#e7dfd3]">
              <Clock className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h3
                id={`${baseId}-recent-heading`}
                className="text-base font-extrabold text-[#1f1a15]"
              >
                سجل المسح المباشر (آخر 12 عملية)
              </h3>
              <p className="text-xs text-[#6b5e50]">
                {activeEvent
                  ? `عمليات البوابة لمناسبة ${formatEventTitle(activeEvent)}`
                  : "أحدث عمليات التحقق عبر جميع المناسبات"}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isLoadingScans}
            onClick={() => void fetchRecentScans(activeEvent?.id)}
            className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-[#e7dfd3] bg-[#faf7f2] px-3.5 py-2 text-xs font-bold text-[#4a3f35] transition hover:bg-[#f2eadc] disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e]"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoadingScans ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>تحديث السجل</span>
          </button>
        </div>

        {recentScans.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#e7dfd3] bg-[#faf7f2] px-4 py-8 text-center text-sm text-[#6b5e50]">
            لا توجد عمليات مسح مسجلة حتى الآن. ستظهر هنا فور مسح أول بطاقة ضيف.
          </div>
        ) : (
          <ul className="divide-y divide-[#efe8dd]" role="list">
            {recentScans.map((item) => {
              const badge = getOutcomeBadge(item.outcome);
              return (
                <li
                  key={item.id}
                  className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-extrabold ${badge.classes}`}
                    >
                      {item.outcome === "verified_entry" && (
                        <CheckCircle2
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                      )}
                      {item.outcome === "already_checked_in" && (
                        <AlertTriangle
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                      )}
                      {item.outcome === "invalid_signature" && (
                        <ShieldX className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {item.outcome === "undo_checkin" && (
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>{badge.label}</span>
                    </span>

                    <span className="text-sm font-extrabold text-[#1f1a15]">
                      {item.guestName}
                    </span>

                    <span className="inline-flex items-center gap-1 rounded-lg bg-[#faf7f2] px-2 py-0.5 text-xs font-semibold text-[#5a4e42] ring-1 ring-[#eadfce]">
                      <MapPin
                        className="h-3 w-3 text-[#b8892e]"
                        aria-hidden="true"
                      />
                      <span>{item.seatLocation}</span>
                    </span>

                    <span
                      dir="ltr"
                      className="rounded-md bg-stone-100 px-2 py-0.5 font-mono text-xs font-bold text-stone-700"
                    >
                      {item.code}
                    </span>
                  </div>

                  <div className="flex min-w-0 items-center justify-between gap-3 text-xs text-[#6b5e50] sm:justify-end">
                    <span className="min-w-0 truncate">{item.note}</span>
                    <time
                      dateTime={item.timestamp}
                      suppressHydrationWarning
                      className="shrink-0 font-semibold text-[#4a3f35]"
                    >
                      {formatShortArabicTime(item.timestamp)}
                    </time>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

interface VerificationResultCardProps {
  result: CheckInResult;
  activeEvent?: EventWithStats | null;
  crossEventMismatch: boolean;
  isConfirmingEntry: boolean;
  showSpaceHint?: boolean;
  onConfirmEntry: () => void;
  onReset: () => void;
}

function VerificationResultCard({
  result,
  activeEvent,
  crossEventMismatch,
  isConfirmingEntry,
  showSpaceHint = false,
  onConfirmEntry,
  onReset,
}: VerificationResultCardProps) {
  const { status, guest, event } = result;
  const seatDisplay = guest
    ? formatSeatDisplay(guest.tableNumber, guest.seatNumber, guest.seatLocation)
    : "";
  const occasionLabel = formatEventTitle(event);

  const isSuccess = status === "SUCCESS_CHECKED_IN";
  const isDuplicate = status === "ALREADY_CHECKED_IN";
  const isVerifiedPending = status === "VERIFIED_NOT_CHECKED_IN";
  const isInvalidSig = status === "INVALID_SIGNATURE";

  const containerStyle = isSuccess
    ? "border-emerald-500 bg-gradient-to-b from-emerald-50 via-emerald-50/40 to-white shadow-emerald-900/10"
    : isDuplicate
      ? "border-amber-500 bg-gradient-to-b from-amber-50 via-amber-50/40 to-white shadow-amber-900/10"
      : isVerifiedPending
        ? "border-indigo-500 bg-gradient-to-b from-indigo-50 via-indigo-50/35 to-white shadow-indigo-900/10"
        : "border-rose-500 bg-gradient-to-b from-rose-50 via-rose-50/40 to-white shadow-rose-900/10";

  const passHref =
    guest && status !== "INVALID_SIGNATURE"
      ? `/pass/${encodeURIComponent(guest.code)}${
          guest.signature ? `?sig=${encodeURIComponent(guest.signature)}` : ""
        }`
      : null;

  return (
    <div
      className={`flex h-full flex-col justify-between rounded-2xl border-2 p-5 shadow-lg sm:p-6 ${containerStyle}`}
    >
      <div className="space-y-5">
        {/* Hero Icon + Headline */}
        <div className="flex flex-col items-center text-center">
          {isSuccess && (
            <>
              <div className="relative mb-3 flex h-24 w-24 items-center justify-center rounded-full bg-emerald-600 text-white shadow-lg shadow-emerald-600/30">
                <span
                  aria-hidden="true"
                  className="absolute inset-0 rounded-full ring-4 ring-emerald-400/50 motion-safe:animate-ping"
                />
                <CheckCircle2
                  className="relative h-14 w-14 stroke-[2.5]"
                  aria-hidden="true"
                />
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-700 px-3.5 py-1 text-xs font-extrabold text-white shadow-xs">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>صاحب الـ QR معتمد ومطابق</span>
              </span>
              <h3 className="mt-2.5 text-2xl font-black text-emerald-950">
                تم التحقق والدخول بنجاح ✓
              </h3>
            </>
          )}

          {isDuplicate && (
            <>
              <div className="mb-3 flex h-22 w-22 items-center justify-center rounded-full bg-amber-500 text-white shadow-lg shadow-amber-500/30">
                <AlertTriangle
                  className="h-12 w-12 stroke-[2.3]"
                  aria-hidden="true"
                />
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-700 px-3.5 py-1 text-xs font-extrabold text-white">
                <ShieldX className="h-3.5 w-3.5" aria-hidden="true" />
                <span>حماية ضد تكرار الدخول أو لقطة الشاشة</span>
              </span>
              <h3 className="mt-2.5 text-xl font-black text-amber-950 sm:text-2xl">
                تنبيه: تم تسجيل دخول هذا الضيف مسبقاً!
              </h3>
              <p className="mt-1 text-xs font-bold text-amber-900">
                تم الدخول الأصلي في:{" "}
                <time
                  dateTime={result.previousCheckInAt ?? guest?.checkedInAt ?? ""}
                  suppressHydrationWarning
                  className="underline decoration-amber-400 underline-offset-2"
                >
                  {formatArabicDateTime(
                    result.previousCheckInAt ?? guest?.checkedInAt,
                  )}
                </time>
                {guest ? ` • عدد محاولات المسح: ${guest.scanCount}` : ""}
              </p>
            </>
          )}

          {isVerifiedPending && (
            <>
              <div className="mb-3 flex h-22 w-22 items-center justify-center rounded-full bg-indigo-600 text-white shadow-lg shadow-indigo-600/30">
                <BadgeCheck
                  className="h-12 w-12 stroke-[2.2]"
                  aria-hidden="true"
                />
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-700 px-3.5 py-1 text-xs font-extrabold text-white">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>وضع الفحص فقط — لم يُسجّل الدخول بعد</span>
              </span>
              <h3 className="mt-2.5 text-xl font-black text-indigo-950 sm:text-2xl">
                دعوة أصلية صالحة ✓ — لم يسجل الدخول بعد
              </h3>
            </>
          )}

          {!isSuccess && !isDuplicate && !isVerifiedPending && (
            <>
              <div className="mb-3 flex h-22 w-22 items-center justify-center rounded-full bg-rose-600 text-white shadow-lg shadow-rose-600/30">
                {isInvalidSig ? (
                  <ShieldX
                    className="h-12 w-12 stroke-[2.2]"
                    aria-hidden="true"
                  />
                ) : (
                  <XCircle
                    className="h-12 w-12 stroke-[2.2]"
                    aria-hidden="true"
                  />
                )}
              </div>
              <h3 className="mt-1 text-xl font-black text-rose-950 sm:text-2xl">
                {isInvalidSig
                  ? "تحذير أمني: توقيع QR غير صالح!"
                  : "الدعوة غير موجودة أو الكود غير مسجل"}
              </h3>
              <p className="mt-2 max-w-md text-sm font-bold text-rose-800">
                {result.message}
              </p>
            </>
          )}
        </div>

        {/* Cross-event Notice */}
        {crossEventMismatch && event && activeEvent && (
          <div className="rounded-xl border border-amber-300 bg-amber-100/80 px-4 py-3 text-xs font-bold text-amber-950">
            ملاحظة: هذه الدعوة تابعة لمناسبة أخرى (
            <span>{occasionLabel}</span> — <span>{event.hallName}</span>) وليست
            لمناسبة «{formatEventTitle(activeEvent)}» المحددة حالياً.
          </div>
        )}

        {/* Huge Readable Guest & Seat Detail Cards */}
        {guest && status !== "INVALID_SIGNATURE" && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-black/8 bg-white p-3.5 shadow-xs sm:col-span-2">
              <p className="text-xs font-bold text-[#6b5e50]">اسم الضيف</p>
              <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xl font-black text-[#1f1a15] sm:text-2xl">
                  {guest.guestName}
                </p>
                {guest.category && (
                  <span className="rounded-full bg-[#faf7f2] px-3 py-1 text-xs font-extrabold text-[#9a6f20] ring-1 ring-[#e2d4bc]">
                    {guest.category}
                  </span>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-emerald-200/80 bg-white p-3.5 shadow-xs sm:col-span-2">
              <p className="flex items-center gap-1.5 text-xs font-bold text-[#6b5e50]">
                <MapPin
                  className="h-3.5 w-3.5 text-[#b8892e]"
                  aria-hidden="true"
                />
                <span>مكان الكرسي</span>
              </p>
              <p className="mt-1 text-lg font-black text-[#1f1a15] sm:text-xl">
                {seatDisplay}
              </p>
            </div>

            {event && (
              <>
                <div className="rounded-xl border border-black/8 bg-white p-3.5 shadow-xs">
                  <p className="text-xs font-bold text-[#6b5e50]">المناسبة</p>
                  <p className="mt-1 text-sm font-extrabold text-[#1f1a15]">
                    {occasionLabel}
                  </p>
                </div>

                <div className="rounded-xl border border-black/8 bg-white p-3.5 shadow-xs">
                  <p className="flex items-center gap-1 text-xs font-bold text-[#6b5e50]">
                    <Building2
                      className="h-3.5 w-3.5 text-[#b8892e]"
                      aria-hidden="true"
                    />
                    <span>اسم القاعة</span>
                  </p>
                  <p className="mt-1 text-sm font-extrabold text-[#1f1a15]">
                    {event.hallName}
                  </p>
                </div>
              </>
            )}

            <div className="rounded-xl border border-black/8 bg-white p-3.5 shadow-xs">
              <p className="flex items-center gap-1 text-xs font-bold text-[#6b5e50]">
                <Clock
                  className="h-3.5 w-3.5 text-[#b8892e]"
                  aria-hidden="true"
                />
                <span>
                  {isDuplicate ? "وقت الدخول الأول" : "وقت تسجيل الدخول"}
                </span>
              </p>
              <p className="mt-1 text-sm font-extrabold text-[#1f1a15]">
                {result.previousCheckInAt ||
                result.checkedInAt ||
                guest.checkedInAt ? (
                  <time
                    dateTime={
                      result.previousCheckInAt ??
                      result.checkedInAt ??
                      guest.checkedInAt ??
                      ""
                    }
                    suppressHydrationWarning
                  >
                    {formatArabicDateTime(
                      result.previousCheckInAt ??
                        result.checkedInAt ??
                        guest.checkedInAt,
                    )}
                  </time>
                ) : (
                  "لم يسجل الدخول بعد"
                )}
              </p>
            </div>

            <div className="rounded-xl border border-black/8 bg-white p-3.5 shadow-xs">
              <p className="flex items-center gap-1 text-xs font-bold text-[#6b5e50]">
                <Ticket
                  className="h-3.5 w-3.5 text-[#b8892e]"
                  aria-hidden="true"
                />
                <span>كود الدعوة</span>
              </p>
              <p
                dir="ltr"
                className="mt-1 text-right font-mono text-sm font-extrabold text-[#1f1a15]"
              >
                {guest.code}
              </p>
            </div>
          </div>
        )}

        {/* Extra code note for INVALID_SIGNATURE */}
        {isInvalidSig && guest && (
          <div className="rounded-xl border border-rose-200 bg-white/90 p-3.5 text-center text-xs font-bold text-rose-900">
            الكود المستخدم في المحاولة:{" "}
            <span dir="ltr" className="font-mono">
              {guest.code}
            </span>{" "}
            — لم يتم السماح بالدخول لأن التوقيع الرقمي غير مطابق.
          </div>
        )}
      </div>

      {/* Bottom Action Bar */}
      <div className="mt-6 space-y-2.5">
        {isVerifiedPending && (
          <button
            type="button"
            disabled={isConfirmingEntry}
            onClick={onConfirmEntry}
            className="inline-flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-base font-extrabold text-white shadow-md shadow-emerald-600/20 transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
          >
            {isConfirmingEntry ? (
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
            )}
            <span>تأكيد دخول الضيف الآن ✓</span>
          </button>
        )}

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={onReset}
            className="inline-flex min-h-12 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#1f1a15] px-5 py-3 text-sm font-extrabold text-white transition hover:bg-[#342c24] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e]"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            <span>مسح الضيف التالي</span>
            {showSpaceHint && (
              <kbd className="hidden rounded border border-white/25 bg-white/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-stone-200 sm:inline">
                Space
              </kbd>
            )}
          </button>

          {passHref && (
            <Link
              href={passHref}
              className="inline-flex min-h-12 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#d8c8ad] bg-white px-4 py-3 text-xs font-bold text-[#1f1a15] transition hover:bg-[#faf7f2] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e]"
            >
              <span>بطاقة الضيف</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

export function GateScanPageClient({
  initialEvents,
}: {
  initialEvents: EventWithStats[];
}) {
  const selectId = useId();
  const [events, setEvents] = useState<EventWithStats[]>(initialEvents);
  const [selectedEventId, setSelectedEventId] = useState<string>(
    initialEvents[0]?.id ?? "",
  );
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

  const activeEvent =
    events.find((item) => item.id === selectedEventId) ?? null;

  const refreshEvents = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const response = await fetch("/api/events", { cache: "no-store" });
      const json = (await response.json()) as ApiResponse<EventWithStats[]>;
      if (response.ok && json.ok) {
        setEvents(json.data);
      }
    } catch {
      // Keep existing event list on transient network error
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  return (
    <div className="min-h-screen bg-[#faf7f2] text-[#1f1a15]">
      <header className="sticky top-0 z-20 border-b border-[#e7dfd3] bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#1f1a15] text-[#e8c67a] shadow-xs">
              <QrCode className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-base font-black text-[#1f1a15] sm:text-lg">
                بوابة المسح والدخول — دعوتي QR
              </h1>
              <p className="text-xs text-[#6b5e50]">
                شاشة موظفي الاستقبال للتحقق الفوري عند مدخل القاعة
              </p>
            </div>
          </div>

          <nav
            aria-label="التنقل الرئيسي للبوابة"
            className="flex w-full flex-wrap items-center justify-between gap-2.5 sm:w-auto sm:justify-end"
          >
            {events.length > 0 && (
              <div className="flex min-w-0 flex-1 items-center gap-2 sm:flex-initial">
                <label
                  htmlFor={selectId}
                  className="shrink-0 text-xs font-bold text-[#6b5e50]"
                >
                  المناسبة:
                </label>
                <select
                  id={selectId}
                  value={selectedEventId}
                  onChange={(e) => setSelectedEventId(e.target.value)}
                  className="min-h-11 min-w-0 flex-1 cursor-pointer rounded-xl border border-[#d8c8ad] bg-[#faf7f2] px-3 py-2 text-xs font-bold text-[#1f1a15] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] sm:max-w-[280px] sm:flex-initial sm:text-sm"
                >
                  {events.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {formatEventTitle(ev)} ({ev.stats.checkedInCount}/
                      {ev.stats.totalGuests})
                    </option>
                  ))}
                  <option value="">جميع المناسبات</option>
                </select>
              </div>
            )}

            <Link
              href="/"
              className="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#d8c8ad] bg-white px-3.5 py-2 text-xs font-bold text-[#1f1a15] transition hover:border-[#b8892e] hover:bg-[#faf7f2] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e] sm:px-4 sm:text-sm"
            >
              <ArrowRight className="h-4 w-4 text-[#9a6f20]" aria-hidden="true" />
              <span>لوحة التحكم</span>
            </Link>
          </nav>
        </div>

        {/* Live Attendance Strip for Selected Event */}
        {activeEvent && (
          <div className="border-t border-[#f0e9de] bg-[#faf7f2]/80">
            <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-2 text-xs sm:px-6">
              <div className="flex flex-wrap items-center gap-3 font-bold text-[#4a3f35]">
                <span className="inline-flex items-center gap-1.5">
                  <Building2
                    className="h-3.5 w-3.5 text-[#b8892e]"
                    aria-hidden="true"
                  />
                  <span>{activeEvent.hallName}</span>
                </span>
                <span className="inline-flex items-center gap-1 text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>تم الدخول: {activeEvent.stats.checkedInCount}</span>
                </span>
                <span className="inline-flex items-center gap-1 text-[#6b5e50]">
                  <Users className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>الإجمالي: {activeEvent.stats.totalGuests}</span>
                </span>
              </div>

              <div className="flex items-center gap-2.5">
                <div className="h-2 w-28 overflow-hidden rounded-full bg-[#e6dccb]">
                  <div
                    className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                    style={{
                      width: `${Math.min(100, Math.max(0, activeEvent.stats.attendanceRate))}%`,
                    }}
                  />
                </div>
                <span className="font-extrabold text-emerald-800">
                  {activeEvent.stats.attendanceRate}%
                </span>
                {isRefreshing && (
                  <Loader2
                    className="h-3.5 w-3.5 animate-spin text-[#9a6f20]"
                    aria-hidden="true"
                  />
                )}
              </div>
            </div>
          </div>
        )}
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <GateScanner
          activeEvent={activeEvent}
          onGuestCheckedIn={() => void refreshEvents()}
        />
      </main>
    </div>
  );
}
