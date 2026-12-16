import type { Metadata } from "next";
import { Inter } from "next/font/google";

import { Suspense } from "react";

import { Announcer } from "@/components/site/Announcer";
import { LiveFooter } from "@/components/site/LiveFooter";
import { RouteFocus } from "@/components/site/RouteFocus";
import { SiteFooter } from "@/components/site/SiteFooter";
import { SiteShell } from "@/components/site/SiteShell";
import { THEME_SCRIPT } from "@/lib/site/theme";

import siteIcon from "@/assets/icon.svg";

import "./globals.css";

// Under the SIL Open Font License 1.1 (decision 7.1). next/font fetches it at build time and
// serves it from the site, so a visitor's browser never asks Google. Code-like terms use the
// device's own monospace font (decision F.16).
const inter = Inter({ subsets: ["latin"], display: "swap", variable: "--font-inter" });

export const metadata: Metadata = {
  title: { default: "bostonbites", template: "%s · bostonbites" },
  description: "Search Boston food and drink in plain words, and see why each place matched.",
  // Imported, so it's served from /_next/static/ and cached for good: browsers fetch the icon
  // on every page, and the rate limit doesn't count that path (lib/site/rate-limit.mjs).
  icons: { icon: { url: siteIcon.src, type: "image/svg+xml" } },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The head script may set data-theme before React loads, so <html> differs from the
    // server's on purpose (night mode, lib/site/theme.ts).
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        {/* Controls that need scripts keep their space while scripts load, so nothing moves
            when they appear; without scripts they take no space at all. */}
        <noscript>
          <style>{".js-only{display:none}"}</style>
        </noscript>
      </head>
      <body className="flex min-h-screen flex-col">
        <SiteShell
          footer={
            <Suspense fallback={<SiteFooter dates={null} />}>
              <LiveFooter />
            </Suspense>
          }
        >
          {children}
        </SiteShell>
        {/* The one live region for a page's status line (lib/site/announce.ts). */}
        <Announcer />
        {/* Reads the URL, so it renders after scripts load; no fallback is needed. */}
        <Suspense fallback={null}>
          <RouteFocus />
        </Suspense>
      </body>
    </html>
  );
}
