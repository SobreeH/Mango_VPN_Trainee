import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "MANGO VPN — Companion Portal",
  description:
    "End-user Companion Portal for checking Windows Device VPN status, assigned VPN Peer IP, and VPN Session history.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html lang="th">
      <body>{children}</body>
    </html>
  );
}
