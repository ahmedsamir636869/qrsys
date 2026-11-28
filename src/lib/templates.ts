import type { DesignConfig, EventType, TemplateId } from "./types";

export interface TemplateMeta {
  id: TemplateId;
  nameAr: string;
  subtitleAr: string;
  recommendedFor: EventType | "both";
  badgeAr: string;
  previewColors: [string, string, string];
}

export const TEMPLATE_LIST: TemplateMeta[] = [
  {
    id: "royal-gold",
    nameAr: "ملكي ذهبي",
    subtitleAr: "إطار ذهبي مزخرف بطابع فاخر للأفراح الملكية",
    recommendedFor: "wedding",
    badgeAr: "الأكثر طلباً",
    previewColors: ["#FCF8F0", "#B8892E", "#2B2118"],
  },
  {
    id: "midnight-gala",
    nameAr: "ليلة فاخرة",
    subtitleAr: "أزرق ليلي عميق مع لمسات ذهبية راقية للسهرات",
    recommendedFor: "both",
    badgeAr: "سهرات VIP",
    previewColors: ["#0F172A", "#D4AF37", "#1E293B"],
  },
  {
    id: "emerald-botanical",
    nameAr: "حديقة الزمرد",
    subtitleAr: "قوس معماري أخضر زمردي هادئ بلمسة نباتية ناعمة",
    recommendedFor: "wedding",
    badgeAr: "طبيعي راقي",
    previewColors: ["#F3F7F4", "#1F6F54", "#14332A"],
  },
  {
    id: "blush-rose",
    nameAr: "ورد رومانسي",
    subtitleAr: "تدرجات وردية دافئة وخط رقعي شاعري لليلة العمر",
    recommendedFor: "wedding",
    badgeAr: "رومانسي",
    previewColors: ["#FDF4F5", "#B55B6E", "#3D1E26"],
  },
  {
    id: "minimal-chic",
    nameAr: "بسيط عصري",
    subtitleAr: "خطوط هندسية متزنة ووضوح طباعة فائق للفعاليات",
    recommendedFor: "both",
    badgeAr: "عصري",
    previewColors: ["#FAFAFA", "#18181B", "#52525B"],
  },
  {
    id: "festive-party",
    nameAr: "حفلة ومهرجان",
    subtitleAr: "بنفسجي احتفالي مبهج مع بريق ذهبي للحفلات الخاصة",
    recommendedFor: "party",
    badgeAr: "للحفلات",
    previewColors: ["#1B1130", "#F59E0B", "#281A46"],
  },
];

const TEMPLATE_MAP: Record<TemplateId, TemplateMeta> = TEMPLATE_LIST.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<TemplateId, TemplateMeta>,
);

export function getTemplateMeta(id: TemplateId): TemplateMeta {
  return TEMPLATE_MAP[id] ?? TEMPLATE_LIST[0];
}

export interface ColorHarmonyPreset {
  id: string;
  nameAr: string;
  colors: Pick<
    DesignConfig,
    | "backgroundColor"
    | "surfaceColor"
    | "accentColor"
    | "textColor"
    | "mutedTextColor"
    | "qrDarkColor"
    | "qrLightColor"
  >;
}

export const COLOR_HARMONY_PRESETS: ColorHarmonyPreset[] = [
  {
    id: "champagne-gold",
    nameAr: "عاجي وذهبي ملكي",
    colors: {
      backgroundColor: "#FCF8F0",
      surfaceColor: "#FFFFFF",
      accentColor: "#B8892E",
      textColor: "#2B2118",
      mutedTextColor: "#75624D",
      qrDarkColor: "#2B2118",
      qrLightColor: "#FFFFFF",
    },
  },
  {
    id: "obsidian-gold",
    nameAr: "كحلي ليلي وذهبي",
    colors: {
      backgroundColor: "#0F172A",
      surfaceColor: "#1E293B",
      accentColor: "#D4AF37",
      textColor: "#F8FAFC",
      mutedTextColor: "#CBD5E1",
      qrDarkColor: "#0F172A",
      qrLightColor: "#FFFFFF",
    },
  },
  {
    id: "sage-emerald",
    nameAr: "زمردي ومرمر",
    colors: {
      backgroundColor: "#F3F7F4",
      surfaceColor: "#FFFFFF",
      accentColor: "#1F6F54",
      textColor: "#14332A",
      mutedTextColor: "#4E6B60",
      qrDarkColor: "#14332A",
      qrLightColor: "#FFFFFF",
    },
  },
  {
    id: "rose-velvet",
    nameAr: "وردي مخملي",
    colors: {
      backgroundColor: "#FDF4F5",
      surfaceColor: "#FFFFFF",
      accentColor: "#B55B6E",
      textColor: "#3D1E26",
      mutedTextColor: "#835660",
      qrDarkColor: "#3D1E26",
      qrLightColor: "#FFFFFF",
    },
  },
  {
    id: "royal-burgundy",
    nameAr: "عنابي فاخر",
    colors: {
      backgroundColor: "#260E16",
      surfaceColor: "#381621",
      accentColor: "#E2B66A",
      textColor: "#FFF7F0",
      mutedTextColor: "#E5CBD1",
      qrDarkColor: "#260E16",
      qrLightColor: "#FFFFFF",
    },
  },
  {
    id: "pearl-noir",
    nameAr: "لؤلؤي وأسود عصري",
    colors: {
      backgroundColor: "#FAFAFA",
      surfaceColor: "#FFFFFF",
      accentColor: "#18181B",
      textColor: "#18181B",
      mutedTextColor: "#52525B",
      qrDarkColor: "#18181B",
      qrLightColor: "#FFFFFF",
    },
  },
];

export interface ContrastCheckResult {
  ratio: number;
  isSafe: boolean;
  level: "excellent" | "good" | "low";
  warningAr?: string;
}

function parseHexColor(hex: string): { r: number; g: number; b: number } | null {
  const cleaned = hex.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const r = parseInt(cleaned[0] + cleaned[0], 16);
    const g = parseInt(cleaned[1] + cleaned[1], 16);
    const b = parseInt(cleaned[2] + cleaned[2], 16);
    return { r, g, b };
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    const r = parseInt(cleaned.slice(0, 2), 16);
    const g = parseInt(cleaned.slice(2, 4), 16);
    const b = parseInt(cleaned.slice(4, 6), 16);
    return { r, g, b };
  }
  return null;
}

function linearizeChannel(channel255: number): number {
  const srgb = channel255 / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

function getRelativeLuminance(rgb: { r: number; g: number; b: number }): number {
  const r = linearizeChannel(rgb.r);
  const g = linearizeChannel(rgb.g);
  const b = linearizeChannel(rgb.b);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Compute WCAG 2.1 relative luminance contrast ratio for a QR code pair.
 * Requires ratio >= 3.5 AND darkHex darker than lightHex so standard phone
 * cameras and gate scanners decode reliably without inversion issues.
 */
export function checkQrContrast(darkHex: string, lightHex: string): ContrastCheckResult {
  const darkRgb = parseHexColor(darkHex);
  const lightRgb = parseHexColor(lightHex);

  if (!darkRgb || !lightRgb) {
    return {
      ratio: 1,
      isSafe: false,
      level: "low",
      warningAr: "أحد ألوان رمز QR غير صالح — يرجى اختيار لون بصيغة Hex صحيحة (مثل #1F1A15).",
    };
  }

  const darkLum = getRelativeLuminance(darkRgb);
  const lightLum = getRelativeLuminance(lightRgb);

  const lighter = Math.max(darkLum, lightLum);
  const darker = Math.min(darkLum, lightLum);
  const rawRatio = (lighter + 0.05) / (darker + 0.05);
  const ratio = Math.round(rawRatio * 100) / 100;

  // Inverted QR codes (light dots on dark background) fail on many older scanners & lighting conditions
  if (darkLum > lightLum) {
    return {
      ratio,
      isSafe: false,
      level: "low",
      warningAr:
        "ألوان رمز QR معكوسة (لون النقاط أفتح من الخلفية) — اجعل لون النقاط داكناً والخلفية فاتحة لضمان قراءة فورية عند البوابة.",
    };
  }

  if (ratio < 3.5) {
    return {
      ratio,
      isSafe: false,
      level: "low",
      warningAr: `تباين رمز QR منخفض (${ratio}:1) — يُنصح بتباين 3.5:1 على الأقل (مربعات داكنة على خلفية بيضاء) لضمان المسح السريع.`,
    };
  }

  if (ratio >= 7) {
    return {
      ratio,
      isSafe: true,
      level: "excellent",
    };
  }

  return {
    ratio,
    isSafe: true,
    level: "good",
  };
}
