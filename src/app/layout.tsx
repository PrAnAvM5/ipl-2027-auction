import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { preconnect } from "react-dom";
import { supabasePublicConfig } from "@/lib/env";
import "./globals.css";

/** Rubik, served by us so no other site sees who visits. The rupee sign lives in a file of its own. */
const rubik = localFont({ src: "./fonts/rubik.woff2", weight: "300 900", variable: "--rubik", display: "swap" });
const rupee = localFont({ src: "./fonts/rubik-rupee.woff2", weight: "300 900", variable: "--rupee", display: "swap", adjustFontFallback: false, declarations: [{ prop: "unicode-range", value: "U+20B9" }] });

export const metadata: Metadata = {
  title: "IPL 2027 Auction",
  description: "Private IPL auction leagues for friends.",
};

export const viewport: Viewport = {
  themeColor: "#14163a",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content", // the message box stays above the phone's keyboard
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  // Phones talk to the database themselves; shaking hands early saves them that wait.
  const db = supabasePublicConfig()?.url;
  if (db) preconnect(db, { crossOrigin: "anonymous" });
  return (
    <html lang="en" className={`${rubik.variable} ${rupee.variable}`}>
      <body>{children}</body>
    </html>
  );
}
