import type { Metadata } from "next";
import "./globals.css";

// We deliberately do NOT use next/font/google here.
// next/font/google makes an outbound network request at build time to
// download the font metrics from fonts.googleapis.com. Inside a Docker
// container (or any air-gapped environment) that request fails and
// Next.js throws "Internal Server Error" on every page load.
//
// Instead we load Space Grotesk through a standard <link> preconnect +
// stylesheet tag in the <head>. The browser downloads it at runtime from
// the CDN, which works in all environments. If you need true self-hosting
// (fully offline), drop the font files in public/fonts/ and reference
// them with @font-face in globals.css.

export const metadata: Metadata = {
  title: "Health Monitor Dashboard",
  description: "Realtime wearable health monitoring dashboard",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <head>
        {/* Preconnect so the font download starts as early as possible */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      {/* The font is applied via globals.css: body { font-family: "Space Grotesk", sans-serif; } */}
      <body>{children}</body>
    </html>
  );
}
