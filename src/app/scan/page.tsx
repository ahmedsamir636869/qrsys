import type { Metadata } from "next";

import { GateScanPageClient } from "@/components/GateScanner";
import { storage } from "@/lib/storage";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "بوابة المسح وتسجيل الدخول | دعوتي QR",
  description:
    "شاشة البوابة المباشرة لمسح رموز QR للدعوات والتحقق من هوية الضيوف ومكان الكرسي فورياً.",
};

export default async function ScanPage() {
  const events = await storage.listEvents();
  return <GateScanPageClient initialEvents={events} />;
}
