import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PortalClient, type PortalClientProps } from "@/components/PortalClient";
import { MOCK_NETBIRD_PEERS } from "@/lib/netbird/mock";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: vi.fn(),
    push: vi.fn(),
  }),
}));

const BASE_PROPS: PortalClientProps = {
  initialLocale: "th",
  apiMode: "mock",
  user: null,
  devices: [],
  initialSessions: [],
  initialPagination: { page: 1, pageSize: 10, total: 0, totalPages: 1 },
  windowsDownloadUrl: "https://pkgs.netbird.io/windows/x64",
  adminDashboardUrl: "http://admin.mango.localhost:8080",
};

describe("Companion Portal UI rendering (Sidebar Console, th / en & auth states)", () => {
  it("renders architectural split-screen sign-in view in Thai and English without sidebar", () => {
    const thHtml = renderToStaticMarkup(<PortalClient {...BASE_PROPS} />);
    expect(thHtml).toContain("เข้าสู่ระบบ Companion Portal");
    expect(thHtml).toContain("/api/auth/login");
    expect(thHtml).not.toContain("DESKTOP-WIN11-01");
    expect(thHtml).not.toContain("console-shell");

    const enHtml = renderToStaticMarkup(
      <PortalClient {...BASE_PROPS} initialLocale="en" />
    );
    expect(enHtml).toContain("Sign in to Companion Portal");
    expect(enHtml).toContain("Sign in with OIDC + TOTP MFA");
  });

  it("renders authenticated User Sidebar Console with Device, VPN Peer IP, Copy IP, Windows download & VPN Session history", () => {
    const html = renderToStaticMarkup(
      <PortalClient
        {...BASE_PROPS}
        initialLocale="en"
        user={{
          id: "user-uuid-001",
          email: "alice@company.local",
          name: "Alice",
          role: "user",
        }}
        devices={[MOCK_NETBIRD_PEERS[0]]}
        initialSessions={[
          {
            id: "sess-1",
            userId: "user-uuid-001",
            userEmail: "alice@company.local",
            deviceId: "peer-uuid-001",
            deviceName: "DESKTOP-WIN11-01",
            vpnIp: "100.64.0.12",
            connectedAt: "2026-12-08T08:00:00.000Z",
            disconnectedAt: "2026-12-08T09:30:00.000Z",
            status: "disconnected",
          },
        ]}
        initialPagination={{ page: 1, pageSize: 10, total: 1, totalPages: 1 }}
      />
    );

    expect(html).toContain("console-shell");
    expect(html).toContain("DESKTOP-WIN11-01");
    expect(html).toContain("100.64.0.12");
    expect(html).toContain("1h 30m");
    expect(html).toContain("https://pkgs.netbird.io/windows/x64");
    expect(html).toContain("Download Windows VPN Client");
    expect(html).not.toContain("http://admin.mango.localhost:8080");
  });

  it("renders Admin Dashboard navigation item in Sidebar for Admin role", () => {
    const html = renderToStaticMarkup(
      <PortalClient
        {...BASE_PROPS}
        initialLocale="th"
        user={{
          id: "user-uuid-002",
          email: "admin@company.local",
          name: "MANGO Admin",
          role: "admin",
        }}
        devices={[...MOCK_NETBIRD_PEERS]}
      />
    );

    expect(html).toContain("Admin Dashboard");
    expect(html).toContain("http://admin.mango.localhost:8080");
  });
});
