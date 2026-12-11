import crypto from "node:crypto";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PortalClient, type PortalClientProps } from "@/components/PortalClient";
import {
  clearUsersCache,
  resolveUserFromCookieHeader,
  SESSION_COOKIE_NAME,
} from "@/lib/auth/request-user";
import { MOCK_NETBIRD_PEERS, MOCK_NETBIRD_USERS } from "@/lib/netbird/mock";
import type { NetBirdClient } from "@/lib/netbird/types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: vi.fn(),
    push: vi.fn(),
  }),
}));

function signSession(email: string, secret: string): string {
  const payload = Buffer.from(
    JSON.stringify({ email, exp: Date.now() + 60_000 }),
    "utf8"
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", secret)
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

const BASE_PROPS: PortalClientProps = {
  initialLocale: "th",
  apiMode: "live",
  user: null,
  users: [],
  devices: [],
  initialSessions: [],
  initialPagination: { page: 1, pageSize: 10, total: 0, totalPages: 1 },
  windowsDownloadUrl: "https://pkgs.netbird.io/windows/x64",
  adminDashboardUrl: "https://admin.mango.local",
};

describe("Issue #122 — SSO provider label, login_expired re-auth UX & unprovisioned fallback", () => {
  const originalMode = process.env.NETBIRD_API_MODE;
  const originalSecret = process.env.SESSION_SECRET;

  afterEach(() => {
    process.env.NETBIRD_API_MODE = originalMode;
    process.env.SESSION_SECRET = originalSecret;
    clearUsersCache();
  });

  it("falls back to least-privilege unprovisioned user when OIDC email is not yet in NetBird GET /api/users", async () => {
    process.env.NETBIRD_API_MODE = "live";
    process.env.SESSION_SECRET = "0123456789abcdef0123456789abcdef";

    const fakeClient: NetBirdClient = {
      mode: "live",
      listPeers: async () => [],
      listUsers: async () => [...MOCK_NETBIRD_USERS],
      listPostureChecks: async () => [],
      listAuditEvents: async () => [],
    };

    const cookie = `${SESSION_COOKIE_NAME}=${signSession(
      "new.hire@company.local",
      process.env.SESSION_SECRET
    )}`;

    const user = await resolveUserFromCookieHeader(cookie, null, fakeClient);
    expect(user).toEqual({
      id: "unprovisioned:new.hire@company.local",
      email: "new.hire@company.local",
      name: "new.hire",
      role: "user",
      provisioned: false,
    });
  });

  it("continues rejecting blocked NetBird users even with a valid signed OIDC cookie", async () => {
    process.env.NETBIRD_API_MODE = "live";
    process.env.SESSION_SECRET = "0123456789abcdef0123456789abcdef";

    const fakeClient: NetBirdClient = {
      mode: "live",
      listPeers: async () => [],
      listUsers: async () => [
        {
          id: "user-blocked",
          email: "blocked@company.local",
          name: "Blocked User",
          role: "admin",
          status: "blocked",
          is_blocked: true,
        },
      ],
      listPostureChecks: async () => [],
      listAuditEvents: async () => [],
    };

    const cookie = `${SESSION_COOKIE_NAME}=${signSession(
      "blocked@company.local",
      process.env.SESSION_SECRET
    )}`;

    const user = await resolveUserFromCookieHeader(cookie, null, fakeClient);
    expect(user).toBeNull();
  });

  it("renders custom AUTH_PROVIDER_LABEL on login screen in th and en, and falls back when unset", () => {
    const enCustom = renderToStaticMarkup(
      <PortalClient
        {...BASE_PROPS}
        initialLocale="en"
        authProviderLabel="Microsoft Entra ID"
      />
    );
    expect(enCustom).toContain("Microsoft Entra ID");
    expect(enCustom).toContain("Sign in with Microsoft Entra ID");

    const thCustom = renderToStaticMarkup(
      <PortalClient
        {...BASE_PROPS}
        initialLocale="th"
        authProviderLabel="Microsoft Entra ID"
      />
    );
    expect(thCustom).toContain("เข้าสู่ระบบด้วย Microsoft Entra ID");

    const enDefault = renderToStaticMarkup(
      <PortalClient {...BASE_PROPS} initialLocale="en" authProviderLabel="" />
    );
    expect(enDefault).toContain("Sign in with OIDC + TOTP MFA");
    expect(enDefault).not.toContain("auth-provider-pill");
  });

  it("renders login_expired re-authentication guidance steps in th and en", () => {
    const expiredProps: PortalClientProps = {
      ...BASE_PROPS,
      user: {
        id: "user-uuid-001",
        email: "alice@company.local",
        name: "Alice",
        role: "user",
        provisioned: true,
      },
      users: [MOCK_NETBIRD_USERS[0]],
      devices: [MOCK_NETBIRD_PEERS[1]], // LAPTOP-WIN11-02 (login_expired: true)
    };

    const thHtml = renderToStaticMarkup(
      <PortalClient {...expiredProps} initialLocale="th" />
    );
    expect(thHtml).toContain("reauth-banner");
    expect(thHtml).toContain("ต้องยืนยันตัวตนใหม่ (ครบ 8 ชม.)");
    expect(thHtml).toContain("LAPTOP-WIN11-02");
    expect(thHtml).toContain("System Tray");

    const enHtml = renderToStaticMarkup(
      <PortalClient {...expiredProps} initialLocale="en" />
    );
    expect(enHtml).toContain("reauth-banner");
    expect(enHtml).toContain("Re-Authentication Required (8h TTL)");
    expect(enHtml).toContain("VPN Session Expired");
  });

  it("renders unprovisioned SSO onboarding notice cleanly without crashing or exposing admin controls", () => {
    const html = renderToStaticMarkup(
      <PortalClient
        {...BASE_PROPS}
        initialLocale="en"
        user={{
          id: "unprovisioned:new.hire@company.local",
          email: "new.hire@company.local",
          name: "new.hire",
          role: "user",
          provisioned: false,
        }}
        users={[]}
        devices={[]}
      />
    );

    expect(html).toContain("info-banner");
    expect(html).toContain("Pending Provisioning");
    expect(html).toContain("Signed in via SSO");
    expect(html).not.toContain("https://admin.mango.local");
  });
});
