import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Boston place search (in development)",
  description: "Free, open-data place search for Boston. Under construction.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
