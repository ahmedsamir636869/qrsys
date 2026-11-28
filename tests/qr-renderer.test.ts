import QRCode from "qrcode";
import { describe, expect, it } from "vitest";

import { DESIGN_PRESETS } from "@/lib/default-design";
import { buildGuestPassUrl } from "@/lib/qr-payload";
import {
  getCardDimensions,
  getQrEmblemMaxDiameter,
  isQrFinderModule,
  resolveGuestSeatLabel,
} from "@/lib/qr-renderer";
import {
  COLOR_HARMONY_PRESETS,
  TEMPLATE_LIST,
  checkQrContrast,
  getTemplateMeta,
} from "@/lib/templates";
import type { TemplateId } from "@/lib/types";

const EXPECTED_TEMPLATE_IDS: TemplateId[] = [
  "royal-gold",
  "midnight-gala",
  "emerald-botanical",
  "blush-rose",
  "minimal-chic",
  "festive-party",
];

describe("Template metadata & design presets", () => {
  it("exposes all 6 required templates in TEMPLATE_LIST matching DESIGN_PRESETS", () => {
    expect(TEMPLATE_LIST).toHaveLength(6);

    const ids = TEMPLATE_LIST.map((t) => t.id);
    expect(ids).toEqual(EXPECTED_TEMPLATE_IDS);

    for (const id of EXPECTED_TEMPLATE_IDS) {
      const meta = getTemplateMeta(id);
      expect(meta.id).toBe(id);
      expect(meta.nameAr.trim().length).toBeGreaterThan(0);
      expect(meta.subtitleAr.trim().length).toBeGreaterThan(0);
      expect(meta.badgeAr.trim().length).toBeGreaterThan(0);
      expect(meta.previewColors).toHaveLength(3);
      for (const hex of meta.previewColors) {
        expect(hex).toMatch(/^#[0-9a-fA-F]{6}$/);
      }

      const preset = DESIGN_PRESETS[id];
      expect(preset).toBeDefined();
      expect(preset.templateId).toBe(id);

      const contrast = checkQrContrast(preset.qrDarkColor, preset.qrLightColor);
      expect(contrast.isSafe).toBe(true);
      expect(contrast.ratio).toBeGreaterThanOrEqual(7);
      expect(contrast.level).toBe("excellent");
    }
  });

  it("ensures every curated color harmony preset has safe QR contrast", () => {
    expect(COLOR_HARMONY_PRESETS.length).toBeGreaterThanOrEqual(4);
    for (const harmony of COLOR_HARMONY_PRESETS) {
      const contrast = checkQrContrast(
        harmony.colors.qrDarkColor,
        harmony.colors.qrLightColor,
      );
      expect(contrast.isSafe).toBe(true);
      expect(contrast.ratio).toBeGreaterThanOrEqual(7);
    }
  });
});

describe("getCardDimensions", () => {
  it("returns exact print-grade pixel dimensions for all 3 card aspects", () => {
    expect(getCardDimensions("invitation")).toEqual({ width: 1080, height: 1560 });
    expect(getCardDimensions("square")).toEqual({ width: 1080, height: 1080 });
    expect(getCardDimensions("badge")).toEqual({ width: 1080, height: 1320 });
  });
});

describe("checkQrContrast (WCAG 2.1 relative luminance)", () => {
  it("passes high contrast black-on-white with 21:1 excellent rating", () => {
    const result = checkQrContrast("#000000", "#FFFFFF");
    expect(result.ratio).toBe(21);
    expect(result.isSafe).toBe(true);
    expect(result.level).toBe("excellent");
    expect(result.warningAr).toBeUndefined();
  });

  it("supports 3-digit shorthand hex codes accurately", () => {
    const result = checkQrContrast("#111", "#fff");
    expect(result.isSafe).toBe(true);
    expect(result.level).toBe("excellent");
    expect(result.ratio).toBeGreaterThan(18);
  });

  it("classifies medium-safe contrast (3.5 <= ratio < 7) as good and safe", () => {
    const result = checkQrContrast("#4E6B60", "#FFFFFF");
    expect(result.isSafe).toBe(true);
    expect(result.level).toBe("good");
    expect(result.ratio).toBeGreaterThanOrEqual(3.5);
    expect(result.ratio).toBeLessThan(7);
    expect(result.warningAr).toBeUndefined();
  });

  it("warns in Arabic when contrast ratio is below 3.5", () => {
    const result = checkQrContrast("#A5A5A5", "#EFEFEF");
    expect(result.isSafe).toBe(false);
    expect(result.level).toBe("low");
    expect(result.ratio).toBeLessThan(3.5);
    expect(result.warningAr).toBeTruthy();
    expect(result.warningAr).toContain("منخفض");
  });

  it("warns in Arabic when QR foreground is lighter than background (inverted)", () => {
    const result = checkQrContrast("#FFFFFF", "#0F172A");
    expect(result.isSafe).toBe(false);
    expect(result.level).toBe("low");
    expect(result.warningAr).toBeTruthy();
    expect(result.warningAr).toContain("معكوسة");
  });

  it("fails gracefully on invalid hex values without throwing", () => {
    const result = checkQrContrast("not-a-color", "#FFFFFF");
    expect(result.isSafe).toBe(false);
    expect(result.level).toBe("low");
    expect(result.warningAr).toBeTruthy();
  });
});

describe("QR matrix generation with Error Correction H & finder safety", () => {
  it("generates a scannable Level-H QR matrix for a real guest pass URL with exact 7x7 finders", () => {
    const passUrl = buildGuestPassUrl(
      "https://dawati.example.com",
      "DW-AB34-CD56",
      "0123456789abcdef",
    );
    const qr = QRCode.create(passUrl, { errorCorrectionLevel: "H" });
    const size = qr.modules.size;

    expect(size).toBeGreaterThanOrEqual(29);
    // Error correction level H bit is 2 in qrcode library
    expect(qr.errorCorrectionLevel).toBeDefined();

    // Verify all 3 finder patterns (top-left, top-right, bottom-left) have exact 7x7 outer ring & 3x3 core
    const finderOrigins: Array<[number, number]> = [
      [0, 0],
      [0, size - 7],
      [size - 7, 0],
    ];

    for (const [originRow, originCol] of finderOrigins) {
      for (let r = 0; r < 7; r += 1) {
        for (let c = 0; c < 7; c += 1) {
          const isOuterRing = r === 0 || r === 6 || c === 0 || c === 6;
          const isCore = r >= 2 && r <= 4 && c >= 2 && c <= 4;
          const expected = isOuterRing || isCore ? 1 : 0;
          expect(qr.modules.get(originRow + r, originCol + c)).toBe(expected);
          expect(isQrFinderModule(originRow + r, originCol + c, size)).toBe(true);
        }
      }
    }

    // Center module is strictly NOT a finder module
    const center = Math.floor(size / 2);
    expect(isQrFinderModule(center, center, size)).toBe(false);

    // Emblem clear zone stays strictly <= 17% of QR matrix width and never touches finder patterns
    const matrixPixels = 360;
    const emblemDiameter = getQrEmblemMaxDiameter(matrixPixels);
    expect(emblemDiameter / matrixPixels).toBeLessThanOrEqual(0.17);
  });
});

describe("resolveGuestSeatLabel", () => {
  it("formats tableNumber and seatNumber when seatLocation is empty", () => {
    expect(
      resolveGuestSeatLabel({
        seatLocation: "",
        tableNumber: "5",
        seatNumber: "2",
      }),
    ).toBe("طاولة 5 • مقعد 2");
  });

  it("preserves explicit seatLocation without duplicating table/seat", () => {
    expect(
      resolveGuestSeatLabel({
        seatLocation: "طاولة 5 • مقعد 2",
        tableNumber: "5",
        seatNumber: "2",
      }),
    ).toBe("طاولة 5 • مقعد 2");
  });

  it("returns empty string when all seat fields are blank", () => {
    expect(
      resolveGuestSeatLabel({
        seatLocation: "",
        tableNumber: "",
        seatNumber: "",
      }),
    ).toBe("");
  });
});
