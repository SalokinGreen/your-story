import CouchHost from "./components/CouchHost";
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { NotificationProvider } from "./misc/NotificationContext";
import { APIKeysProvider } from "./misc/APIKeysContext";
import NotificationContainer from "./components/NotificationContainer";
import SiteHeader from "./components/SiteHeader";
import FontInitializer from "./components/FontInitializer";
import NativeBackButton from "./components/NativeBackButton";
import FeedbackHost from "./components/FeedbackHost";
import InlineScript from "./components/InlineScript";
import { THEME_BOOTSTRAP_SCRIPT } from "./misc/themeBootstrap";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
  display: "swap",
  preload: true,
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  display: "swap",
  preload: true,
});

export const metadata: Metadata = {
  title: "Endless Adventure",
  description: "Interactive story game powered by AI",
  formatDetection: {
    telephone: false,
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Paints the saved theme before first paint. A plain synchronous
            script, not next/script (its beforeInteractive does not run before
            paint); see app/misc/themeBootstrap.ts and InlineScript. */}
        <InlineScript html={THEME_BOOTSTRAP_SCRIPT} />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        <NotificationProvider>
          <APIKeysProvider>
            <SiteHeader />
            <CouchHost />
            {children}
          </APIKeysProvider>
          <NotificationContainer />
          <FontInitializer />
          <NativeBackButton />
          <FeedbackHost />
        </NotificationProvider>
      </body>
    </html>
  );
}
