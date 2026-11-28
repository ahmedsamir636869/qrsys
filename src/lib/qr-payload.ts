export interface ParsedQrPayload {
  code: string | null;
  sig: string | null;
  raw: string;
}

const ARABIC_INDIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const EASTERN_ARABIC_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

const CANONICAL_CODE_REGEX = /^DW[-_\s]?([A-Z0-9]{4})[-_\s]?([A-Z0-9]{4})$/i;
const SAFE_CODE_REGEX = /^[A-Z0-9][A-Z0-9_-]{2,39}$/;

function normalizeUnicodeInput(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    const arabicIdx = ARABIC_INDIC_DIGITS.indexOf(ch);
    if (arabicIdx !== -1) {
      out += String(arabicIdx);
      continue;
    }
    const easternIdx = EASTERN_ARABIC_DIGITS.indexOf(ch);
    if (easternIdx !== -1) {
      out += String(easternIdx);
      continue;
    }
    out += ch;
  }

  return out
    .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, "")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\u00A0/g, " ")
    .trim();
}

function normalizeCodeCandidate(value: string | null | undefined, strictBare = false): string | null {
  if (!value) {
    return null;
  }
  const cleaned = normalizeUnicodeInput(value).replace(/\s+/g, " ").trim();
  if (!cleaned) {
    return null;
  }

  const canonical = cleaned.match(CANONICAL_CODE_REGEX);
  if (canonical) {
    return `DW-${canonical[1].toUpperCase()}-${canonical[2].toUpperCase()}`;
  }

  if (strictBare) {
    return null;
  }

  const upper = cleaned.replace(/\s+/g, "").toUpperCase();
  return SAFE_CODE_REGEX.test(upper) ? upper : null;
}

function normalizeSigCandidate(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  const cleaned = normalizeUnicodeInput(value).replace(/\s+/g, "").toLowerCase();
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Build the guest's digital invitation URL encoded in the QR code.
 * Browser-safe helper with zero Node.js dependencies.
 */
export function buildGuestPassUrl(
  origin: string,
  code: string,
  signature: string,
): string {
  const cleanOrigin = origin.trim().replace(/\/+$/, "");
  const path = `/pass/${encodeURIComponent(code)}?sig=${encodeURIComponent(signature)}`;
  return cleanOrigin ? `${cleanOrigin}${path}` : path;
}

/**
 * Build the compact offline-friendly QR payload format (`DW1:CODE:SIG`).
 */
export function buildCompactQrPayload(code: string, signature: string): string {
  return `DW1:${code}:${signature}`;
}

/**
 * Parse any supported QR payload or manual entry format into `{ code, sig, raw }`.
 * Supports:
 * 1. Full or relative URL (`/pass/CODE?sig=SIG`, `https://host/pass/CODE?sig=SIG`, `...?code=CODE&sig=SIG`)
 * 2. Compact format (`DW1:CODE:SIG`)
 * 3. JSON object (`{"code":"...","sig":"..."}` or `{"code":"...","signature":"..."}`)
 * 4. Plain guest code (`DW-XXXX-XXXX`, case/whitespace/dash tolerant)
 */
export function parseQrPayload(raw: string): ParsedQrPayload {
  const original = typeof raw === "string" ? raw : "";
  const cleaned = normalizeUnicodeInput(original);

  if (!cleaned) {
    return { code: null, sig: null, raw: original };
  }

  // 1. JSON format
  if (cleaned.startsWith("{") && cleaned.endsWith("}")) {
    try {
      const parsed: unknown = JSON.parse(cleaned);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        const rawCode = typeof record.code === "string" ? record.code : null;
        const rawSig =
          typeof record.sig === "string"
            ? record.sig
            : typeof record.signature === "string"
              ? record.signature
              : null;
        const code = normalizeCodeCandidate(rawCode, false);
        const sig = normalizeSigCandidate(rawSig);
        if (code) {
          return { code, sig, raw: original };
        }
      }
    } catch {
      // Fall through to other formats
    }
  }

  // 2. Compact format: DW1:CODE:SIG (or DW1:CODE)
  if (/^DW1:/i.test(cleaned)) {
    const parts = cleaned.split(":");
    if (parts.length >= 2) {
      const code = normalizeCodeCandidate(parts[1], false);
      const sig = normalizeSigCandidate(parts[2]);
      if (code) {
        return { code, sig, raw: original };
      }
    }
  }

  // 3. URL format (absolute, relative, or schemeless host/path)
  if (
    /^https?:\/\//i.test(cleaned) ||
    cleaned.startsWith("/") ||
    /\/pass\//i.test(cleaned) ||
    /[?&]code=/i.test(cleaned)
  ) {
    try {
      const url = /^https?:\/\//i.test(cleaned)
        ? new URL(cleaned)
        : cleaned.startsWith("/")
          ? new URL(cleaned, "https://dawati.local")
          : new URL(`https://${cleaned}`);

      const sigParam =
        url.searchParams.get("sig") ?? url.searchParams.get("signature");
      const queryCode = url.searchParams.get("code");

      let pathCode: string | null = null;
      const passMatch = url.pathname.match(/\/pass\/([^/?#]+)/i);
      if (passMatch && passMatch[1]) {
        try {
          pathCode = decodeURIComponent(passMatch[1]);
        } catch {
          pathCode = passMatch[1];
        }
      }

      const code = normalizeCodeCandidate(pathCode ?? queryCode, false);
      const sig = normalizeSigCandidate(sigParam);
      if (code) {
        return { code, sig, raw: original };
      }
    } catch {
      // Fall through to bare code parsing
    }
  }

  // 4. Plain guest code (DW-XXXX-XXXX)
  const bareCode = normalizeCodeCandidate(cleaned, true);
  if (bareCode) {
    return { code: bareCode, sig: null, raw: original };
  }

  return { code: null, sig: null, raw: original };
}

/**
 * Format table number, seat number, and seat location into a clear Arabic seat label.
 */
export function formatSeatDisplay(
  tableNumber: string,
  seatNumber: string,
  seatLocation: string,
): string {
  const loc = seatLocation.trim();
  const table = tableNumber.trim();
  const seat = seatNumber.trim();

  const parts: string[] = [];

  if (loc) {
    parts.push(loc);
  }

  if (table) {
    const hasTablePrefix = /^(طاولة|طاوله|table)/i.test(table);
    const tableLabel = hasTablePrefix ? table : `طاولة ${table}`;
    if (!loc || (!loc.includes(tableLabel) && !loc.includes(`طاولة ${table}`))) {
      parts.push(tableLabel);
    }
  }

  if (seat) {
    const hasSeatPrefix = /^(مقعد|كرسي|seat)/i.test(seat);
    const seatLabel = hasSeatPrefix ? seat : `مقعد ${seat}`;
    if (!loc || (!loc.includes(seatLabel) && !loc.includes(`مقعد ${seat}`))) {
      parts.push(seatLabel);
    }
  }

  if (parts.length === 0) {
    return "مقعد مفتوح";
  }

  return parts.join(" • ");
}
