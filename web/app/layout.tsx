import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";

import { Suspense } from "react";

import { Announcer } from "@/components/site/Announcer";
import { LiveFooter } from "@/components/site/LiveFooter";
import { RouteFocus } from "@/components/site/RouteFocus";
import { SiteFooter } from "@/components/site/SiteFooter";
import { SiteShell } from "@/components/site/SiteShell";

import siteIcon from "@/assets/icon.svg";

import "./globals.css";

// Both under the SIL Open Font License 1.1 (decision 7.1). next/font fetches them at
// build time and serves them from the site, so a visitor's browser never asks Google.
const inter = Inter({ subsets: ["latin"], display: "swap", variable: "--font-inter" });
const mono = JetBrains_Mono({ subsets: ["latin"], display: "swap", variable: "--font-jetbrains" });

export const metadata: Metadata = {
  title: { default: "bostonbites", template: "%s · bostonbites" },
  description: "Search Boston food and drink in plain words, and see why each place matched.",
  // Imported, so it's served from /_next/static/ and cached for good: browsers fetch the icon
  // on every page, and the rate limit doesn't count that path (lib/site/rate-limit.mjs).
  icons: { icon: { url: siteIcon.src, type: "image/svg+xml" } },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} ${mono.variable}`}>
      <head>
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
