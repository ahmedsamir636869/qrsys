# إعداد قاعدة بيانات Supabase لمشروع «دعوتي QR»

تم ربط المشروع بـ Supabase (`@supabase/supabase-js` و `@supabase/ssr`) مع نظام تبديل تلقائي ذكي:

- عندما تكون جداول قاعدة البيانات جاهزة في Supabase، يعمل النظام مباشرة على **PostgreSQL** مع دالة تسجيل دخول ذرية (`atomic_checkin_guest`) تمنع الدخول المكرر حتى مع المسح المتزامن من عدة هواتف.
- إذا لم تكن الجداول قد أُنشئت بعد، يعمل النظام مؤقتاً وبشفافية تامة على التخزين المحلي الآمن (`data/qr-system-db.json`) ويعيد فحص Supabase تلقائياً كل 15 ثانية؛ وبمجرد تشغيل ملف الـ SQL أدناه يتحول النظام فوراً إلى Supabase **دون الحاجة لإعادة التشغيل**.

---

## 1. تطبيق جدول قاعدة البيانات (SQL Migration)

1. افتح لوحة تحكم مشروعك في Supabase وانتقل إلى **SQL Editor**:
   - `https://supabase.com/dashboard/project/yxtrcklufqhiluzefqwu/sql/new`
2. انسخ محتوى ملف الهجرة التالي بالكامل:
   - [`supabase/migrations/20261128000001_qr_system_schema.sql`](./supabase/migrations/20261128000001_qr_system_schema.sql)
   - *(أو انسخه مباشرة من استجابة المسار `GET /api/storage-status` في الحقل `data.migrationSql`)*
3. الصق الكود في **SQL Editor** واضغط **Run**.
   - الملف **Idempotent** بالكامل (يمكن إعادة تشغيله بأمان في أي وقت دون فقدان بيانات).
   - يقوم بإنشاء الجداول الثلاثة (`public.events`, `public.guests`, `public.scan_logs`) والفهارس ودوال RPC الذرية (`atomic_checkin_guest`, `record_guest_scan_attempt`, `undo_guest_checkin`) وسياسات RLS.

### التحقق الفوري
بعد الضغط على **Run**، افتح:
- `GET http://localhost:3000/api/storage-status`

ستجد:
```json
{
  "ok": true,
  "data": {
    "mode": "supabase",
    "supabaseConfigured": true,
    "tablesReady": true,
    "projectHost": "yxtrcklufqhiluzefqwu.supabase.co"
  }
}
```
وعند أول زيارة للوحة التحكم سيبذر النظام تلقائياً مناسبة زفاف عربية تجريبية مع 4 ضيوف بتواقيع HMAC حقيقية إذا كان جدول `events` فارغاً.

---

## 2. متغيرات البيئة (`.env.local`)

الملف `.env.local` مستبعد من Git (`.gitignore`) ويحتوي على:

```env
NEXT_PUBLIC_SUPABASE_URL=https://yxtrcklufqhiluzefqwu.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
QR_SECRET=<64-char-random-hex-secret>
```

- **`QR_SECRET`**: مفتاح سري ثابت لتوقيع والتحقق من رموز QR عبر HMAC-SHA256 بحيث تبقى الدعوات صالحة بعد إعادة التشغيل أو النشر على Vercel/Serverless.
- **`QR_STORAGE_MODE=local`** *(اختياري)*: لتشغيل التطبيق محلياً فقط وتجاهل Supabase مؤقتاً.
- راجع [`.env.example`](./.env.example) لقالب الإعدادات بدون أسرار.

---

## 3. تفعيل مصادقة Supabase MCP في Antigravity (اختياري)

لكي يتمكن المساعد البرمجي من تنفيذ أوامر SQL وفحص الجداول مباشرة من داخل Antigravity:

1. تأكد من وجود خادم `supabase` في ملف إعدادات MCP (`~/.gemini/antigravity/mcp_config.json`) مرتبطاً بـ `project_ref=yxtrcklufqhiluzefqwu` (أو عنوان Supabase MCP الرسمي `https://mcp.supabase.com/mcp?project_ref=yxtrcklufqhiluzefqwu`).
2. من داخل **Antigravity Plugins / MCP Manager** اضغط **Sign in / Reconnect** لخادم Supabase MCP وأكمل مصادقة OAuth بحساب Supabase الذي يملك المشروع `yxtrcklufqhiluzefqwu`.
3. بعد إتمام المصادقة، يمكن للأدوات تنفيذ الهجرات وفحص الجداول مباشرة من الجلسة.

---

## 4. تأمين سياسات RLS عند إضافة حسابات منظمين لاحقاً

حالياً تسمح سياسات RLS لدوري `anon` و `authenticated` بالوصول الكامل لتسهيل عمل لوحة التحكم بدون تسجيل دخول إجباري. عند إضافة مصادقة المستخدمين (Supabase Auth) مستقبلاً:
- أضف عمود `owner_id uuid REFERENCES auth.users(id)` إلى جدول `public.events`.
- قيّد سياسات `events`, `guests`, `scan_logs` بشرط `auth.uid() = owner_id` مع الإبقاء على وصول قراءة محدد لمسار بطاقة الضيف العامة `/pass/[code]`.
