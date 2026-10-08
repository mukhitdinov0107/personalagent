import type { Metadata, Viewport } from "next";
import { AppShell } from "@/components/shell/AppShell";
import "./globals.css";

export const metadata: Metadata = {
  title: { template: "%s – Personal OS", default: "Today – Personal OS" },
  description: "What should I do right now?",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // The shell pads its top and tab bars by the safe-area insets (§3.9).
  viewportFit: "cover",
  // An on-screen keyboard shrinks the layout (where supported), so the composer and sheets stay
  // above it; the shell hides the tab bar and mini-player meanwhile (AppShell, data-kb).
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F3F3F1" },
    { media: "(prefers-color-scheme: dark)", color: "#141413" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
