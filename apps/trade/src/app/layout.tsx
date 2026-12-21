import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { Providers } from "@/components/providers";
import { ThemeProvider } from "@/components/ThemeProvider";
import { currentBrandProfile } from "@/lib/branding";
import "./globals.css";

// Same font variables the platform design system expects (globals.css
// reads --font-sans-loaded / --font-mono-loaded in its @theme block).
const sans = Inter({ subsets: ["latin"], display: "swap", variable: "--font-sans-loaded" });
const mono = JetBrains_Mono({ subsets: ["latin"], display: "swap", variable: "--font-mono-loaded" });

export async function generateMetadata(): Promise<Metadata> {
  const brand = await currentBrandProfile();
  return {
    title: `${brand.name} Trade`,
    description: "Trading terminal",
    icons: {
      icon: "/brand/icon.svg",
      shortcut: "/brand/icon.svg",
      apple: "/brand/icon.svg",
    },
  };
}

/*
  Applies the persisted theme (blckforest-theme cookie, falling back to
  localStorage) before first paint so the dim palette never flashes. Mirrors
  the web app's script and must stay a plain string — no JSX — so it
  serializes verbatim.
*/
const themeNoFlashScript = `(function(){try{var t=document.cookie.match(/blckforest-theme=(\\w+)/);t=t?t[1]:localStorage.getItem('blckforest-theme');if(t==='dim'){document.documentElement.classList.add('dim');}}catch(e){}})();`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  const messages = await getMessages();
  // Per-domain brand resolved from the request Host through the domain
  // registry (allowlisted). Passed to the client provider so Logo, the
  // account shell, and QrCode render this family's brand instead of the
  // primary fallback. The gbfxs design key additionally scopes the app
  // surface class — same allowlisted switch the web app's root layout uses.
  const brand = await currentBrandProfile();
  return (
    <html lang={locale} suppressHydrationWarning className={`${sans.variable} ${mono.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeNoFlashScript }} />
      </head>
      <body
        className={`bg-canvas text-text antialiased${brand.landingTemplate === "gbfxs" ? " gbfxs-app" : ""}`}
      >
        <ThemeProvider>
          <NextIntlClientProvider locale={locale} messages={messages}>
            <Providers brand={brand}>{children}</Providers>
          </NextIntlClientProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
