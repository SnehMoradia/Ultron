import type { Metadata, Viewport } from "next";
import { Geist_Mono, Orbitron, Space_Grotesk } from "next/font/google";
import { PwaManager } from "@/components/PwaManager";
import "./globals.css";

const spaceGrotesk = Space_Grotesk({
  variable: "--font-space-grotesk",
  subsets: ["latin"],
});

const orbitron = Orbitron({
  variable: "--font-orbitron",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "ULTRON // Personal Voice AI",
  description:
    "Futuristic personal voice AI assistant powered by Gemini, ElevenLabs, Memory, Calendar & YouTube.",
  applicationName: "ULTRON",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "ULTRON",
  },
  icons: {
    icon: [
      { url: "/icon-192x192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512x512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#030306",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${spaceGrotesk.variable} ${orbitron.variable} ${geistMono.variable} h-full dark antialiased`}
    >
      <body
        suppressHydrationWarning
        className="min-h-full font-sans flex flex-col bg-[#030306] text-[#f4f6fb] selection:bg-[#ff3046]/30 selection:text-white"
      >
        <PwaManager />
        {children}
      </body>
    </html>
  );
}
