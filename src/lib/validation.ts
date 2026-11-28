import { z } from "zod";

const hexColorSchema = z
  .string()
  .trim()
  .regex(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, "لون غير صالح (استخدم صيغة Hex مثل #B8892E)");

export const eventTypeSchema = z.enum(["wedding", "party"]);

export const templateIdSchema = z.enum([
  "royal-gold",
  "midnight-gala",
  "emerald-botanical",
  "blush-rose",
  "minimal-chic",
  "festive-party",
]);

export const qrDotStyleSchema = z.enum(["square", "rounded", "dots", "diamond"]);

export const qrEyeStyleSchema = z.enum(["square", "rounded", "extra-rounded"]);

export const qrEmblemSchema = z.enum(["none", "rings", "heart", "initials", "party"]);

export const cardBorderStyleSchema = z.enum(["ornate", "double", "minimal", "arch"]);

export const cardFontFamilySchema = z.enum(["amiri", "cairo", "tajawal", "aref-ruqaa"]);

export const cardAspectSchema = z.enum(["invitation", "square", "badge"]);

export const designConfigSchema = z.object({
  templateId: templateIdSchema,
  backgroundColor: hexColorSchema,
  surfaceColor: hexColorSchema,
  accentColor: hexColorSchema,
  textColor: hexColorSchema,
  mutedTextColor: hexColorSchema,
  qrDarkColor: hexColorSchema,
  qrLightColor: hexColorSchema,
  qrDotStyle: qrDotStyleSchema,
  qrEyeStyle: qrEyeStyleSchema,
  qrEmblem: qrEmblemSchema,
  borderStyle: cardBorderStyleSchema,
  fontFamily: cardFontFamilySchema,
  cardAspect: cardAspectSchema,
  headerPhrase: z.string().trim().max(160),
  qrCaption: z.string().trim().max(120),
  showDate: z.boolean(),
  showHall: z.boolean(),
  showSeat: z.boolean(),
  showVerifiedSeal: z.boolean(),
});

export const designConfigPatchSchema = designConfigSchema.partial();

export const createEventSchema = z
  .object({
    eventType: eventTypeSchema.default("wedding"),
    groomName: z.string().trim().max(100).default(""),
    brideName: z.string().trim().max(100).default(""),
    eventTitle: z.string().trim().max(160).default(""),
    hallName: z.string().trim().min(1, "اسم القاعة مطلوب").max(160),
    eventDate: z.string().trim().max(40).default(""),
    eventTime: z.string().trim().max(40).default(""),
    welcomeNote: z.string().trim().max(500).default(""),
    design: designConfigPatchSchema.optional(),
  })
  .refine(
    (val) =>
      val.eventTitle.length > 0 ||
      val.groomName.length > 0 ||
      val.brideName.length > 0,
    {
      message: "يرجى إدخال عنوان المناسبة أو اسم العريس/العروسة",
      path: ["eventTitle"],
    },
  );

export const updateEventSchema = z.object({
  eventType: eventTypeSchema.optional(),
  groomName: z.string().trim().max(100).optional(),
  brideName: z.string().trim().max(100).optional(),
  eventTitle: z.string().trim().max(160).optional(),
  hallName: z.string().trim().min(1, "اسم القاعة مطلوب").max(160).optional(),
  eventDate: z.string().trim().max(40).optional(),
  eventTime: z.string().trim().max(40).optional(),
  welcomeNote: z.string().trim().max(500).optional(),
  design: designConfigPatchSchema.optional(),
});

export const guestItemFieldsSchema = z.object({
  guestName: z.string().trim().min(1, "اسم الضيف مطلوب").max(120),
  seatLocation: z.string().trim().max(120).default(""),
  tableNumber: z.string().trim().max(40).default(""),
  seatNumber: z.string().trim().max(40).default(""),
  category: z.string().trim().max(60).default("عام"),
  phone: z.string().trim().max(40).default(""),
  notes: z.string().trim().max(300).default(""),
});

export const createGuestSchema = guestItemFieldsSchema.extend({
  eventId: z.string().trim().min(1, "معرف المناسبة مطلوب"),
});

export const bulkCreateGuestsSchema = z.object({
  eventId: z.string().trim().min(1, "معرف المناسبة مطلوب"),
  guests: z
    .array(guestItemFieldsSchema)
    .min(1, "يرجى إضافة ضيف واحد على الأقل")
    .max(500, "الحد الأقصى 500 ضيف في الدفعة الواحدة"),
});

export const updateGuestSchema = z.object({
  guestName: z.string().trim().min(1, "اسم الضيف لا يمكن أن يكون فارغاً").max(120).optional(),
  seatLocation: z.string().trim().max(120).optional(),
  tableNumber: z.string().trim().max(40).optional(),
  seatNumber: z.string().trim().max(40).optional(),
  category: z.string().trim().max(60).optional(),
  phone: z.string().trim().max(40).optional(),
  notes: z.string().trim().max(300).optional(),
});

export const checkInSchema = z.object({
  payload: z.string().trim().min(1, "يرجى إدخال أو مسح كود QR"),
  mode: z.enum(["checkin", "verify_only"]).default("checkin"),
  eventId: z.string().trim().min(1).optional(),
});

export function formatZodError(error: z.ZodError): string {
  const first = error.issues[0];
  if (!first) {
    return "بيانات غير صالحة";
  }
  return first.message || "بيانات غير صالحة";
}
