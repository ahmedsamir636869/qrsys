import type { Metadata } from "next";
import {
  Amiri,
  Aref_Ruqaa,
  Cairo,
  Playfair_Display,
  Tajawal,
} from "next/font/google";
import type { ReactNode } from "react";

import "./globals.css";

const cairo = Cairo({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-cairo",
  display: "swap",
});

const amiri = Amiri({
  subsets: ["arabic", "latin"],
  weight: ["400", "700"],
  variable: "--font-amiri",
  display: "swap",
});

const tajawal = Tajawal({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "700", "800"],
  variable: "--font-tajawal",
  display: "swap",
});

const arefRuqaa = Aref_Ruqaa({
  subsets: ["arabic", "latin"],
  weight: ["400", "700"],
  variable: "--font-aref-ruqaa",
  display: "swap",
});

const playfair = Playfair_Display({
  subsets: ["latin"],
  weight: ["400", "600", "700"],
  variable: "--font-playfair",
  display: "swap",
});

export const metadata: Metadata = {
  title: "دعوتي QR | نظام دعوات الأفراح والحفلات",
  description:
    "نظام احترافي لتصميم دعوات الأفراح والحفلات برموز QR موثّقة وتسجيل دخول الضيوف بسرعة وأمان.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html
      lang="ar"
      dir="rtl"
      className={`${cairo.variable} ${amiri.variable} ${tajawal.variable} ${arefRuqaa.variable} ${playfair.variable}`}
    >
      <body className="min-h-screen bg-[#faf7f2] font-sans text-[#1f1a15] antialiased">
        {children}
      </body>
    </html>
  );
}
