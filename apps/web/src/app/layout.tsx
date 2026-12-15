import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans_Arabic, Readex_Pro } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { dirOf } from "@/i18n/config";
import { LocaleSync } from "@/lib/locale";
import "@places/ui/src/app.css";
import "@places/ui/src/modern.css"; // the modern look from the client's references, on top of app.css
import "@places/ui/src/mobile.css"; // phones last, so their layout wins
import "@places/ui/src/ltr.css"; // English: the few right-to-left rules mirrored
import "./app.css";

// The fonts are served from our own origin (next/font downloads them at build time). A <link> to Google Fonts held
// every page blank until fonts.googleapis.com answered: ~0.6 s each load, far longer on a slow office connection.
const readex = Readex_Pro({ subsets: ["arabic", "latin"], display: "swap", variable: "--font-readex" });
const plexArabic = IBM_Plex_Sans_Arabic({ subsets: ["arabic", "latin"], weight: ["400", "500", "600", "700"], display: "swap", variable: "--font-plex-arabic" });
const plexMono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500", "600"], display: "swap", variable: "--font-plex-mono" });

export const metadata: Metadata = { title: "Places ERP", manifest: "/manifest.webmanifest", icons: { icon: "/brand/favicon.png", apple: "/brand/icon-192.png" } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#111111" };

/** Light only for now (client decision); the dark tokens stay in app.css for later. */
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // the person's language (cookie, Arabic by default) sets the whole page's direction
  const locale = await getLocale();
  return (
    <html lang={locale} dir={dirOf(locale)} data-theme="light" className={`${readex.variable} ${plexArabic.variable} ${plexMono.variable}`}>
      <body><NextIntlClientProvider messages={await getMessages()}><LocaleSync />{children}</NextIntlClientProvider></body>
    </html>
  );
}
