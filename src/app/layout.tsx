import type { Metadata, Viewport } from "next";
import type { CSSProperties } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import { PWAProvider } from "@/components/pwa-provider";
import { KeyboardAvoidance } from "@/components/keyboard-avoidance";
import { getCookieThemeConfig } from "@/lib/theme/server-theme";
import { resolveThemeTokens, tokensToCssVars } from "@/lib/theme/color-math";
import "./globals.css";

// Analytics + Sentry placeholder — install @vercel/analytics & @sentry/nextjs when ready
// import { Analytics } from "@vercel/analytics/next";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Voney — Money Manager",
  description:
    "A mobile-first personal money manager. Track income, expenses, budgets, and accounts.",
  applicationName: "Voney",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Voney",
  },
  formatDetection: {
    telephone: false,
  },
  icons: {
    icon: "/favicon.ico",
    apple: "/icons/icon.svg",
  },
};

export async function generateViewport(): Promise<Viewport> {
  const config = await getCookieThemeConfig();
  const tokens = resolveThemeTokens(config);
  return {
    width: "device-width",
    initialScale: 1,
    maximumScale: 5,
    viewportFit: "cover",
    themeColor: tokens.metaColor,
    interactiveWidget: "resizes-content",
  };
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const config = await getCookieThemeConfig();
  const cssVars = tokensToCssVars(resolveThemeTokens(config));

  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      style={cssVars as CSSProperties}
    >
      <body className="min-h-full flex flex-col bg-background text-foreground">
        <KeyboardAvoidance />
        <PWAProvider>{children}</PWAProvider>
        {/* <Analytics /> */}
      </body>
    </html>
  );
}
