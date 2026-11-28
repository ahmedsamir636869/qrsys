import JSZip from "jszip";
import QRCode from "qrcode";

import { buildGuestPassUrl, formatSeatDisplay } from "./qr-payload";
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
} from "./types";

export interface RenderCardOptions {
  event: Pick<
    EventRecord,
    | "eventType"
    | "groomName"
    | "brideName"
    | "eventTitle"
    | "hallName"
    | "eventDate"
    | "eventTime"
    | "welcomeNote"
  >;
  guest: {
    guestName: string;
    seatLocation: string;
    tableNumber?: string;
    seatNumber?: string;
    code: string;
    signature?: string;
    checkedIn?: boolean;
    checkedInAt?: string | null;
    category?: string;
  };
  design: DesignConfig;
  qrValue: string;
  isPreviewDraft?: boolean;
  showCheckedInStamp?: boolean;
}

export function getCardDimensions(aspect: CardAspect): { width: number; height: number } {
  switch (aspect) {
    case "square":
      return { width: 1080, height: 1080 };
    case "badge":
      return { width: 1080, height: 1320 };
    case "invitation":
    default:
      return { width: 1080, height: 1560 };
  }
}

export function isQrFinderModule(row: number, col: number, matrixSize: number): boolean {
  const topLeft = row < 7 && col < 7;
  const topRight = row < 7 && col >= matrixSize - 7;
  const bottomLeft = row >= matrixSize - 7 && col < 7;
  return topLeft || topRight || bottomLeft;
}

export function getQrEmblemMaxDiameter(qrMatrixPixelSize: number): number {
  return qrMatrixPixelSize * 0.168;
}

export function resolveGuestSeatLabel(guest: {
  seatLocation: string;
  tableNumber?: string;
  seatNumber?: string;
}): string {
  const loc = guest.seatLocation.trim();
  const table = guest.tableNumber?.trim() ?? "";
  const seat = guest.seatNumber?.trim() ?? "";
  if (!loc && !table && !seat) {
    return "";
  }
  return formatSeatDisplay(table, seat, loc);
}

function parseHexRgb(hex: string): { r: number; g: number; b: number } {
  const cleaned = hex.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    return {
      r: parseInt(cleaned[0] + cleaned[0], 16),
      g: parseInt(cleaned[1] + cleaned[1], 16),
      b: parseInt(cleaned[2] + cleaned[2], 16),
    };
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return {
      r: parseInt(cleaned.slice(0, 2), 16),
      g: parseInt(cleaned.slice(2, 4), 16),
      b: parseInt(cleaned.slice(4, 6), 16),
    };
  }
  return { r: 31, g: 26, b: 21 };
}

function hexToRgba(hex: string, alpha: number): string {
  const { r, g, b } = parseHexRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function isDarkColor(hex: string): boolean {
  const { r, g, b } = parseHexRgb(hex);
  const perceived = (r * 299 + g * 587 + b * 114) / 1000;
  return perceived < 130;
}

function resolveCanvasFontFamily(fontFamily: CardFontFamily): string {
  const map: Record<CardFontFamily, { cssVar: string; fallback: string }> = {
    amiri: { cssVar: "--font-amiri", fallback: '"Amiri", Georgia, serif' },
    cairo: { cssVar: "--font-cairo", fallback: '"Cairo", system-ui, sans-serif' },
    tajawal: { cssVar: "--font-tajawal", fallback: '"Tajawal", system-ui, sans-serif' },
    "aref-ruqaa": {
      cssVar: "--font-aref-ruqaa",
      fallback: '"Aref Ruqaa", "Amiri", serif',
    },
  };
  const entry = map[fontFamily] ?? map.cairo;

  if (typeof window !== "undefined" && typeof document !== "undefined") {
    try {
      const computed = window
        .getComputedStyle(document.documentElement)
        .getPropertyValue(entry.cssVar)
        .trim();
      if (computed) {
        return `${computed}, ${entry.fallback}`;
      }
    } catch {
      // Fall back to standard family name
    }
  }
  return entry.fallback;
}

function resolveBodyFontFamily(): string {
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    try {
      const computed = window
        .getComputedStyle(document.documentElement)
        .getPropertyValue("--font-cairo")
        .trim();
      if (computed) {
        return `${computed}, "Cairo", system-ui, sans-serif`;
      }
    } catch {
      // Fallback
    }
  }
  return '"Cairo", system-ui, sans-serif';
}

async function ensureFontsLoaded(displayFont: string, bodyFont: string): Promise<void> {
  if (typeof document === "undefined" || !("fonts" in document) || !document.fonts) {
    return;
  }
  try {
    await document.fonts.ready;
    await Promise.allSettled([
      document.fonts.load(`700 48px ${displayFont}`),
      document.fonts.load(`400 28px ${displayFont}`),
      document.fonts.load(`700 32px ${bodyFont}`),
      document.fonts.load(`400 24px ${bodyFont}`),
    ]);
  } catch {
    // Font loading is best-effort
  }
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function formatDateLabel(eventDate: string, eventTime: string): string {
  const trimmedDate = eventDate.trim();
  const trimmedTime = eventTime.trim();

  let datePart = trimmedDate;
  const isoMatch = trimmedDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    const parsed = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
    if (!Number.isNaN(parsed.getTime())) {
      try {
        datePart = new Intl.DateTimeFormat("ar-EG", {
          day: "numeric",
          month: "long",
          year: "numeric",
          timeZone: "UTC",
        }).format(parsed);
      } catch {
        datePart = trimmedDate;
      }
    }
  }

  let timePart = trimmedTime;
  const timeMatch = trimmedTime.match(/^(\d{1,2}):(\d{2})$/);
  if (timeMatch) {
    const h = Number(timeMatch[1]);
    const m = timeMatch[2];
    if (h >= 0 && h <= 23) {
      const period = h >= 12 ? "مساءً" : "صباحاً";
      const h12 = h % 12 === 0 ? 12 : h % 12;
      timePart = `${h12}:${m} ${period}`;
    }
  }

  return [datePart, timePart].filter(Boolean).join("  •  ");
}

function formatHallLabel(hallName: string): string {
  const trimmed = hallName.trim();
  if (!trimmed) {
    return "";
  }
  if (/^(قاعة|قاعه|فندق|دار|نادي|فيلا|منتجع|مسرح|حديقة|فلة)/i.test(trimmed)) {
    return trimmed;
  }
  return `قاعة ${trimmed}`;
}

function formatShortTime(iso: string | null | undefined): string {
  if (!iso) {
    return "";
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return "";
  }
  try {
    return new Intl.DateTimeFormat("ar-EG", {
      hour: "numeric",
      minute: "2-digit",
    }).format(d);
  } catch {
    return "";
  }
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const normalized = text.trim().replace(/\s+/g, " ");
  if (!normalized) {
    return [];
  }

  const words = normalized.split(" ");
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else if (!current) {
      // Single long token — trim cleanly with ellipsis if needed
      let sliced = word;
      while (sliced.length > 1 && ctx.measureText(`${sliced}…`).width > maxWidth) {
        sliced = sliced.slice(0, -1);
      }
      lines.push(sliced.length < word.length ? `${sliced}…` : sliced);
    } else {
      lines.push(current);
      current = word;
    }

    if (lines.length === maxLines) {
      break;
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  } else if (current && lines.length === maxLines) {
    // Ensure last line fits within maxWidth with ellipsis if words remain
    let last = lines[maxLines - 1];
    if (ctx.measureText(last).width > maxWidth || normalized !== lines.join(" ")) {
      while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
        last = last.slice(0, -1);
      }
      if (!last.endsWith("…") && normalized !== lines.join(" ")) {
        last = `${last.trim()}…`;
      }
      lines[maxLines - 1] = last;
    }
  }

  return lines.slice(0, maxLines);
}

function fitFontSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  weight: string,
  fontFamily: string,
  maxSize: number,
  minSize: number,
  maxWidth: number,
): number {
  let size = maxSize;
  while (size > minSize) {
    ctx.font = `${weight} ${size}px ${fontFamily}`;
    if (ctx.measureText(text).width <= maxWidth) {
      return size;
    }
    size -= 2;
  }
  return minSize;
}

function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
): void {
  ctx.beginPath();
  for (let i = 0; i < 8; i += 1) {
    const angle = (i * Math.PI) / 4 - Math.PI / 2;
    const r = i % 2 === 0 ? outerR : innerR;
    const px = cx + Math.cos(angle) * r;
    const py = cy + Math.sin(angle) * r;
    if (i === 0) {
      ctx.moveTo(px, py);
    } else {
      ctx.lineTo(px, py);
    }
  }
  ctx.closePath();
}

function drawBotanicalSprig(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  scale: number,
  rotationRad: number,
  color: string,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotationRad);
  ctx.scale(scale, scale);

  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.2;
  ctx.lineCap = "round";

  // Graceful curved stem
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(38, -28, 96, -12);
  ctx.stroke();

  // Pairs of slender leaves along the stem
  const leaves: Array<{ lx: number; ly: number; angle: number; rx: number; ry: number }> = [
    { lx: 22, ly: -15, angle: -0.9, rx: 14, ry: 5.5 },
    { lx: 30, ly: -10, angle: 0.55, rx: 13, ry: 5 },
    { lx: 50, ly: -20, angle: -0.75, rx: 15, ry: 5.5 },
    { lx: 58, ly: -13, angle: 0.65, rx: 14, ry: 5 },
    { lx: 78, ly: -17, angle: -0.5, rx: 13, ry: 5 },
    { lx: 96, ly: -12, angle: 0.12, rx: 14, ry: 5 },
  ];

  for (const leaf of leaves) {
    ctx.save();
    ctx.translate(leaf.lx, leaf.ly);
    ctx.rotate(leaf.angle);
    ctx.beginPath();
    ctx.ellipse(leaf.rx * 0.65, 0, leaf.rx, leaf.ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  ctx.restore();
}

function drawTemplateAtmosphere(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  templateId: TemplateId,
  design: DesignConfig,
): void {
  // Base background
  ctx.fillStyle = design.backgroundColor;
  ctx.fillRect(0, 0, width, height);

  const darkBg = isDarkColor(design.backgroundColor);

  // Subtle ambient vignette / glow tailored per template
  if (templateId === "royal-gold") {
    const topGlow = ctx.createRadialGradient(
      width / 2,
      height * 0.14,
      30,
      width / 2,
      height * 0.25,
      width * 0.72,
    );
    topGlow.addColorStop(0, hexToRgba(design.accentColor, darkBg ? 0.18 : 0.11));
    topGlow.addColorStop(1, hexToRgba(design.accentColor, 0));
    ctx.fillStyle = topGlow;
    ctx.fillRect(0, 0, width, height);

    // Subtle royal diamond lattice watermark
    ctx.save();
    ctx.strokeStyle = hexToRgba(design.accentColor, darkBg ? 0.08 : 0.05);
    ctx.lineWidth = 1;
    const step = 92;
    for (let y = 72; y < height - 72; y += step) {
      for (let x = 72; x < width - 72; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, y - 16);
        ctx.lineTo(x + 16, y);
        ctx.lineTo(x, y + 16);
        ctx.lineTo(x - 16, y);
        ctx.closePath();
        ctx.stroke();
      }
    }
    ctx.restore();
  } else if (templateId === "midnight-gala") {
    const halo = ctx.createRadialGradient(
      width / 2,
      height * 0.18,
      20,
      width / 2,
      height * 0.22,
      width * 0.68,
    );
    halo.addColorStop(0, hexToRgba(design.accentColor, 0.22));
    halo.addColorStop(0.55, hexToRgba(design.accentColor, 0.06));
    halo.addColorStop(1, hexToRgba(design.accentColor, 0));
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, width, height);

    const bottomHalo = ctx.createRadialGradient(
      width / 2,
      height * 0.92,
      20,
      width / 2,
      height * 0.92,
      width * 0.55,
    );
    bottomHalo.addColorStop(0, hexToRgba(design.accentColor, 0.14));
    bottomHalo.addColorStop(1, hexToRgba(design.accentColor, 0));
    ctx.fillStyle = bottomHalo;
    ctx.fillRect(0, 0, width, height);

    // Perimeter starlight sparkles (strictly outside center text/QR region)
    const stars: Array<[number, number, number, number]> = [
      [115, 130, 8, 0.55],
      [965, 138, 7, 0.5],
      [152, 238, 4.5, 0.35],
      [924, 245, 5, 0.4],
      [96, 510, 5.5, 0.38],
      [984, 525, 5, 0.38],
      [112, height - 135, 7, 0.45],
      [968, height - 135, 7, 0.45],
      [215, 108, 4, 0.32],
      [865, 108, 4, 0.32],
    ];
    ctx.save();
    for (const [sx, sy, sr, alpha] of stars) {
      ctx.fillStyle = hexToRgba(design.accentColor, alpha);
      drawFourPointStar(ctx, sx, sy, sr, sr * 0.32);
      ctx.fill();
    }
    ctx.restore();
  } else if (templateId === "emerald-botanical") {
    const wash = ctx.createRadialGradient(
      width / 2,
      height * 0.22,
      40,
      width / 2,
      height * 0.35,
      width * 0.78,
    );
    wash.addColorStop(0, hexToRgba(design.accentColor, 0.09));
    wash.addColorStop(1, hexToRgba(design.accentColor, 0));
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, width, height);

    // Corner botanical olive sprigs
    const leafColor = hexToRgba(design.accentColor, 0.2);
    drawBotanicalSprig(ctx, 64, 128, 1.15, -0.35, leafColor);
    drawBotanicalSprig(ctx, width - 64, 128, 1.15, Math.PI + 0.35, leafColor);
    drawBotanicalSprig(ctx, 64, height - 110, 1.05, 0.32, leafColor);
    drawBotanicalSprig(ctx, width - 64, height - 110, 1.05, Math.PI - 0.32, leafColor);
  } else if (templateId === "blush-rose") {
    // Romantic soft watercolor blush clouds at corners
    const topRightGlow = ctx.createRadialGradient(
      width * 0.86,
      height * 0.08,
      20,
      width * 0.86,
      height * 0.08,
      360,
    );
    topRightGlow.addColorStop(0, hexToRgba(design.accentColor, 0.16));
    topRightGlow.addColorStop(1, hexToRgba(design.accentColor, 0));
    ctx.fillStyle = topRightGlow;
    ctx.fillRect(0, 0, width, height);

    const bottomLeftGlow = ctx.createRadialGradient(
      width * 0.14,
      height * 0.92,
      20,
      width * 0.14,
      height * 0.92,
      360,
    );
    bottomLeftGlow.addColorStop(0, hexToRgba(design.accentColor, 0.14));
    bottomLeftGlow.addColorStop(1, hexToRgba(design.accentColor, 0));
    ctx.fillStyle = bottomLeftGlow;
    ctx.fillRect(0, 0, width, height);

    const petalColor = hexToRgba(design.accentColor, 0.18);
    drawBotanicalSprig(ctx, 72, 134, 1.05, -0.45, petalColor);
    drawBotanicalSprig(ctx, width - 72, 134, 1.05, Math.PI + 0.45, petalColor);
  } else if (templateId === "minimal-chic") {
    // Architectural corner registration ticks
    ctx.save();
    ctx.strokeStyle = hexToRgba(design.accentColor, 0.18);
    ctx.lineWidth = 1.5;
    const m = 24;
    const len = 26;
    const corners: Array<[number, number, number, number]> = [
      [m, m, 1, 1],
      [width - m, m, -1, 1],
      [m, height - m, 1, -1],
      [width - m, height - m, -1, -1],
    ];
    for (const [cx, cy, dx, dy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx, cy + dy * len);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx + dx * len, cy);
      ctx.stroke();
    }
    ctx.restore();
  } else if (templateId === "festive-party") {
    // Festive violet-to-gold spotlight + perimeter confetti sparkles
    const spot = ctx.createRadialGradient(
      width / 2,
      height * 0.15,
      30,
      width / 2,
      height * 0.25,
      width * 0.72,
    );
    spot.addColorStop(0, hexToRgba(design.accentColor, 0.24));
    spot.addColorStop(0.6, hexToRgba(design.accentColor, 0.06));
    spot.addColorStop(1, hexToRgba(design.accentColor, 0));
    ctx.fillStyle = spot;
    ctx.fillRect(0, 0, width, height);

    const confetti: Array<{
      x: number;
      y: number;
      type: "star" | "dot" | "diamond" | "ribbon";
      size: number;
      alpha: number;
      rot: number;
    }> = [
      { x: 112, y: 112, type: "star", size: 11, alpha: 0.7, rot: 0 },
      { x: 968, y: 118, type: "star", size: 10, alpha: 0.65, rot: 0.2 },
      { x: 185, y: 92, type: "diamond", size: 7, alpha: 0.5, rot: 0.3 },
      { x: 895, y: 94, type: "diamond", size: 7, alpha: 0.5, rot: -0.3 },
      { x: 98, y: 260, type: "ribbon", size: 18, alpha: 0.45, rot: 0.6 },
      { x: 982, y: 265, type: "ribbon", size: 18, alpha: 0.45, rot: -0.6 },
      { x: 108, y: 440, type: "dot", size: 5, alpha: 0.4, rot: 0 },
      { x: 972, y: 455, type: "dot", size: 5, alpha: 0.4, rot: 0 },
      { x: 94, y: height - 240, type: "ribbon", size: 16, alpha: 0.38, rot: -0.5 },
      { x: 986, y: height - 240, type: "ribbon", size: 16, alpha: 0.38, rot: 0.5 },
      { x: 120, y: height - 115, type: "star", size: 9, alpha: 0.55, rot: 0 },
      { x: 960, y: height - 115, type: "star", size: 9, alpha: 0.55, rot: 0 },
    ];

    ctx.save();
    for (const c of confetti) {
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(c.rot);
      ctx.fillStyle = hexToRgba(design.accentColor, c.alpha);
      if (c.type === "star") {
        drawFourPointStar(ctx, 0, 0, c.size, c.size * 0.34);
        ctx.fill();
      } else if (c.type === "dot") {
        ctx.beginPath();
        ctx.arc(0, 0, c.size, 0, Math.PI * 2);
        ctx.fill();
      } else if (c.type === "diamond") {
        ctx.beginPath();
        ctx.moveTo(0, -c.size);
        ctx.lineTo(c.size * 0.72, 0);
        ctx.lineTo(0, c.size);
        ctx.lineTo(-c.size * 0.72, 0);
        ctx.closePath();
        ctx.fill();
      } else {
        roundedRectPath(ctx, -c.size / 2, -2.5, c.size, 5, 2.5);
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();
  }
}

function drawOrnateCornerFiligree(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  flipX: number,
  flipY: number,
  accentColor: string,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(flipX, flipY);
  ctx.strokeStyle = accentColor;
  ctx.fillStyle = accentColor;
  ctx.lineWidth = 2.2;
  ctx.lineCap = "round";

  // Sweeping inner corner bracket + scroll curve
  ctx.beginPath();
  ctx.moveTo(0, 68);
  ctx.lineTo(0, 18);
  ctx.quadraticCurveTo(0, 0, 18, 0);
  ctx.lineTo(68, 0);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(12, 52);
  ctx.quadraticCurveTo(14, 14, 52, 12);
  ctx.stroke();

  // Corner filigree jewel diamond
  ctx.beginPath();
  ctx.moveTo(22, 12);
  ctx.lineTo(30, 22);
  ctx.lineTo(22, 30);
  ctx.lineTo(12, 22);
  ctx.closePath();
  ctx.fill();

  // Delicate terminal dots
  ctx.beginPath();
  ctx.arc(76, 0, 3.2, 0, Math.PI * 2);
  ctx.arc(0, 76, 3.2, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawCardFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  borderStyle: CardBorderStyle,
  accentColor: string,
): void {
  ctx.save();

  if (borderStyle === "ornate") {
    // Outer frame
    ctx.strokeStyle = hexToRgba(accentColor, 0.85);
    ctx.lineWidth = 2.5;
    roundedRectPath(ctx, 32, 32, width - 64, height - 64, 16);
    ctx.stroke();

    // Inner filigree hairline
    ctx.strokeStyle = hexToRgba(accentColor, 0.42);
    ctx.lineWidth = 1.25;
    roundedRectPath(ctx, 48, 48, width - 96, height - 96, 10);
    ctx.stroke();

    // 4 Filigree corners
    drawOrnateCornerFiligree(ctx, 56, 56, 1, 1, accentColor);
    drawOrnateCornerFiligree(ctx, width - 56, 56, -1, 1, accentColor);
    drawOrnateCornerFiligree(ctx, 56, height - 56, 1, -1, accentColor);
    drawOrnateCornerFiligree(ctx, width - 56, height - 56, -1, -1, accentColor);

    // Top & bottom center crest diamond
    ctx.fillStyle = accentColor;
    drawFourPointStar(ctx, width / 2, 48, 12, 4.5);
    ctx.fill();
    drawFourPointStar(ctx, width / 2, height - 48, 10, 4);
    ctx.fill();
  } else if (borderStyle === "double") {
    ctx.strokeStyle = hexToRgba(accentColor, 0.9);
    ctx.lineWidth = 2.5;
    roundedRectPath(ctx, 34, 34, width - 68, height - 68, 18);
    ctx.stroke();

    ctx.strokeStyle = hexToRgba(accentColor, 0.45);
    ctx.lineWidth = 1.4;
    roundedRectPath(ctx, 48, 48, width - 96, height - 96, 12);
    ctx.stroke();

    // Corner luxury squares
    ctx.fillStyle = accentColor;
    const sq = 10;
    const coords: Array<[number, number]> = [
      [48, 48],
      [width - 48, 48],
      [48, height - 48],
      [width - 48, height - 48],
    ];
    for (const [cx, cy] of coords) {
      ctx.beginPath();
      ctx.moveTo(cx, cy - sq);
      ctx.lineTo(cx + sq, cy);
      ctx.lineTo(cx, cy + sq);
      ctx.lineTo(cx - sq, cy);
      ctx.closePath();
      ctx.fill();
    }
  } else if (borderStyle === "arch") {
    const pad = 38;
    const archStartY = Math.min(265, height * 0.22);

    const traceArch = (inset: number): void => {
      const left = pad + inset;
      const right = width - pad - inset;
      const bottom = height - pad - inset;
      const top = pad + inset;
      const midX = width / 2;
      const shoulderY = archStartY + inset * 0.5;

      ctx.beginPath();
      ctx.moveTo(left, bottom);
      ctx.lineTo(left, shoulderY);
      ctx.bezierCurveTo(left, top + 24, midX - 180, top, midX, top);
      ctx.bezierCurveTo(midX + 180, top, right, top + 24, right, shoulderY);
      ctx.lineTo(right, bottom);
      ctx.closePath();
    };

    ctx.strokeStyle = hexToRgba(accentColor, 0.85);
    ctx.lineWidth = 2.5;
    traceArch(0);
    ctx.stroke();

    ctx.strokeStyle = hexToRgba(accentColor, 0.38);
    ctx.lineWidth = 1.3;
    traceArch(14);
    ctx.stroke();

    // Subtle apex jewel at top of arch
    ctx.fillStyle = accentColor;
    drawFourPointStar(ctx, width / 2, pad + 14, 11, 4.2);
    ctx.fill();
  } else {
    // minimal: Swiss editorial fine perimeter frame
    ctx.strokeStyle = hexToRgba(accentColor, 0.28);
    ctx.lineWidth = 1.5;
    roundedRectPath(ctx, 40, 40, width - 80, height - 80, 6);
    ctx.stroke();

    // Crisp top & bottom accent rule
    ctx.fillStyle = accentColor;
    ctx.fillRect(width / 2 - 48, 38, 96, 4);
    ctx.fillRect(width / 2 - 36, height - 42, 72, 3);
  }

  ctx.restore();
}

function drawOrnamentalDivider(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  y: number,
  halfWidth: number,
  accentColor: string,
): void {
  ctx.save();
  const gradLeft = ctx.createLinearGradient(centerX - halfWidth, y, centerX - 18, y);
  gradLeft.addColorStop(0, hexToRgba(accentColor, 0));
  gradLeft.addColorStop(1, hexToRgba(accentColor, 0.85));
  ctx.strokeStyle = gradLeft;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(centerX - halfWidth, y);
  ctx.lineTo(centerX - 20, y);
  ctx.stroke();

  const gradRight = ctx.createLinearGradient(centerX + 18, y, centerX + halfWidth, y);
  gradRight.addColorStop(0, hexToRgba(accentColor, 0.85));
  gradRight.addColorStop(1, hexToRgba(accentColor, 0));
  ctx.strokeStyle = gradRight;
  ctx.beginPath();
  ctx.moveTo(centerX + 20, y);
  ctx.lineTo(centerX + halfWidth, y);
  ctx.stroke();

  ctx.fillStyle = accentColor;
  drawFourPointStar(ctx, centerX, y, 10, 3.8);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(centerX - 28, y, 2.6, 0, Math.PI * 2);
  ctx.arc(centerX + 28, y, 2.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawFinderEye(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  cellSize: number,
  eyeStyle: QrEyeStyle,
  darkColor: string,
  lightColor: string,
): void {
  const outerSize = cellSize * 7;
  const innerCutSize = cellSize * 5;
  const coreSize = cellSize * 3;

  let outerRadius = 0;
  let innerRadius = 0;
  let coreRadius = 0;

  if (eyeStyle === "rounded") {
    outerRadius = cellSize * 1.45;
    innerRadius = cellSize * 0.95;
    coreRadius = cellSize * 0.7;
  } else if (eyeStyle === "extra-rounded") {
    outerRadius = cellSize * 2.35;
    innerRadius = cellSize * 1.65;
    coreRadius = cellSize * 1.35;
  }

  // Exact 7x7 outer dark ring
  ctx.fillStyle = darkColor;
  roundedRectPath(ctx, x, y, outerSize, outerSize, outerRadius);
  ctx.fill();

  // Exact 5x5 inner light cutout
  ctx.fillStyle = lightColor;
  roundedRectPath(
    ctx,
    x + cellSize,
    y + cellSize,
    innerCutSize,
    innerCutSize,
    innerRadius,
  );
  ctx.fill();

  // Exact 3x3 dark core
  ctx.fillStyle = darkColor;
  roundedRectPath(
    ctx,
    x + cellSize * 2,
    y + cellSize * 2,
    coreSize,
    coreSize,
    coreRadius,
  );
  ctx.fill();
}

function drawQrDataModule(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  cellSize: number,
  dotStyle: QrDotStyle,
): void {
  if (dotStyle === "square") {
    // Slight 0.35px bleed prevents subpixel hairline gaps between adjacent dark cells
    ctx.fillRect(x, y, cellSize + 0.35, cellSize + 0.35);
    return;
  }

  if (dotStyle === "rounded") {
    const pad = cellSize * 0.06;
    const size = cellSize - pad * 2;
    roundedRectPath(ctx, x + pad, y + pad, size, size, size * 0.34);
    ctx.fill();
    return;
  }

  if (dotStyle === "dots") {
    const cx = x + cellSize / 2;
    const cy = y + cellSize / 2;
    ctx.beginPath();
    ctx.arc(cx, cy, cellSize * 0.44, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  // diamond
  const cx = x + cellSize / 2;
  const cy = y + cellSize / 2;
  const r = cellSize * 0.49;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + r, cy);
  ctx.lineTo(cx, cy + r);
  ctx.lineTo(cx - r, cy);
  ctx.closePath();
  ctx.fill();
}

function getEmblemInitials(event: RenderCardOptions["event"]): string {
  const firstChar = (value: string): string => {
    const cleaned = value.trim().replace(/^ال/, "");
    return cleaned ? Array.from(cleaned)[0] : "";
  };

  if (event.eventType === "wedding") {
    const g = firstChar(event.groomName);
    const b = firstChar(event.brideName);
    if (g && b) {
      return `${g}·${b}`;
    }
    if (g || b) {
      return g || b;
    }
  }

  const words = event.eventTitle.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${firstChar(words[0])}·${firstChar(words[1])}`;
  }
  if (words.length === 1) {
    return Array.from(words[0]).slice(0, 2).join("");
  }
  return "د";
}

function drawQrEmblem(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  centerY: number,
  clearRadius: number,
  emblem: QrEmblem,
  design: DesignConfig,
  event: RenderCardOptions["event"],
  displayFont: string,
): void {
  if (emblem === "none") {
    return;
  }

  ctx.save();

  // Solid quiet backing circle
  ctx.fillStyle = design.qrLightColor;
  ctx.beginPath();
  ctx.arc(centerX, centerY, clearRadius, 0, Math.PI * 2);
  ctx.fill();

  // Crisp accent ring
  const ringR = clearRadius * 0.86;
  ctx.strokeStyle = design.accentColor;
  ctx.lineWidth = Math.max(2, clearRadius * 0.085);
  ctx.beginPath();
  ctx.arc(centerX, centerY, ringR, 0, Math.PI * 2);
  ctx.stroke();

  if (emblem === "rings") {
    const r = ringR * 0.38;
    const offset = r * 0.62;
    ctx.strokeStyle = design.accentColor;
    ctx.lineWidth = Math.max(2.6, ringR * 0.12);

    ctx.beginPath();
    ctx.arc(centerX - offset, centerY + ringR * 0.04, r, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(centerX + offset, centerY + ringR * 0.04, r, 0, Math.PI * 2);
    ctx.stroke();

    // Small diamond crest atop rings
    ctx.fillStyle = design.accentColor;
    drawFourPointStar(ctx, centerX, centerY - r * 0.95, ringR * 0.2, ringR * 0.08);
    ctx.fill();
  } else if (emblem === "heart") {
    const s = ringR * 0.56;
    ctx.fillStyle = design.accentColor;
    ctx.beginPath();
    ctx.moveTo(centerX, centerY + s * 0.82);
    ctx.bezierCurveTo(
      centerX - s * 1.15,
      centerY + s * 0.15,
      centerX - s * 1.05,
      centerY - s * 0.9,
      centerX,
      centerY - s * 0.28,
    );
    ctx.bezierCurveTo(
      centerX + s * 1.05,
      centerY - s * 0.9,
      centerX + s * 1.15,
      centerY + s * 0.15,
      centerX,
      centerY + s * 0.82,
    );
    ctx.closePath();
    ctx.fill();
  } else if (emblem === "party") {
    ctx.fillStyle = design.accentColor;
    drawFourPointStar(ctx, centerX, centerY, ringR * 0.62, ringR * 0.22);
    ctx.fill();

    // Twin mini sparkles
    drawFourPointStar(
      ctx,
      centerX - ringR * 0.46,
      centerY - ringR * 0.42,
      ringR * 0.16,
      ringR * 0.06,
    );
    ctx.fill();
    drawFourPointStar(
      ctx,
      centerX + ringR * 0.46,
      centerY + ringR * 0.42,
      ringR * 0.14,
      ringR * 0.05,
    );
    ctx.fill();
  } else if (emblem === "initials") {
    const text = getEmblemInitials(event);
    ctx.fillStyle = design.qrDarkColor;
    ctx.direction = "rtl";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const fontSize = Math.round(ringR * (text.length > 2 ? 0.72 : 0.92));
    ctx.font = `700 ${fontSize}px ${displayFont}`;
    ctx.fillText(text, centerX, centerY + 1);
  }

  ctx.restore();
}

function drawQrCodeMatrix(
  ctx: CanvasRenderingContext2D,
  qrBoxX: number,
  qrBoxY: number,
  qrBoxSize: number,
  qrValue: string,
  design: DesignConfig,
  event: RenderCardOptions["event"],
  displayFont: string,
): void {
  const safeValue = qrValue.trim() || "https://dawati.local/preview";
  const qr = QRCode.create(safeValue, { errorCorrectionLevel: "H" });
  const matrixSize = qr.modules.size;

  // Guaranteed 4-module quiet zone around the QR matrix
  const quietModules = 4;
  const totalModules = matrixSize + quietModules * 2;
  const cellSize = qrBoxSize / totalModules;
  const matrixOriginX = qrBoxX + quietModules * cellSize;
  const matrixOriginY = qrBoxY + quietModules * cellSize;
  const matrixPixelSize = matrixSize * cellSize;

  // Solid quiet-zone background
  ctx.fillStyle = design.qrLightColor;
  ctx.fillRect(qrBoxX, qrBoxY, qrBoxSize, qrBoxSize);

  // Center emblem clear zone strictly <= 17% of QR matrix width
  const centerX = matrixOriginX + matrixPixelSize / 2;
  const centerY = matrixOriginY + matrixPixelSize / 2;
  const clearRadius =
    design.qrEmblem !== "none" ? getQrEmblemMaxDiameter(matrixPixelSize) / 2 : 0;

  // Draw non-finder data modules
  ctx.fillStyle = design.qrDarkColor;
  for (let row = 0; row < matrixSize; row += 1) {
    for (let col = 0; col < matrixSize; col += 1) {
      if (isQrFinderModule(row, col, matrixSize)) {
        continue;
      }
      if (!qr.modules.get(row, col)) {
        continue;
      }
      const x = matrixOriginX + col * cellSize;
      const y = matrixOriginY + row * cellSize;

      if (clearRadius > 0) {
        const modCx = x + cellSize / 2;
        const modCy = y + cellSize / 2;
        const dist = Math.hypot(modCx - centerX, modCy - centerY);
        if (dist < clearRadius + cellSize * 0.45) {
          continue;
        }
      }

      drawQrDataModule(ctx, x, y, cellSize, design.qrDotStyle);
    }
  }

  // Draw the 3 exact 7x7 finder eyes
  drawFinderEye(
    ctx,
    matrixOriginX,
    matrixOriginY,
    cellSize,
    design.qrEyeStyle,
    design.qrDarkColor,
    design.qrLightColor,
  );
  drawFinderEye(
    ctx,
    matrixOriginX + (matrixSize - 7) * cellSize,
    matrixOriginY,
    cellSize,
    design.qrEyeStyle,
    design.qrDarkColor,
    design.qrLightColor,
  );
  drawFinderEye(
    ctx,
    matrixOriginX,
    matrixOriginY + (matrixSize - 7) * cellSize,
    cellSize,
    design.qrEyeStyle,
    design.qrDarkColor,
    design.qrLightColor,
  );

  // Draw optional center emblem inside the protected clear circle
  if (design.qrEmblem !== "none") {
    drawQrEmblem(
      ctx,
      centerX,
      centerY,
      clearRadius,
      design.qrEmblem,
      design,
      event,
      displayFont,
    );
  }
}

function drawHeroTitle(
  ctx: CanvasRenderingContext2D,
  event: RenderCardOptions["event"],
  design: DesignConfig,
  displayFont: string,
  centerX: number,
  topY: number,
  boxHeight: number,
  maxWidth: number,
  maxFontSize: number,
  minFontSize: number,
): void {
  ctx.save();
  ctx.direction = "rtl";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const groom = event.groomName.trim();
  const bride = event.brideName.trim();
  const title = event.eventTitle.trim();

  if (event.eventType === "wedding" && groom && bride) {
    const separator = design.templateId === "blush-rose" ? "♥" : "&";
    const singleLine = `${groom}  ${separator}  ${bride}`;
    const fittedSingle = fitFontSize(
      ctx,
      singleLine,
      "700",
      displayFont,
      maxFontSize,
      minFontSize,
      maxWidth,
    );

    ctx.font = `700 ${fittedSingle}px ${displayFont}`;
    const singleWidth = ctx.measureText(singleLine).width;

    if (singleWidth <= maxWidth && fittedSingle >= Math.max(minFontSize + 6, maxFontSize * 0.7)) {
      const midY = topY + boxHeight / 2;
      // Draw Groom, ornamental separator in accentColor, and Bride with balanced RTL spacing
      const groomW = ctx.measureText(groom).width;
      const brideW = ctx.measureText(bride).width;
      const sepFont = `600 ${Math.round(fittedSingle * 0.72)}px ${displayFont}`;
      ctx.font = sepFont;
      const sepW = ctx.measureText(separator).width;
      const gap = Math.round(fittedSingle * 0.42);
      const totalW = groomW + brideW + sepW + gap * 2;
      // In RTL visual order: Groom on right, Separator in middle, Bride on left
      const rightEdge = centerX + totalW / 2;
      const groomCenterX = rightEdge - groomW / 2;
      const sepCenterX = rightEdge - groomW - gap - sepW / 2;
      const brideCenterX = rightEdge - groomW - gap - sepW - gap - brideW / 2;

      ctx.font = `700 ${fittedSingle}px ${displayFont}`;
      ctx.fillStyle = design.textColor;
      ctx.fillText(groom, groomCenterX, midY);
      ctx.fillText(bride, brideCenterX, midY);

      ctx.font = sepFont;
      ctx.fillStyle = design.accentColor;
      ctx.fillText(separator, sepCenterX, midY + 2);
      ctx.restore();
      return;
    }

    // Two-line regal stacked layout for longer groom/bride names
    const stackMax = Math.round(maxFontSize * 0.86);
    const sizeG = fitFontSize(ctx, groom, "700", displayFont, stackMax, minFontSize, maxWidth);
    const sizeB = fitFontSize(ctx, bride, "700", displayFont, stackMax, minFontSize, maxWidth);
    const sharedSize = Math.min(sizeG, sizeB);

    const lineGap = Math.min(boxHeight * 0.52, sharedSize * 1.15);
    const midY = topY + boxHeight / 2;

    ctx.font = `700 ${sharedSize}px ${displayFont}`;
    ctx.fillStyle = design.textColor;
    ctx.fillText(groom, centerX, midY - lineGap / 2);
    ctx.fillText(bride, centerX, midY + lineGap / 2);

    ctx.font = `600 ${Math.round(sharedSize * 0.5)}px ${displayFont}`;
    ctx.fillStyle = design.accentColor;
    ctx.fillText(separator, centerX, midY);
    ctx.restore();
    return;
  }

  // Party or fallback single/multi-line event title
  const displayTitle =
    title || [groom, bride].filter(Boolean).join(" & ") || "دعوة حفل خاصة";
  const singleFit = fitFontSize(
    ctx,
    displayTitle,
    "700",
    displayFont,
    maxFontSize,
    minFontSize,
    maxWidth,
  );
  ctx.font = `700 ${singleFit}px ${displayFont}`;

  if (ctx.measureText(displayTitle).width <= maxWidth) {
    ctx.fillStyle = design.textColor;
    ctx.fillText(displayTitle, centerX, topY + boxHeight / 2);
  } else {
    const twoLineSize = Math.max(minFontSize, Math.round(maxFontSize * 0.72));
    ctx.font = `700 ${twoLineSize}px ${displayFont}`;
    const lines = wrapTextLines(ctx, displayTitle, maxWidth, 2);
    const lh = twoLineSize * 1.24;
    const startY = topY + boxHeight / 2 - ((lines.length - 1) * lh) / 2;
    ctx.fillStyle = design.textColor;
    lines.forEach((line, idx) => {
      ctx.fillText(line, centerX, startY + idx * lh);
    });
  }

  ctx.restore();
}

function drawPillBadge(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  centerY: number,
  text: string,
  font: string,
  maxWidth: number,
  height: number,
  bgColor: string,
  borderColor: string,
  textColor: string,
): void {
  ctx.save();
  ctx.direction = "rtl";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = font;

  const horizontalPad = 32;
  const maxTextW = Math.max(80, maxWidth - horizontalPad * 2);
  let displayText = text.trim();
  if (ctx.measureText(displayText).width > maxTextW) {
    while (displayText.length > 1 && ctx.measureText(`${displayText}…`).width > maxTextW) {
      displayText = displayText.slice(0, -1);
    }
    displayText = `${displayText.trim()}…`;
  }

  const pillW = Math.min(maxWidth, ctx.measureText(displayText).width + horizontalPad * 2);
  const pillX = centerX - pillW / 2;
  const pillY = centerY - height / 2;

  roundedRectPath(ctx, pillX, pillY, pillW, height, height / 2);
  ctx.fillStyle = bgColor;
  ctx.fill();

  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  ctx.fillStyle = textColor;
  ctx.fillText(displayText, centerX, centerY + 1);
  ctx.restore();
}

function drawCheckedInStamp(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  checkedInAt?: string | null,
  bodyFont?: string,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-0.08);

  const timeText = formatShortTime(checkedInAt);
  const w = timeText ? 234 : 196;
  const h = timeText ? 76 : 58;

  ctx.shadowColor = "rgba(5, 150, 105, 0.24)";
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 6;

  roundedRectPath(ctx, -w / 2, -h / 2, w, h, 16);
  ctx.fillStyle = "#ECFDF5";
  ctx.fill();

  ctx.shadowColor = "transparent";
  ctx.strokeStyle = "#059669";
  ctx.lineWidth = 3;
  ctx.stroke();

  roundedRectPath(ctx, -w / 2 + 5, -h / 2 + 5, w - 10, h - 10, 12);
  ctx.strokeStyle = "rgba(5, 150, 105, 0.32)";
  ctx.lineWidth = 1.2;
  ctx.stroke();

  const fontFam = bodyFont || resolveBodyFontFamily();
  ctx.direction = "rtl";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#047857";
  ctx.font = `800 25px ${fontFam}`;
  ctx.fillText("✓ تم الدخول", 0, timeText ? -12 : 1);

  if (timeText) {
    ctx.fillStyle = "#065F46";
    ctx.font = `600 17px ${fontFam}`;
    ctx.fillText(timeText, 0, 18);
  }

  ctx.restore();
}

function drawPreviewDraftRibbon(
  ctx: CanvasRenderingContext2D,
  bodyFont: string,
  accentColor: string,
): void {
  ctx.save();
  const x = 68;
  const y = 64;
  const w = 188;
  const h = 42;

  roundedRectPath(ctx, x, y, w, h, 21);
  ctx.fillStyle = hexToRgba(accentColor, 0.16);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(accentColor, 0.6);
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.direction = "rtl";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = accentColor;
  ctx.font = `700 18px ${bodyFont}`;
  ctx.fillText("معاينة مباشرة", x + w / 2, y + h / 2 + 1);
  ctx.restore();
}

interface LayoutMetrics {
  headerTopY: number;
  headerFontSize: number;
  titleTopY: number;
  titleHeight: number;
  titleMaxFont: number;
  titleMinFont: number;
  dividerY: number;
  metaTopY: number;
  metaHeight: number;
  qrPanelY: number;
  qrPanelW: number;
  qrPanelH: number;
  qrBoxSize: number;
  qrBoxTopPad: number;
  footerY: number;
  footerW: number;
  footerH: number;
  guestNameMaxFont: number;
  guestNameMinFont: number;
}

function getLayoutMetrics(aspect: CardAspect): LayoutMetrics {
  if (aspect === "square") {
    return {
      headerTopY: 84,
      headerFontSize: 22,
      titleTopY: 122,
      titleHeight: 92,
      titleMaxFont: 56,
      titleMinFont: 34,
      dividerY: 224,
      metaTopY: 242,
      metaHeight: 44,
      qrPanelY: 304,
      qrPanelW: 454,
      qrPanelH: 432,
      qrBoxSize: 332,
      qrBoxTopPad: 22,
      footerY: 758,
      footerW: 880,
      footerH: 232,
      guestNameMaxFont: 42,
      guestNameMinFont: 26,
    };
  }

  if (aspect === "badge") {
    return {
      headerTopY: 96,
      headerFontSize: 24,
      titleTopY: 146,
      titleHeight: 118,
      titleMaxFont: 64,
      titleMinFont: 38,
      dividerY: 282,
      metaTopY: 304,
      metaHeight: 74,
      qrPanelY: 398,
      qrPanelW: 514,
      qrPanelH: 516,
      qrBoxSize: 392,
      qrBoxTopPad: 26,
      footerY: 944,
      footerW: 868,
      footerH: 274,
      guestNameMaxFont: 46,
      guestNameMinFont: 28,
    };
  }

  // invitation (1080 x 1560)
  return {
    headerTopY: 112,
    headerFontSize: 27,
    titleTopY: 192,
    titleHeight: 158,
    titleMaxFont: 76,
    titleMinFont: 42,
    dividerY: 374,
    metaTopY: 404,
    metaHeight: 106,
    qrPanelY: 536,
    qrPanelW: 556,
    qrPanelH: 572,
    qrBoxSize: 434,
    qrBoxTopPad: 28,
    footerY: 1146,
    footerW: 868,
    footerH: 304,
    guestNameMaxFont: 50,
    guestNameMinFont: 30,
  };
}

export async function renderInvitationToCanvas(
  canvas: HTMLCanvasElement,
  options: RenderCardOptions,
): Promise<void> {
  const { event, guest, design, qrValue, isPreviewDraft, showCheckedInStamp } = options;
  const { width, height } = getCardDimensions(design.cardAspect);

  if (canvas.width !== width) {
    canvas.width = width;
  }
  if (canvas.height !== height) {
    canvas.height = height;
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return;
  }

  const displayFont = resolveCanvasFontFamily(design.fontFamily);
  const bodyFont = resolveBodyFontFamily();
  await ensureFontsLoaded(displayFont, bodyFont);

  const metrics = getLayoutMetrics(design.cardAspect);
  const centerX = width / 2;
  const contentMaxW = width - 192;
  const darkBg = isDarkColor(design.backgroundColor);

  // 1. Background & template atmosphere
  drawTemplateAtmosphere(ctx, width, height, design.templateId, design);

  // 2. Decorative border frame
  drawCardFrame(ctx, width, height, design.borderStyle, design.accentColor);

  // 3. Header phrase
  if (design.headerPhrase.trim()) {
    ctx.save();
    ctx.direction = "rtl";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = design.mutedTextColor;
    ctx.font = `600 ${metrics.headerFontSize}px ${displayFont}`;
    const maxHeaderLines = design.cardAspect === "square" ? 1 : 2;
    const headerLines = wrapTextLines(
      ctx,
      design.headerPhrase,
      contentMaxW - 24,
      maxHeaderLines,
    );
    const lh = metrics.headerFontSize * 1.42;
    headerLines.forEach((line, idx) => {
      ctx.fillText(line, centerX, metrics.headerTopY + idx * lh);
    });
    ctx.restore();
  }

  // 4. Hero Title (Groom & Bride or Event Title)
  drawHeroTitle(
    ctx,
    event,
    design,
    displayFont,
    centerX,
    metrics.titleTopY,
    metrics.titleHeight,
    contentMaxW,
    metrics.titleMaxFont,
    metrics.titleMinFont,
  );

  // 5. Ornamental divider
  drawOrnamentalDivider(ctx, centerX, metrics.dividerY, 210, design.accentColor);

  // 6. Date/Time & Hall Badges
  const dateText = design.showDate ? formatDateLabel(event.eventDate, event.eventTime) : "";
  const hallText = design.showHall ? formatHallLabel(event.hallName) : "";

  const pillBg = darkBg
    ? hexToRgba(design.surfaceColor, 0.85)
    : hexToRgba(design.accentColor, 0.08);
  const pillBorder = hexToRgba(design.accentColor, darkBg ? 0.55 : 0.35);

  if (design.cardAspect === "square") {
    const combinedMeta = [hallText, dateText].filter(Boolean).join("   |   ");
    if (combinedMeta) {
      drawPillBadge(
        ctx,
        centerX,
        metrics.metaTopY + metrics.metaHeight / 2,
        combinedMeta,
        `600 20px ${bodyFont}`,
        contentMaxW,
        40,
        pillBg,
        pillBorder,
        design.textColor,
      );
    }
  } else if (dateText && hallText) {
    const firstY = metrics.metaTopY + metrics.metaHeight * 0.25;
    const secondY = metrics.metaTopY + metrics.metaHeight * 0.76;
    drawPillBadge(
      ctx,
      centerX,
      firstY,
      dateText,
      `600 ${design.cardAspect === "badge" ? 20 : 22}px ${bodyFont}`,
      contentMaxW,
      design.cardAspect === "badge" ? 36 : 42,
      pillBg,
      pillBorder,
      design.textColor,
    );
    drawPillBadge(
      ctx,
      centerX,
      secondY,
      hallText,
      `700 ${design.cardAspect === "badge" ? 21 : 24}px ${bodyFont}`,
      contentMaxW,
      design.cardAspect === "badge" ? 38 : 44,
      hexToRgba(design.accentColor, darkBg ? 0.22 : 0.13),
      hexToRgba(design.accentColor, 0.58),
      design.textColor,
    );
  } else if (dateText || hallText) {
    drawPillBadge(
      ctx,
      centerX,
      metrics.metaTopY + metrics.metaHeight / 2,
      hallText || dateText,
      `700 23px ${bodyFont}`,
      contentMaxW,
      44,
      pillBg,
      pillBorder,
      design.textColor,
    );
  }

  // 7. Crisp QR Card Panel
  const qrPanelX = centerX - metrics.qrPanelW / 2;
  const qrPanelY = metrics.qrPanelY;

  ctx.save();
  ctx.shadowColor = darkBg ? "rgba(0, 0, 0, 0.42)" : "rgba(31, 26, 21, 0.12)";
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  roundedRectPath(ctx, qrPanelX, qrPanelY, metrics.qrPanelW, metrics.qrPanelH, 28);
  ctx.fillStyle = design.qrLightColor;
  ctx.fill();
  ctx.restore();

  // Crisp accent border around QR panel
  ctx.save();
  roundedRectPath(ctx, qrPanelX, qrPanelY, metrics.qrPanelW, metrics.qrPanelH, 28);
  ctx.strokeStyle = hexToRgba(design.accentColor, 0.55);
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.restore();

  // Draw QR matrix with guaranteed 4-module quiet zone
  const qrBoxX = centerX - metrics.qrBoxSize / 2;
  const qrBoxY = qrPanelY + metrics.qrBoxTopPad;
  drawQrCodeMatrix(
    ctx,
    qrBoxX,
    qrBoxY,
    metrics.qrBoxSize,
    qrValue,
    design,
    event,
    displayFont,
  );

  // QR caption & monospace guest code (always drawn in qrDarkColor for guaranteed contrast on qrLightColor!)
  const captionAreaTop = qrBoxY + metrics.qrBoxSize;
  const captionAreaHeight = qrPanelY + metrics.qrPanelH - captionAreaTop;

  ctx.save();
  const captionText = design.qrCaption.trim();
  const codeText = (guest.code || "DW-PREVIEW").trim();

  if (captionText) {
    ctx.direction = "rtl";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const capFontSize = fitFontSize(
      ctx,
      captionText,
      "600",
      bodyFont,
      design.cardAspect === "square" ? 18 : 21,
      14,
      metrics.qrPanelW - 44,
    );
    ctx.font = `600 ${capFontSize}px ${bodyFont}`;
    ctx.fillStyle = hexToRgba(design.qrDarkColor, 0.78);
    ctx.fillText(captionText, centerX, captionAreaTop + captionAreaHeight * 0.3);
  }

  // Guest code badge in LTR monospace
  ctx.direction = "ltr";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `700 ${design.cardAspect === "square" ? 20 : 23}px ui-monospace, "Cascadia Mono", Consolas, monospace`;
  ctx.fillStyle = design.qrDarkColor;
  ctx.fillText(
    codeText,
    centerX,
    captionAreaTop + captionAreaHeight * (captionText ? 0.72 : 0.5),
  );
  ctx.restore();

  // 8. Prominent Guest Info Footer Card
  const footerX = centerX - metrics.footerW / 2;
  const footerY = metrics.footerY;
  const footerDark = isDarkColor(design.surfaceColor);

  ctx.save();
  ctx.shadowColor = darkBg ? "rgba(0, 0, 0, 0.36)" : "rgba(31, 26, 21, 0.08)";
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;
  roundedRectPath(ctx, footerX, footerY, metrics.footerW, metrics.footerH, 26);
  ctx.fillStyle = design.surfaceColor;
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundedRectPath(ctx, footerX, footerY, metrics.footerW, metrics.footerH, 26);
  ctx.strokeStyle = hexToRgba(design.accentColor, 0.52);
  ctx.lineWidth = 2;
  ctx.stroke();

  // Top accent bar on guest card
  roundedRectPath(ctx, centerX - 72, footerY + 2, 144, 5, 3);
  ctx.fillStyle = design.accentColor;
  ctx.fill();
  ctx.restore();

  // Guest Footer inner vertical positioning
  const resolvedSeat = resolveGuestSeatLabel(guest);
  const showSeat = design.showSeat && Boolean(resolvedSeat);
  const showSeal = design.showVerifiedSeal;
  const guestNameDisplay = guest.guestName.trim() || "اسم الضيف";
  const categoryLabel = guest.category?.trim();

  const labelY = footerY + (design.cardAspect === "square" ? 34 : 42);
  const nameY =
    footerY +
    (showSeat
      ? design.cardAspect === "square"
        ? 86
        : design.cardAspect === "badge"
          ? 100
          : 112
      : metrics.footerH * 0.46);
  const seatY =
    footerY +
    (design.cardAspect === "square"
      ? 148
      : design.cardAspect === "badge"
        ? 174
        : 196);
  const sealY = footerY + metrics.footerH - (design.cardAspect === "square" ? 28 : 34);

  // Guest label ("دعوة خاصة لـ" + optional category)
  ctx.save();
  ctx.direction = "rtl";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const subLabel =
    categoryLabel && categoryLabel !== "عام" && categoryLabel !== "ضيف"
      ? `دعوة خاصة لـ  •  ${categoryLabel}`
      : "دعوة خاصة لـ";
  ctx.font = `600 ${design.cardAspect === "square" ? 19 : 21}px ${bodyFont}`;
  ctx.fillStyle = design.mutedTextColor;
  ctx.fillText(subLabel, centerX, labelY);

  // Guest Name — big bold focal typography
  const nameMaxW = metrics.footerW - 76;
  const fittedGuestFont = fitFontSize(
    ctx,
    guestNameDisplay,
    "700",
    displayFont,
    metrics.guestNameMaxFont,
    metrics.guestNameMinFont,
    nameMaxW,
  );
  ctx.font = `700 ${fittedGuestFont}px ${displayFont}`;
  ctx.fillStyle = design.textColor;

  if (ctx.measureText(guestNameDisplay).width <= nameMaxW) {
    ctx.fillText(guestNameDisplay, centerX, nameY);
  } else {
    const wrappedName = wrapTextLines(ctx, guestNameDisplay, nameMaxW, 2);
    const lh = fittedGuestFont * 1.16;
    const startY = nameY - ((wrappedName.length - 1) * lh) / 2;
    wrappedName.forEach((line, idx) => {
      ctx.fillText(line, centerX, startY + idx * lh);
    });
  }
  ctx.restore();

  // Prominent Seat Location Badge
  if (showSeat) {
    const seatLabel = `مكان الكرسي: ${resolvedSeat}`;
    const seatFontSize = design.cardAspect === "square" ? 22 : 26;
    const seatHeight = design.cardAspect === "square" ? 44 : 54;
    drawPillBadge(
      ctx,
      centerX,
      seatY,
      seatLabel,
      `700 ${seatFontSize}px ${bodyFont}`,
      metrics.footerW - 64,
      seatHeight,
      hexToRgba(design.accentColor, footerDark ? 0.24 : 0.14),
      hexToRgba(design.accentColor, 0.72),
      design.textColor,
    );
  }

  // Verified Owner Seal
  if (showSeal) {
    ctx.save();
    ctx.direction = "rtl";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `600 ${design.cardAspect === "square" ? 17 : 19}px ${bodyFont}`;
    ctx.fillStyle = guest.checkedIn ? "#059669" : design.accentColor;
    ctx.fillText("دعوة موثّقة برمز QR ✓", centerX, sealY);
    ctx.restore();
  }

  // 9. Optional Checked-In Emerald Stamp (positioned cleanly away from QR)
  if (showCheckedInStamp && guest.checkedIn) {
    drawCheckedInStamp(
      ctx,
      footerX + 142,
      footerY + 46,
      guest.checkedInAt,
      bodyFont,
    );
  }

  // 10. Optional Preview Draft Corner Ribbon
  if (isPreviewDraft) {
    drawPreviewDraftRibbon(ctx, bodyFont, design.accentColor);
  }
}

function createOffscreenCanvas(aspect: CardAspect): HTMLCanvasElement {
  if (typeof document === "undefined") {
    throw new Error("تصدير الصورة يتطلب تشغيل المتصفح.");
  }
  const canvas = document.createElement("canvas");
  const { width, height } = getCardDimensions(aspect);
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, base64] = dataUrl.split(",");
  const mimeMatch = header.match(/data:(.*?);base64/);
  const mime = mimeMatch ? mimeMatch[1] : "image/png";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    if (typeof canvas.toBlob === "function") {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
          return;
        }
        try {
          resolve(dataUrlToBlob(canvas.toDataURL("image/png")));
        } catch (err) {
          reject(err);
        }
      }, "image/png");
      return;
    }

    try {
      resolve(dataUrlToBlob(canvas.toDataURL("image/png")));
    } catch (err) {
      reject(err);
    }
  });
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);
}

function sanitizeFilenameSegment(value: string): string {
  const cleaned = value
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "")
    .replace(/\s+/g, "-")
    .slice(0, 48);
  return cleaned || "guest";
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export async function exportInvitationPngBlob(options: RenderCardOptions): Promise<Blob> {
  const canvas = createOffscreenCanvas(options.design.cardAspect);
  await renderInvitationToCanvas(canvas, options);
  return canvasToPngBlob(canvas);
}

export async function exportInvitationDataUrl(options: RenderCardOptions): Promise<string> {
  const canvas = createOffscreenCanvas(options.design.cardAspect);
  await renderInvitationToCanvas(canvas, options);
  return canvas.toDataURL("image/png");
}

export async function downloadInvitationPng(
  options: RenderCardOptions,
  filename?: string,
): Promise<void> {
  const blob = await exportInvitationPngBlob(options);
  const safeName =
    filename?.trim() ||
    `dawati-${sanitizeFilenameSegment(options.guest.guestName)}-${sanitizeFilenameSegment(options.guest.code)}.png`;
  triggerBlobDownload(blob, safeName.endsWith(".png") ? safeName : `${safeName}.png`);
}

export async function downloadBatchZip(
  event: EventRecord,
  guests: GuestRecord[],
  origin: string,
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  if (guests.length === 0) {
    return;
  }

  const zip = new JSZip();
  const folder = zip.folder("dawati-qr-cards") ?? zip;
  const canvas = createOffscreenCanvas(event.design.cardAspect);
  const total = guests.length;

  for (let i = 0; i < total; i += 1) {
    const guest = guests[i];
    const formattedSeat = formatSeatDisplay(
      guest.tableNumber,
      guest.seatNumber,
      guest.seatLocation,
    );
    const qrValue = buildGuestPassUrl(origin, guest.code, guest.signature);
    await renderInvitationToCanvas(canvas, {
      event,
      guest: {
        ...guest,
        seatLocation: formattedSeat,
      },
      design: event.design,
      qrValue,
      isPreviewDraft: false,
      showCheckedInStamp: false,
    });
    const blob = await canvasToPngBlob(canvas);
    const indexPrefix = String(i + 1).padStart(3, "0");
    const fileName = `${indexPrefix}-${sanitizeFilenameSegment(guest.guestName)}-${sanitizeFilenameSegment(guest.code)}.png`;
    folder.file(fileName, blob);
    onProgress?.(i + 1, total);

    // Yield briefly to keep progress UI responsive during large batches
    if ((i + 1) % 3 === 0) {
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 0);
      });
    }
  }

  const zipBlob = await zip.generateAsync({ type: "blob" });
  triggerBlobDownload(zipBlob, "dawati-qr-cards.zip");
}

function buildPrintDocumentHtml(
  title: string,
  aspect: CardAspect,
  cards: Array<{ guestName: string; seatLocation: string; code: string; dataUrl: string }>,
): string {
  const isSquare = aspect === "square";
  const singleCard = cards.length === 1;
  const gridCols = singleCard ? "1fr" : "repeat(2, minmax(0, 1fr))";
  const maxCardWidth = singleCard ? (isSquare ? "135mm" : "122mm") : "100%";

  const itemsHtml = cards
    .map(
      (card) => `
      <figure class="card-item">
        <img src="${card.dataUrl}" alt="${escapeHtml(`كارت دعوة ${card.guestName} - ${card.seatLocation}`)}" />
      </figure>`,
    )
    .join("\n");

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 10mm;
    }
    * {
      box-sizing: border-box;
    }
    body {
      margin: 0;
      padding: 16px;
      background: #f5f3ef;
      color: #1f1a15;
      font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
    }
    .toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      max-width: 960px;
      margin: 0 auto 18px;
      padding: 12px 16px;
      background: #ffffff;
      border: 1px solid #e5dfd5;
      border-radius: 12px;
    }
    .toolbar h1 {
      margin: 0;
      font-size: 16px;
    }
    .toolbar button {
      padding: 8px 18px;
      border: 0;
      border-radius: 8px;
      background: #1f1a15;
      color: #ffffff;
      font-weight: 700;
      cursor: pointer;
    }
    .grid {
      display: grid;
      grid-template-columns: ${gridCols};
      gap: 12mm;
      max-width: 960px;
      margin: 0 auto;
      align-items: start;
      justify-items: center;
    }
    .card-item {
      margin: 0;
      width: 100%;
      max-width: ${maxCardWidth};
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .card-item img {
      display: block;
      width: 100%;
      height: auto;
      border-radius: 8px;
      box-shadow: 0 4px 18px rgba(0, 0, 0, 0.08);
    }
    @media print {
      body {
        background: #ffffff;
        padding: 0;
      }
      .toolbar {
        display: none;
      }
      .grid {
        max-width: none;
        gap: 8mm;
      }
      .card-item img {
        box-shadow: none;
        border-radius: 0;
      }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <h1>${escapeHtml(title)} (${cards.length})</h1>
    <button type="button" onclick="window.print()">طباعة الآن</button>
  </div>
  <main class="grid">
    ${itemsHtml}
  </main>
  <script>
    (function () {
      var imgs = Array.prototype.slice.call(document.images || []);
      var loaded = 0;
      function tryPrint() {
        loaded += 1;
        if (loaded >= imgs.length) {
          setTimeout(function () { window.print(); }, 250);
        }
      }
      if (imgs.length === 0) {
        setTimeout(function () { window.print(); }, 200);
        return;
      }
      imgs.forEach(function (img) {
        if (img.complete) {
          tryPrint();
        } else {
          img.addEventListener("load", tryPrint, { once: true });
          img.addEventListener("error", tryPrint, { once: true });
        }
      });
    })();
  </script>
</body>
</html>`;
}

function printViaHiddenIframe(html: string): void {
  const iframe = document.createElement("iframe");
  iframe.title = "طباعة كروت الدعوة";
  iframe.style.position = "fixed";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.style.opacity = "0";
  iframe.style.pointerEvents = "none";
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument;
  const win = iframe.contentWindow;
  if (!doc || !win) {
    document.body.removeChild(iframe);
    return;
  }

  doc.open();
  doc.write(html);
  doc.close();

  const cleanup = (): void => {
    window.setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 1000);
  };

  win.addEventListener("afterprint", cleanup, { once: true });
  window.setTimeout(cleanup, 60000);
}

export async function printInvitations(
  event: EventRecord,
  guests: GuestRecord[],
  origin: string,
): Promise<void> {
  if (typeof window === "undefined" || guests.length === 0) {
    return;
  }

  const canvas = createOffscreenCanvas(event.design.cardAspect);
  const rendered: Array<{
    guestName: string;
    seatLocation: string;
    code: string;
    dataUrl: string;
  }> = [];

  for (const guest of guests) {
    const formattedSeat = formatSeatDisplay(
      guest.tableNumber,
      guest.seatNumber,
      guest.seatLocation,
    );
    const qrValue = buildGuestPassUrl(origin, guest.code, guest.signature);
    await renderInvitationToCanvas(canvas, {
      event,
      guest: {
        ...guest,
        seatLocation: formattedSeat,
      },
      design: event.design,
      qrValue,
      isPreviewDraft: false,
      showCheckedInStamp: false,
    });
    rendered.push({
      guestName: guest.guestName,
      seatLocation: formattedSeat,
      code: guest.code,
      dataUrl: canvas.toDataURL("image/png"),
    });
  }

  const eventLabel =
    event.eventType === "wedding" && (event.groomName || event.brideName)
      ? `دعوات حفل ${[event.groomName, event.brideName].filter(Boolean).join(" & ")}`
      : `دعوات ${event.eventTitle || event.hallName || "دعوتي QR"}`;

  const html = buildPrintDocumentHtml(eventLabel, event.design.cardAspect, rendered);

  const popup = window.open("", "_blank", "width=1024,height=800");
  if (popup) {
    try {
      popup.document.open();
      popup.document.write(html);
      popup.document.close();
      popup.focus();
      return;
    } catch {
      // Fall back to hidden iframe if popup document is inaccessible
    }
  }

  printViaHiddenIframe(html);
}

export async function printSingleInvitation(options: RenderCardOptions): Promise<void> {
  if (typeof window === "undefined") {
    return;
  }

  const dataUrl = await exportInvitationDataUrl(options);
  const resolvedSeat = resolveGuestSeatLabel(options.guest);
  const title = `كارت دعوة — ${options.guest.guestName || "ضيف"}`;
  const html = buildPrintDocumentHtml(title, options.design.cardAspect, [
    {
      guestName: options.guest.guestName,
      seatLocation: resolvedSeat || options.guest.seatLocation,
      code: options.guest.code,
      dataUrl,
    },
  ]);

  const popup = window.open("", "_blank", "width=1024,height=800");
  if (popup) {
    try {
      popup.document.open();
      popup.document.write(html);
      popup.document.close();
      popup.focus();
      return;
    } catch {
      // Fall back to hidden iframe
    }
  }

  printViaHiddenIframe(html);
}
