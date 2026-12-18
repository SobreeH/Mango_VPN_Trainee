import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PortalClient, type PortalClientProps } from "@/components/PortalClient";
import { MOCK_NETBIRD_PEERS, MOCK_NETBIRD_USERS } from "@/lib/netbird/mock";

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
  users: [],
  devices: [],
  initialSessions: [],
  initialPagination: { page: 1, pageSize: 10, total: 0, totalPages: 1 },
  windowsDownloadUrl: "https://pkgs.netbird.io/windows/x64",
  adminDashboardUrl: "http://admin.mango.localhost:8080",
};

describe("Companion Portal UI rendering (Deep Forest Sidebar Console, th / en & auth states)", () => {
  it("renders split-screen sign-in view in Thai and English without sidebar", () => {
    const thHtml = renderToStaticMarkup(<PortalClient {...BASE_PROPS} />);
    expect(thHtml).toContain("ยินดีต้อนรับกลับมา");
    expect(thHtml).toContain("/api/auth/login");
    expect(thHtml).not.toContain("floating-sidebar");

    const enHtml = renderToStaticMarkup(
      <PortalClient {...BASE_PROPS} initialLocale="en" />
    );
    expect(enHtml).toContain("Welcome Back");
    expect(enHtml).toContain("Sign in with OIDC + TOTP MFA");
  });

  it("renders authenticated User overview with VPN Peer IP, Windows download & no Admin Dashboard link", () => {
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
        users={[MOCK_NETBIRD_USERS[0]]}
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

    expect(html).toContain("floating-sidebar");
    expect(html).toContain('href="#main-content"');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("hero-protection-card");
    expect(html).toContain("You&#x27;re protected");
    expect(html).toContain("Static VPN IPs");
    expect(html).toContain("Manage devices");
    expect(html).toContain("DESKTOP-WIN11-01");
    expect(html).toContain("100.64.0.12");
    expect(html).toContain("https://pkgs.netbird.io/windows/x64");
    expect(html).toContain("Download MANGO VPN Client");
    expect(html).not.toContain("http://admin.mango.localhost:8080");
  });

  it("renders Admin overview with real user count, expired MFA action required list, and Admin Dashboard CTA", () => {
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
        users={[...MOCK_NETBIRD_USERS]}
        devices={[...MOCK_NETBIRD_PEERS]}
      />
    );

    expect(html).toContain("ภาพรวมองค์กร");
    expect(html).toContain("ต้องดำเนินการ");
    expect(html).toContain("LAPTOP-WIN11-02");
    expect(html).toContain("ต้องยืนยัน MFA ใหม่");
    expect(html).toContain("เปิด Admin Dashboard");
    expect(html).toContain("http://admin.mango.localhost:8080");
  });

  it("renders Posture Check update warning banner and download CTA in th and en when a Device is outdated", () => {
    const outdatedProps: PortalClientProps = {
      ...BASE_PROPS,
      user: {
        id: "user-uuid-001",
        email: "alice@company.local",
        name: "Alice",
        role: "user",
      },
      users: [MOCK_NETBIRD_USERS[0]],
      devices: [MOCK_NETBIRD_PEERS[0], MOCK_NETBIRD_PEERS[1]],
      minClientVersion: "0.35.0",
    };

    const thHtml = renderToStaticMarkup(
      <PortalClient {...outdatedProps} initialLocale="th" />
    );
    expect(thHtml).toContain("posture-banner");
    expect(thHtml).toContain("ตรวจพบ MANGO VPN Client เวอร์ชันเก่ากว่าเกณฑ์");
    expect(thHtml).toContain("LAPTOP-WIN11-02 (v0.32.1)");
    expect(thHtml).toContain("ดาวน์โหลดเวอร์ชันล่าสุด");

    const enHtml = renderToStaticMarkup(
      <PortalClient {...outdatedProps} initialLocale="en" />
    );
    expect(enHtml).toContain("posture-banner");
    expect(enHtml).toContain("MANGO VPN Client Update Required");
    expect(enHtml).toContain("Download latest client");
  });

  it("omits Posture Check warning banner when all user Devices meet minClientVersion", () => {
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
        users={[MOCK_NETBIRD_USERS[0]]}
        devices={[MOCK_NETBIRD_PEERS[0]]}
        minClientVersion="0.35.0"
      />
    );

    expect(html).not.toContain("posture-banner");
  });

  it("does not show Windows Posture Check warning banner for outdated Linux or macOS Devices", () => {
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
        users={[MOCK_NETBIRD_USERS[0]]}
        devices={[
          {
            ...MOCK_NETBIRD_PEERS[0],
            id: "peer-linux-1",
            name: "DEV-UBUNTU-01",
            os: "linux",
            version: "0.1.0",
          },
          {
            ...MOCK_NETBIRD_PEERS[0],
            id: "peer-mac-1",
            name: "MACBOOK-PRO-01",
            os: "darwin 14.5",
            version: "0.1.0",
          },
        ]}
        minClientVersion="0.35.0"
      />
    );

    expect(html).not.toContain("posture-banner");
  });

  it("renders posture-banner with role=status and aria-live=polite for outdated Windows Devices", () => {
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
        users={[MOCK_NETBIRD_USERS[0]]}
        devices={[
          {
            ...MOCK_NETBIRD_PEERS[1],
            version: "0.35.0-rc1",
          },
        ]}
        minClientVersion="0.35.0"
      />
    );

    expect(html).toContain('class="posture-banner"');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("v0.35.0-rc1");
  });
});
