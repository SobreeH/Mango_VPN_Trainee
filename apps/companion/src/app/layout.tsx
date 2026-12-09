import type { Metadata } from "next";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { LOCALE_COOKIE_NAME, resolveLocale } from "@/lib/i18n";
import "./globals.css";

export const metadata: Metadata = {
  title: "MANGO VPN — Companion Portal",
  description:
    "End-user Companion Portal for checking Windows Device VPN status, assigned VPN Peer IP, and VPN Session history.",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  const cookieStore = await cookies();
  const locale = resolveLocale(cookieStore.get(LOCALE_COOKIE_NAME)?.value);
  const rawTheme = cookieStore.get("mango_theme")?.value;
  const theme = rawTheme === "light" ? "light" : "dark";

  return (
    <html lang={locale} data-theme={theme}>
      <body>{children}</body>
    </html>
  );
}
