import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PortalClient, type PortalClientProps } from "@/components/PortalClient";
import {
  MOCK_NETBIRD_AUDIT_EVENTS,
  MOCK_NETBIRD_PEERS,
  MOCK_NETBIRD_USERS,
} from "@/lib/netbird/mock";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: vi.fn(),
    push: vi.fn(),
  }),
}));

const BASE_PROPS: PortalClientProps = {
  initialLocale: "en",
  apiMode: "mock",
  user: null,
  users: [],
  devices: [],
  initialSessions: [],
  initialPagination: { page: 1, pageSize: 10, total: 0, totalPages: 1 },
  windowsDownloadUrl: "https://pkgs.netbird.io/windows/x64",
  adminDashboardUrl: "http://admin.mango.localhost:8080",
};

describe("Admin-only Audit Event UI in Companion Portal", () => {
  it("never renders the Audit Event nav item or panel for non-Admin User sessions", () => {
    const html = renderToStaticMarkup(
      <PortalClient
        {...BASE_PROPS}
        initialLocale="en"
        initialTab="audit"
        user={{
          id: "user-uuid-001",
          email: "alice@company.local",
          name: "Alice",
          role: "user",
        }}
        users={[MOCK_NETBIRD_USERS[0]]}
        devices={[MOCK_NETBIRD_PEERS[0]]}
        initialAuditEvents={[...MOCK_NETBIRD_AUDIT_EVENTS]}
      />
    );

    expect(html).not.toContain("Audit Events");
    expect(html).not.toContain("policy.update");
    expect(html).not.toContain("MANGO Corporate LAN VPN Policy");
  });

  it("renders the Audit Event nav item, filter controls, and normalized rows for Admin in both en and th", () => {
    const adminProps: PortalClientProps = {
      ...BASE_PROPS,
      initialTab: "audit",
      user: {
        id: "user-uuid-002",
        email: "admin@company.local",
        name: "MANGO Admin",
        role: "admin",
      },
      users: [...MOCK_NETBIRD_USERS],
      devices: [...MOCK_NETBIRD_PEERS],
      initialAuditEvents: [...MOCK_NETBIRD_AUDIT_EVENTS],
    };

    const enHtml = renderToStaticMarkup(
      <PortalClient {...adminProps} initialLocale="en" />
    );
    expect(enHtml).toContain("Audit Events");
    expect(enHtml).toContain("Search actor, activity, target...");
    expect(enHtml).toContain("All activities");
    expect(enHtml).toContain("policy.update");
    expect(enHtml).toContain("MANGO Corporate LAN VPN Policy");
    expect(enHtml).toContain("DESKTOP-WIN11-01");

    const thHtml = renderToStaticMarkup(
      <PortalClient {...adminProps} initialLocale="th" />
    );
    expect(thHtml).toContain("ประวัติ Audit Event");
    expect(thHtml).toContain("กิจกรรมทั้งหมด");
    expect(thHtml).toContain("policy.update");
    expect(thHtml).toContain("DESKTOP-WIN11-01");
  });
});
