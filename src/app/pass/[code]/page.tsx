import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, QrCode, ScanLine, ShieldX } from "lucide-react";

import { PublicPassView } from "@/components/PublicPassView";
import { storage } from "@/lib/storage";

export const dynamic = "force-dynamic";

interface PassPageProps {
  params: Promise<{ code: string }>;
  searchParams: Promise<{
    sig?: string | string[];
    signature?: string | string[];
  }>;
}

function extractFirstString(value?: string | string[]): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (Array.isArray(value) && typeof value[0] === "string") {
    const trimmed = value[0].trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  return undefined;
}

function safeDecodeParam(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export async function generateMetadata({
  params,
  searchParams,
}: PassPageProps): Promise<Metadata> {
  const { code } = await params;
  const sp = await searchParams;
  const decodedCode = safeDecodeParam(code);
  const sig = extractFirstString(sp.sig) ?? extractFirstString(sp.signature);

  const result = await storage.lookupPass(decodedCode, sig);

  if (!result) {
    return {
      title: "الدعوة غير موجودة | دعوتي QR",
      description: "تعذر العثور على بطاقة الدعوة المطلوبة.",
    };
  }

  return {
    title: `بطاقة دعوة ${result.guest.guestName} | دعوتي QR`,
    description: `دعوة رسمية لحضور ${result.event.eventTitle} في ${result.event.hallName}.`,
  };
}

export default async function PassPage({
  params,
  searchParams,
}: PassPageProps) {
  const { code } = await params;
  const sp = await searchParams;
  const decodedCode = safeDecodeParam(code);
  const sig = extractFirstString(sp.sig) ?? extractFirstString(sp.signature);

  const result = await storage.lookupPass(decodedCode, sig);

  if (!result) {
    return (
      <div className="min-h-screen bg-[#faf7f2] text-[#1f1a15]">
        <header className="border-b border-[#e7dfd3] bg-white">
          <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3.5 sm:px-6">
            <div className="flex items-center gap-2.5">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#1f1a15] text-[#e8c67a]">
                <QrCode className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="text-base font-black text-[#1f1a15]">
                دعوتي QR
              </span>
            </div>
            <Link
              href="/"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#d8c8ad] bg-white px-4 py-2 text-sm font-bold text-[#1f1a15] transition hover:bg-[#faf7f2] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e]"
            >
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
              <span>لوحة التحكم</span>
            </Link>
          </div>
        </header>

        <main className="mx-auto flex max-w-xl flex-col items-center justify-center px-4 py-16 text-center sm:px-6">
          <div className="w-full rounded-3xl border-2 border-rose-200 bg-white p-8 shadow-sm">
            <div className="mx-auto mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-rose-50 text-rose-600 ring-1 ring-rose-200">
              <ShieldX className="h-10 w-10" aria-hidden="true" />
            </div>

            <h1 className="text-2xl font-black text-[#1f1a15]">
              الدعوة غير موجودة أو غير صالحة
            </h1>

            <p className="mt-3 text-sm leading-relaxed text-[#6b5e50]">
              لم نتمكن من العثور على بطاقة دعوة مطابقة لهذا الرابط أو الكود.
              تأكد من صحة رمز الدعوة أو تواصل مع منظم الحفل.
            </p>

            {decodedCode.trim().length > 0 && (
              <div className="mt-4 inline-block rounded-xl border border-[#e7dfd3] bg-[#faf7f2] px-4 py-2 text-xs font-bold text-[#4a3f35]">
                الكود المطلوب:{" "}
                <span dir="ltr" className="font-mono text-[#1f1a15]">
                  {decodedCode}
                </span>
              </div>
            )}

            <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:justify-center">
              <Link
                href="/scan"
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#1f1a15] px-5 py-3 text-sm font-extrabold text-white transition hover:bg-[#342c24] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e]"
              >
                <ScanLine
                  className="h-4 w-4 text-[#e8c67a]"
                  aria-hidden="true"
                />
                <span>فتح بوابة المسح</span>
              </Link>
              <Link
                href="/"
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#d8c8ad] bg-[#faf7f2] px-5 py-3 text-sm font-extrabold text-[#1f1a15] transition hover:bg-[#f2eadc] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8892e]"
              >
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
                <span>العودة إلى لوحة التحكم</span>
              </Link>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return <PublicPassView initialPass={result} rawSig={sig ?? null} />;
}
