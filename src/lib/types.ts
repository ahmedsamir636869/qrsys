export type EventType = "wedding" | "party";

export type TemplateId =
  | "royal-gold"
  | "midnight-gala"
  | "emerald-botanical"
  | "blush-rose"
  | "minimal-chic"
  | "festive-party";

export type QrDotStyle = "square" | "rounded" | "dots" | "diamond";

export type QrEyeStyle = "square" | "rounded" | "extra-rounded";

export type QrEmblem = "none" | "rings" | "heart" | "initials" | "party";

export type CardBorderStyle = "ornate" | "double" | "minimal" | "arch";

export type CardFontFamily = "amiri" | "cairo" | "tajawal" | "aref-ruqaa";

export type CardAspect = "invitation" | "square" | "badge";

export interface DesignConfig {
  templateId: TemplateId;
  backgroundColor: string;
  surfaceColor: string;
  accentColor: string;
  textColor: string;
  mutedTextColor: string;
  qrDarkColor: string;
  qrLightColor: string;
  qrDotStyle: QrDotStyle;
  qrEyeStyle: QrEyeStyle;
  qrEmblem: QrEmblem;
  borderStyle: CardBorderStyle;
  fontFamily: CardFontFamily;
  cardAspect: CardAspect;
  headerPhrase: string;
  qrCaption: string;
  showDate: boolean;
  showHall: boolean;
  showSeat: boolean;
  showVerifiedSeal: boolean;
}

export interface EventRecord {
  id: string;
  eventType: EventType;
  groomName: string;
  brideName: string;
  eventTitle: string;
  hallName: string;
  eventDate: string;
  eventTime: string;
  welcomeNote: string;
  design: DesignConfig;
  createdAt: string;
  updatedAt: string;
}

export interface EventStats {
  totalGuests: number;
  checkedInCount: number;
  pendingCount: number;
  attendanceRate: number;
}

export type EventWithStats = EventRecord & { stats: EventStats };

export type ScanOutcome =
  | "verified_entry"
  | "already_checked_in"
  | "invalid_signature"
  | "undo_checkin";

export interface ScanLogEntry {
  id: string;
  timestamp: string;
  outcome: ScanOutcome;
  note: string;
}

export interface GuestRecord {
  id: string;
  eventId: string;
  guestName: string;
  seatLocation: string;
  tableNumber: string;
  seatNumber: string;
  category: string;
  phone: string;
  notes: string;
  code: string;
  signature: string;
  checkedIn: boolean;
  checkedInAt: string | null;
  scanCount: number;
  scanHistory: ScanLogEntry[];
  createdAt: string;
  updatedAt: string;
}

export type CheckInStatus =
  | "SUCCESS_CHECKED_IN"
  | "VERIFIED_NOT_CHECKED_IN"
  | "ALREADY_CHECKED_IN"
  | "INVALID_SIGNATURE"
  | "NOT_FOUND";

export type CheckInMode = "checkin" | "verify_only";

export interface CheckInResult {
  status: CheckInStatus;
  verifiedOwner: boolean;
  message: string;
  guest?: GuestRecord;
  event?: EventRecord;
  checkedInAt?: string | null;
  previousCheckInAt?: string | null;
}

export interface RecentScanItem {
  id: string;
  timestamp: string;
  outcome: ScanOutcome;
  note: string;
  guestId: string;
  guestName: string;
  seatLocation: string;
  code: string;
}

export interface CreateEventInput {
  eventType?: EventType;
  groomName?: string;
  brideName?: string;
  eventTitle?: string;
  hallName: string;
  eventDate?: string;
  eventTime?: string;
  welcomeNote?: string;
  design?: Partial<DesignConfig>;
}

export interface UpdateEventInput {
  eventType?: EventType;
  groomName?: string;
  brideName?: string;
  eventTitle?: string;
  hallName?: string;
  eventDate?: string;
  eventTime?: string;
  welcomeNote?: string;
  design?: Partial<DesignConfig>;
}

export interface CreateGuestInput {
  eventId: string;
  guestName: string;
  seatLocation?: string;
  tableNumber?: string;
  seatNumber?: string;
  category?: string;
  phone?: string;
  notes?: string;
}

export type BulkGuestItemInput = Omit<CreateGuestInput, "eventId">;

export interface UpdateGuestInput {
  guestName?: string;
  seatLocation?: string;
  tableNumber?: string;
  seatNumber?: string;
  category?: string;
  phone?: string;
  notes?: string;
}

export interface GuestListFilter {
  search?: string;
  status?: "all" | "checked_in" | "pending";
  category?: string;
}

export interface CreateGuestResult {
  guest: GuestRecord;
  seatWarning?: string;
}

export interface BulkCreateGuestsResult {
  guests: GuestRecord[];
  seatWarnings: string[];
}

export interface CheckInInput {
  payload: string;
  mode?: CheckInMode;
  eventId?: string;
}

export interface PassLookupResult {
  guest: GuestRecord;
  event: EventRecord;
  signatureProvided: boolean;
  signatureValid: boolean;
  verifiedOwner: boolean;
}

export interface ApiSuccessResponse<T> {
  ok: true;
  data: T;
}

export interface ApiErrorResponse {
  ok: false;
  error: string;
  details?: unknown;
}

export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;
