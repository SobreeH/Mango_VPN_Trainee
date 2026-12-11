import crypto from "node:crypto";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PortalClient, type PortalClientProps } from "@/components/PortalClient";
import { InMemoryVpnSessionRepository } from "@/db/sessions-repository";
import { handleGetAuditEvents } from "@/lib/audit/handler";
import {
  clearUsersCache,
  SESSION_COOKIE_NAME,
} from "@/lib/auth/request-user";
import { handleGetHealth } from "@/lib/health/handler";
import { createLogger } from "@/lib/logger";
import { createNetBirdClient } from "@/lib/netbird/client";
import type {
  NetBirdAuditEvent,
  NetBirdClient,
  NetBirdPeer,
  NetBirdPostureCheck,
  NetBirdUser,
} from "@/lib/netbird/types";
import { loadPortalData } from "@/lib/portal/load-portal-data";
import {
  handleExportSessionsCsv,
  handleGetSessions,
} from "@/lib/sessions/handler";
import { reconcilePeerSnapshot } from "@/poller/sync";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: vi.fn(),
    push: vi.fn(),
  }),
}));

const TEST_SESSION_SECRET = "0123456789abcdef0123456789abcdef";
const WINDOWS_DOWNLOAD_URL = "https://pkgs.netbird.io/windows/x64";
const ADMIN_DASHBOARD_URL = "https://admin.mango.local";

function signSessionCookie(email: string, secret = TEST_SESSION_SECRET): string {
  const payload = Buffer.from(
    JSON.stringify({ email, exp: Date.now() + 3_600_000 }),
    "utf8"
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", secret)
    .update(payload)
    .digest("base64url");
  return `${SESSION_COOKIE_NAME}=${payload}.${sig}`;
}

const CAPSTONE_USERS: NetBirdUser[] = [
  {
    id: "user-alice",
    email: "alice@company.local",
    name: "Alice",
    role: "user",
    status: "active",
    is_blocked: false,
  },
  {
    id: "user-admin",
    email: "admin@company.local",
    name: "MANGO Admin",
    role: "admin",
    status: "active",
    is_blocked: false,
  },
  {
    id: "user-bob",
    email: "bob@company.local",
    name: "Bob",
    role: "user",
    status: "active",
    is_blocked: false,
  },
];

const CAPSTONE_POSTURE_CHECKS: NetBirdPostureCheck[] = [
  {
    id: "pc-min-win",
    name: "MANGO Minimum Windows Client Version",
    description: "Enforces minimum NetBird Windows VPN Client version (0.35.0)",
    checks: {
      nb_version_check: {
        min_version: "0.35.0",
      },
    },
  },
];

function createFakeNetBirdClient(overrides: {
  mode?: "live" | "mock";
  peers?: NetBirdPeer[];
  users?: NetBirdUser[];
  postureChecks?: NetBirdPostureCheck[];
  auditEvents?: NetBirdAuditEvent[];
}): NetBirdClient {
  return {
    mode: overrides.mode ?? "live",
    listPeers: async () => overrides.peers ?? [],
    listUsers: async () => overrides.users ?? [...CAPSTONE_USERS],
    listPostureChecks: async () =>
      overrides.postureChecks ?? [...CAPSTONE_POSTURE_CHECKS],
    listAuditEvents: async () => overrides.auditEvents ?? [],
  };
}

function buildPortalProps(
  data: Awaited<ReturnType<typeof loadPortalData>>,
  overrides: Partial<PortalClientProps> = {}
): PortalClientProps {
  return {
    initialLocale: "en",
    apiMode: "live",
    user: data.user,
    users: data.users,
    devices: data.devices,
    initialSessions: data.initialSessions,
    initialPagination: data.initialPagination,
    initialAuditEvents: data.initialAuditEvents,
    minClientVersion: data.minClientVersion,
    netbirdDegraded: data.netbirdDegraded,
    windowsDownloadUrl: WINDOWS_DOWNLOAD_URL,
    adminDashboardUrl: ADMIN_DASHBOARD_URL,
    ...overrides,
  };
}

describe("Issue #132 — Capstone Demo Scenarios (Track A Companion Portal, API, Poller & RBAC)", () => {
  const originalMode = process.env.NETBIRD_API_MODE;
  const originalSecret = process.env.SESSION_SECRET;
  const originalDbUrl = process.env.DATABASE_URL;
  const originalNetbirdToken = process.env.NETBIRD_API_TOKEN;
  const originalNetbirdBaseUrl = process.env.NETBIRD_API_BASE_URL;

  afterEach(() => {
    process.env.NETBIRD_API_MODE = originalMode;
    process.env.SESSION_SECRET = originalSecret;
    process.env.DATABASE_URL = originalDbUrl;
    process.env.NETBIRD_API_TOKEN = originalNetbirdToken;
    process.env.NETBIRD_API_BASE_URL = originalNetbirdBaseUrl;
    clearUsersCache();
    vi.restoreAllMocks();
  });

  // ---------------------------------------------------------------------------
  // Flow 1: Multi-Device persistent VPN Peer IPs + Routing Peer exclusion
  // ---------------------------------------------------------------------------
  it("Flow 1: retains persistent static VPN Peer IPs across multiple Windows Devices and excludes Routing Peers from poller and Admin/User views (th & en)", async () => {
    process.env.NETBIRD_API_MODE = "live";
    process.env.SESSION_SECRET = TEST_SESSION_SECRET;
    delete process.env.DATABASE_URL;

    const multiDevicePeers: NetBirdPeer[] = [
      {
        id: "peer-alice-desktop",
        name: "ALICE-DESKTOP-WIN11",
        ip: "100.64.0.12",
        connected: true,
        last_seen: "2026-12-11T09:00:00Z",
        os: "windows 11",
        version: "0.35.0",
        user_id: "user-alice",
        login_expired: false,
        groups: [{ id: "grp-eng", name: "Engineering" }],
      },
      {
        id: "peer-alice-laptop",
        name: "ALICE-LAPTOP-WIN11",
        ip: "100.64.0.13",
        connected: true,
        last_seen: "2026-12-11T09:05:00Z",
        os: "windows 11",
        version: "0.36.0",
        user_id: "user-alice",
        login_expired: false,
        groups: [{ id: "grp-eng", name: "Engineering" }],
      },
      {
        id: "peer-bob-pc",
        name: "BOB-PC-WIN11",
        ip: "100.64.0.21",
        connected: true,
        last_seen: "2026-12-11T09:05:00Z",
        os: "windows 11",
        version: "0.35.0",
        user_id: "user-bob",
        login_expired: false,
        groups: [{ id: "grp-ops", name: "Operations" }],
      },
      {
        id: "peer-router-aws",
        name: "mango-router-aws-01",
        ip: "100.64.0.250",
        connected: true,
        last_seen: "2026-12-11T09:05:00Z",
        os: "linux",
        version: "0.35.0",
        user_id: "",
        login_expired: false,
        groups: [{ id: "grp-routers", name: "MANGO-Routers" }],
      },
      {
        id: "peer-router-gns3",
        name: "mango-router-gns3-01",
        ip: "100.64.0.251",
        connected: true,
        last_seen: "2026-12-11T09:05:00Z",
        os: "linux",
        version: "0.35.0",
        user_id: "svc-setup-key",
        login_expired: false,
        groups: [{ id: "grp-routers", name: "MANGO-Routers" }],
      },
    ];

    const repo = new InMemoryVpnSessionRepository();

    // Poller tick 1: opens sessions only for user Devices, never for Routing Peers
    const tick1 = await reconcilePeerSnapshot({
      peers: multiDevicePeers,
      users: CAPSTONE_USERS,
      repository: repo,
      now: new Date("2026-12-11T09:05:00Z"),
    });
    expect(tick1.opened).toBe(3);

    const activeAfterTick1 = await repo.findActiveSessions();
    expect(activeAfterTick1.map((s) => s.deviceId).sort()).toEqual([
      "peer-alice-desktop",
      "peer-alice-laptop",
      "peer-bob-pc",
    ]);
    expect(activeAfterTick1.some((s) => s.vpnIp === "100.64.0.250")).toBe(false);
    expect(activeAfterTick1.some((s) => s.vpnIp === "100.64.0.251")).toBe(false);

    // Poller tick 2: Alice's two Devices remain connected with identical static VPN Peer IPs
    const tick2 = await reconcilePeerSnapshot({
      peers: multiDevicePeers,
      users: CAPSTONE_USERS,
      repository: repo,
      now: new Date("2026-12-11T09:05:30Z"),
    });
    expect(tick2.unchanged).toBe(3);
    expect(tick2.opened).toBe(0);

    const fakeClient = createFakeNetBirdClient({ peers: multiDevicePeers });

    // User view (Alice): sees both of her Windows Devices + static IPs, excludes Bob and Routing Peers
    const aliceData = await loadPortalData({
      cookieHeader: signSessionCookie("alice@company.local"),
      netbirdClient: fakeClient,
      repository: repo,
    });
    expect(aliceData.devices.map((d) => d.name)).toEqual([
      "ALICE-DESKTOP-WIN11",
      "ALICE-LAPTOP-WIN11",
    ]);
    expect(aliceData.devices.map((d) => d.ip)).toEqual([
      "100.64.0.12",
      "100.64.0.13",
    ]);

    for (const locale of ["en", "th"] as const) {
      const userDevicesHtml = renderToStaticMarkup(
        <PortalClient
          {...buildPortalProps(aliceData, {
            initialLocale: locale,
            initialTab: "devices",
          })}
        />
      );
      expect(userDevicesHtml).toContain("ALICE-DESKTOP-WIN11");
      expect(userDevicesHtml).toContain("100.64.0.12");
      expect(userDevicesHtml).toContain("ALICE-LAPTOP-WIN11");
      expect(userDevicesHtml).toContain("100.64.0.13");
      expect(userDevicesHtml).not.toContain("BOB-PC-WIN11");
      expect(userDevicesHtml).not.toContain("mango-router-aws-01");
      expect(userDevicesHtml).not.toContain("mango-router-gns3-01");
      expect(userDevicesHtml).not.toContain("100.64.0.250");
    }

    // Admin view: sees all user Devices (Alice + Bob), still excludes all Routing Peers
    const adminData = await loadPortalData({
      cookieHeader: signSessionCookie("admin@company.local"),
      netbirdClient: fakeClient,
      repository: repo,
    });
    expect(adminData.devices.map((d) => d.name).sort()).toEqual([
      "ALICE-DESKTOP-WIN11",
      "ALICE-LAPTOP-WIN11",
      "BOB-PC-WIN11",
    ]);

    for (const locale of ["en", "th"] as const) {
      const adminDevicesHtml = renderToStaticMarkup(
        <PortalClient
          {...buildPortalProps(adminData, {
            initialLocale: locale,
            initialTab: "devices",
          })}
        />
      );
      expect(adminDevicesHtml).toContain("ALICE-DESKTOP-WIN11");
      expect(adminDevicesHtml).toContain("ALICE-LAPTOP-WIN11");
      expect(adminDevicesHtml).toContain("BOB-PC-WIN11");
      expect(adminDevicesHtml).not.toContain("mango-router-aws-01");
      expect(adminDevicesHtml).not.toContain("mango-router-gns3-01");
      expect(adminDevicesHtml).not.toContain("100.64.0.250");
      expect(adminDevicesHtml).not.toContain("100.64.0.251");
    }
  });

  // ---------------------------------------------------------------------------
  // Flow 2: Posture Check outdated Windows client vs. compliant & non-Windows
  // ---------------------------------------------------------------------------
  it("Flow 2: triggers localized Posture Check warning banner + upgrade CTA for outdated Windows Devices (0.32.1 & 0.35.0-rc1) but not compliant Windows or Linux/macOS Devices", async () => {
    process.env.NETBIRD_API_MODE = "live";
    process.env.SESSION_SECRET = TEST_SESSION_SECRET;
    delete process.env.DATABASE_URL;

    const outdatedPeers: NetBirdPeer[] = [
      {
        id: "peer-win-old",
        name: "WIN11-OUTDATED-032",
        ip: "100.64.1.10",
        connected: true,
        last_seen: "2026-12-11T09:10:00Z",
        os: "windows 11",
        version: "0.32.1",
        user_id: "user-alice",
        login_expired: false,
        groups: [{ id: "grp-eng", name: "Engineering" }],
      },
      {
        id: "peer-win-rc",
        name: "WIN11-PRERELEASE-RC1",
        ip: "100.64.1.11",
        connected: true,
        last_seen: "2026-12-11T09:10:00Z",
        os: "windows 11",
        version: "0.35.0-rc1",
        user_id: "user-alice",
        login_expired: false,
        groups: [{ id: "grp-eng", name: "Engineering" }],
      },
    ];

    const outdatedData = await loadPortalData({
      cookieHeader: signSessionCookie("alice@company.local"),
      netbirdClient: createFakeNetBirdClient({ peers: outdatedPeers }),
      repository: new InMemoryVpnSessionRepository(),
    });
    expect(outdatedData.minClientVersion).toBe("0.35.0");

    const enOutdatedHtml = renderToStaticMarkup(
      <PortalClient
        {...buildPortalProps(outdatedData, { initialLocale: "en" })}
      />
    );
    expect(enOutdatedHtml).toContain("posture-banner");
    expect(enOutdatedHtml).toContain(
      "Windows VPN Client Update Required (Posture Check)"
    );
    expect(enOutdatedHtml).toContain("Download latest client");
    expect(enOutdatedHtml).toContain(WINDOWS_DOWNLOAD_URL);
    expect(enOutdatedHtml).toContain("WIN11-OUTDATED-032");
    expect(enOutdatedHtml).toContain("WIN11-PRERELEASE-RC1");

    const thOutdatedHtml = renderToStaticMarkup(
      <PortalClient
        {...buildPortalProps(outdatedData, { initialLocale: "th" })}
      />
    );
    expect(thOutdatedHtml).toContain("posture-banner");
    expect(thOutdatedHtml).toContain(
      "ตรวจพบ Windows VPN Client เวอร์ชันเก่ากว่าเกณฑ์ (Posture Check)"
    );
    expect(thOutdatedHtml).toContain("ดาวน์โหลดเวอร์ชันล่าสุด");
    expect(thOutdatedHtml).toContain(WINDOWS_DOWNLOAD_URL);

    // Compliant Windows (0.35.0 & 0.36.0) + older Linux/macOS Devices must NOT trigger banner
    const compliantAndNonWinPeers: NetBirdPeer[] = [
      {
        id: "peer-win-ok",
        name: "WIN11-COMPLIANT-035",
        ip: "100.64.1.20",
        connected: true,
        last_seen: "2026-12-11T09:10:00Z",
        os: "windows 11",
        version: "0.35.0",
        user_id: "user-alice",
        login_expired: false,
        groups: [{ id: "grp-eng", name: "Engineering" }],
      },
      {
        id: "peer-linux-old",
        name: "DEV-LINUX-WORKSTATION",
        ip: "100.64.1.21",
        connected: true,
        last_seen: "2026-12-11T09:10:00Z",
        os: "linux ubuntu 24.04",
        version: "0.30.0",
        user_id: "user-alice",
        login_expired: false,
        groups: [{ id: "grp-eng", name: "Engineering" }],
      },
      {
        id: "peer-macos-old",
        name: "DEV-MACBOOK-PRO",
        ip: "100.64.1.22",
        connected: true,
        last_seen: "2026-12-11T09:10:00Z",
        os: "darwin 14.5",
        version: "0.31.0",
        user_id: "user-alice",
        login_expired: false,
        groups: [{ id: "grp-eng", name: "Engineering" }],
      },
    ];

    const compliantData = await loadPortalData({
      cookieHeader: signSessionCookie("alice@company.local"),
      netbirdClient: createFakeNetBirdClient({ peers: compliantAndNonWinPeers }),
      repository: new InMemoryVpnSessionRepository(),
    });

    for (const locale of ["en", "th"] as const) {
      const compliantHtml = renderToStaticMarkup(
        <PortalClient
          {...buildPortalProps(compliantData, { initialLocale: locale })}
        />
      );
      expect(compliantHtml).not.toContain("posture-banner");
    }
  });

  // ---------------------------------------------------------------------------
  // Flow 3: 8h MFA TTL login_expired: true vs. Admin revocation / disconnect
  // ---------------------------------------------------------------------------
  it("Flow 3: closes login_expired active VPN Session as 'expired' with bilingual re-auth prompt vs. Admin revocation as 'disconnected'", async () => {
    process.env.NETBIRD_API_MODE = "live";
    process.env.SESSION_SECRET = TEST_SESSION_SECRET;
    delete process.env.DATABASE_URL;

    const repo = new InMemoryVpnSessionRepository();

    const initialPeers: NetBirdPeer[] = [
      {
        id: "peer-alice-ttl",
        name: "ALICE-WIN11-TTL",
        ip: "100.64.2.10",
        connected: true,
        last_seen: "2026-12-11T01:00:00Z",
        os: "windows 11",
        version: "0.35.0",
        user_id: "user-alice",
        login_expired: false,
        groups: [{ id: "grp-eng", name: "Engineering" }],
      },
      {
        id: "peer-bob-revoked",
        name: "BOB-WIN11-REVOKED",
        ip: "100.64.2.11",
        connected: true,
        last_seen: "2026-12-11T01:00:00Z",
        os: "windows 11",
        version: "0.35.0",
        user_id: "user-bob",
        login_expired: false,
        groups: [{ id: "grp-ops", name: "Operations" }],
      },
    ];

    // Step 1: Both peers connect -> 2 active VPN Sessions opened
    const openSummary = await reconcilePeerSnapshot({
      peers: initialPeers,
      users: CAPSTONE_USERS,
      repository: repo,
      now: new Date("2026-12-11T01:00:00Z"),
    });
    expect(openSummary.opened).toBe(2);

    // Step 2: 8h later, Alice hits login_expired: true; Bob is revoked/disconnected by Admin
    const expiredAndRevokedPeers: NetBirdPeer[] = [
      {
        ...initialPeers[0],
        connected: false,
        login_expired: true,
        last_seen: "2026-12-11T09:00:00Z",
      },
      {
        ...initialPeers[1],
        connected: false,
        login_expired: false,
        last_seen: "2026-12-11T09:00:00Z",
      },
    ];

    const closeTime = new Date("2026-12-11T09:00:00Z");
    const closeSummary = await reconcilePeerSnapshot({
      peers: expiredAndRevokedPeers,
      users: CAPSTONE_USERS,
      repository: repo,
      now: closeTime,
    });
    expect(closeSummary.expired).toBe(1);
    expect(closeSummary.closed).toBe(1);

    const allSessions = await repo.listSessions({ page: 1, pageSize: 10 });
    const aliceSession = allSessions.items.find(
      (s) => s.deviceId === "peer-alice-ttl"
    );
    const bobSession = allSessions.items.find(
      (s) => s.deviceId === "peer-bob-revoked"
    );
    expect(aliceSession?.status).toBe("expired");
    expect(aliceSession?.disconnectedAt?.toISOString()).toBe(
      closeTime.toISOString()
    );
    expect(bobSession?.status).toBe("disconnected");
    expect(bobSession?.disconnectedAt?.toISOString()).toBe(
      closeTime.toISOString()
    );

    // UI surfaces bilingual re-auth prompt for Alice's expired Device
    const alicePortal = await loadPortalData({
      cookieHeader: signSessionCookie("alice@company.local"),
      netbirdClient: createFakeNetBirdClient({ peers: expiredAndRevokedPeers }),
      repository: repo,
    });

    const thReauthHtml = renderToStaticMarkup(
      <PortalClient
        {...buildPortalProps(alicePortal, { initialLocale: "th" })}
      />
    );
    expect(thReauthHtml).toContain("reauth-banner");
    expect(thReauthHtml).toContain("ต้องยืนยันตัวตนใหม่ (ครบ 8 ชม.)");
    expect(thReauthHtml).toContain("ALICE-WIN11-TTL");

    const enReauthHtml = renderToStaticMarkup(
      <PortalClient
        {...buildPortalProps(alicePortal, { initialLocale: "en" })}
      />
    );
    expect(enReauthHtml).toContain("reauth-banner");
    expect(enReauthHtml).toContain("Re-Authentication Required (8h TTL)");
    expect(enReauthHtml).toContain("ALICE-WIN11-TTL");

    // Bob's revoked/disconnected Device (login_expired: false) does NOT show 8h TTL reauth-banner
    const bobPortal = await loadPortalData({
      cookieHeader: signSessionCookie("bob@company.local"),
      netbirdClient: createFakeNetBirdClient({ peers: expiredAndRevokedPeers }),
      repository: repo,
    });
    const bobHtml = renderToStaticMarkup(
      <PortalClient {...buildPortalProps(bobPortal, { initialLocale: "en" })} />
    );
    expect(bobHtml).not.toContain("reauth-banner");
  });

  // ---------------------------------------------------------------------------
  // Flow 4: Unprovisioned external OIDC/SSO login + AUTH_PROVIDER_LABEL
  // ---------------------------------------------------------------------------
  it("Flow 4: defaults unprovisioned external OIDC/SSO login safely to least-privilege user role and renders AUTH_PROVIDER_LABEL in th & en", async () => {
    process.env.NETBIRD_API_MODE = "live";
    process.env.SESSION_SECRET = TEST_SESSION_SECRET;
    delete process.env.DATABASE_URL;

    const repo = new InMemoryVpnSessionRepository();
    const fakeClient = createFakeNetBirdClient({ peers: [] });

    // Valid signed OIDC session for a brand-new SSO employee not yet in GET /api/users
    const unprovisionedData = await loadPortalData({
      cookieHeader: signSessionCookie("new.hire@company.local"),
      netbirdClient: fakeClient,
      repository: repo,
    });

    expect(unprovisionedData.user).toEqual({
      id: "unprovisioned:new.hire@company.local",
      email: "new.hire@company.local",
      name: "new.hire",
      role: "user",
      provisioned: false,
    });
    expect(unprovisionedData.devices).toEqual([]);
    expect(unprovisionedData.initialAuditEvents).toEqual([]);

    // Renders onboarding banner cleanly without Admin controls in both locales
    const enUnprovHtml = renderToStaticMarkup(
      <PortalClient
        {...buildPortalProps(unprovisionedData, { initialLocale: "en" })}
      />
    );
    expect(enUnprovHtml).toContain("Pending Provisioning");
    expect(enUnprovHtml).not.toContain(ADMIN_DASHBOARD_URL);
    expect(enUnprovHtml).not.toContain("Audit Events");

    const thUnprovHtml = renderToStaticMarkup(
      <PortalClient
        {...buildPortalProps(unprovisionedData, { initialLocale: "th" })}
      />
    );
    expect(thUnprovHtml).toContain("รอยืนยันสิทธิ์บัญชี");
    expect(thUnprovHtml).not.toContain(ADMIN_DASHBOARD_URL);

    // Signed-out screen renders custom AUTH_PROVIDER_LABEL ("Microsoft Entra ID") in th & en
    const signedOutData = await loadPortalData({
      cookieHeader: null,
      netbirdClient: fakeClient,
      repository: repo,
    });
    expect(signedOutData.user).toBeNull();

    const enSignInHtml = renderToStaticMarkup(
      <PortalClient
        {...buildPortalProps(signedOutData, {
          initialLocale: "en",
          authProviderLabel: "Microsoft Entra ID",
        })}
      />
    );
    expect(enSignInHtml).toContain("Microsoft Entra ID");
    expect(enSignInHtml).toContain("Sign in with Microsoft Entra ID");

    const thSignInHtml = renderToStaticMarkup(
      <PortalClient
        {...buildPortalProps(signedOutData, {
          initialLocale: "th",
          authProviderLabel: "Microsoft Entra ID",
        })}
      />
    );
    expect(thSignInHtml).toContain("Microsoft Entra ID");
    expect(thSignInHtml).toContain("เข้าสู่ระบบด้วย Microsoft Entra ID");
  });

  // ---------------------------------------------------------------------------
  // Flow 5: Strict 401/403/200 RBAC on Sessions, CSV export & Admin-only Audit Events
  // ---------------------------------------------------------------------------
  it("Flow 5: enforces 401/403/200 RBAC on VPN Session list, CSV export (BOM + formula neutralization), and Admin-only Audit Event API + UI", async () => {
    process.env.NETBIRD_API_MODE = "live";
    process.env.SESSION_SECRET = TEST_SESSION_SECRET;
    delete process.env.DATABASE_URL;

    const repo = new InMemoryVpnSessionRepository();
    await repo.insertSession({
      userId: "user-alice",
      userEmail: "alice@company.local",
      deviceId: "peer-alice-1",
      deviceName: "=CMD|'/C calc'!A0",
      vpnIp: "100.64.3.10",
      connectedAt: new Date("2026-12-11T08:00:00Z"),
      disconnectedAt: null,
      status: "active",
    });
    await repo.insertSession({
      userId: "user-bob",
      userEmail: "bob@company.local",
      deviceId: "peer-bob-1",
      deviceName: "+SUM(A1:A2)",
      vpnIp: "100.64.3.20",
      connectedAt: new Date("2026-12-11T08:10:00Z"),
      disconnectedAt: new Date("2026-12-11T08:40:00Z"),
      status: "disconnected",
    });

    // Live NetBirdClient backed by mocked fetch emitting numeric & string Audit Event IDs
    const rawAuditPayload = [
      {
        id: 9001,
        timestamp: "2026-12-11T08:30:00Z",
        activity: "Policy updated",
        activity_code: "policy.update",
        initiator_id: "user-admin",
        initiator_name: "MANGO Admin",
        initiator_email: "admin@company.local",
        target_id: "pol-corp-lan",
        meta: { name: "MANGO Corporate LAN VPN Policy" },
      },
      {
        id: "evt-9002",
        timestamp: "2026-12-11T08:15:00Z",
        activity: "Peer added to account",
        activity_code: "user.peer.add",
        initiator_id: "user-alice",
        initiator_name: "Alice",
        initiator_email: "alice@company.local",
        target_id: "peer-alice-1",
        meta: { name: "ALICE-DESKTOP-WIN11" },
      },
    ];

    const liveClient = createNetBirdClient({
      mode: "live",
      baseUrl: "http://netbird-server:80/api",
      token: "nbp-secret-pat-token-123456",
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.endsWith("/users")) {
          return new Response(JSON.stringify(CAPSTONE_USERS), { status: 200 });
        }
        if (url.endsWith("/events/audit")) {
          return new Response(JSON.stringify(rawAuditPayload), { status: 200 });
        }
        if (url.endsWith("/posture-checks")) {
          return new Response(JSON.stringify(CAPSTONE_POSTURE_CHECKS), {
            status: 200,
          });
        }
        return new Response(JSON.stringify([]), { status: 200 });
      },
    });

    // 5a. Unauthenticated requests -> 401 on all 3 Companion API endpoints
    const unauthSessions = await handleGetSessions(
      new Request("https://portal.mango.local/api/companion/sessions"),
      { repository: repo, netbirdClient: liveClient }
    );
    expect(unauthSessions.status).toBe(401);

    const unauthCsv = await handleExportSessionsCsv(
      new Request("https://portal.mango.local/api/companion/sessions/export"),
      { repository: repo, netbirdClient: liveClient }
    );
    expect(unauthCsv.status).toBe(401);

    const unauthAudit = await handleGetAuditEvents(
      new Request("https://portal.mango.local/api/companion/audit-events"),
      { netbirdClient: liveClient }
    );
    expect(unauthAudit.status).toBe(401);

    // 5b. Standard User (Alice) -> 200 scoped to own sessions, CSV without user_email, 403 on Audit Events
    const aliceCookie = signSessionCookie("alice@company.local");

    const userSessionsRes = await handleGetSessions(
      new Request(
        "https://portal.mango.local/api/companion/sessions?userId=user-bob",
        { headers: { cookie: aliceCookie } }
      ),
      { repository: repo, netbirdClient: liveClient }
    );
    expect(userSessionsRes.status).toBe(200);
    const userSessionsBody = (await userSessionsRes.json()) as {
      items: Array<{ userId: string }>;
    };
    expect(userSessionsBody.items).toHaveLength(1);
    expect(userSessionsBody.items[0].userId).toBe("user-alice");

    const userCsvRes = await handleExportSessionsCsv(
      new Request(
        "https://portal.mango.local/api/companion/sessions/export?userId=user-bob",
        { headers: { cookie: aliceCookie } }
      ),
      { repository: repo, netbirdClient: liveClient }
    );
    expect(userCsvRes.status).toBe(200);
    const userCsvBytes = new Uint8Array(await userCsvRes.arrayBuffer());
    expect(Array.from(userCsvBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const userCsvText = Buffer.from(userCsvBytes).toString("utf8");
    expect(userCsvText.startsWith("\uFEFF")).toBe(true);
    expect(userCsvText).not.toContain("user_email");
    expect(userCsvText).toContain("'=CMD|'/C calc'!A0");
    expect(userCsvText).not.toContain("bob@company.local");

    const userAuditRes = await handleGetAuditEvents(
      new Request("https://portal.mango.local/api/companion/audit-events", {
        headers: { cookie: aliceCookie },
      }),
      { netbirdClient: liveClient }
    );
    expect(userAuditRes.status).toBe(403);

    // Zero Audit Event UI exposure to User even if initialTab="audit"
    const normalizedEvents = await liveClient.listAuditEvents();
    for (const locale of ["en", "th"] as const) {
      const userUiHtml = renderToStaticMarkup(
        <PortalClient
          initialLocale={locale}
          apiMode="live"
          user={{
            id: "user-alice",
            email: "alice@company.local",
            name: "Alice",
            role: "user",
          }}
          users={[CAPSTONE_USERS[0]]}
          devices={[]}
          initialSessions={[]}
          initialPagination={{ page: 1, pageSize: 10, total: 0, totalPages: 1 }}
          initialAuditEvents={normalizedEvents}
          initialTab="audit"
          windowsDownloadUrl={WINDOWS_DOWNLOAD_URL}
          adminDashboardUrl={ADMIN_DASHBOARD_URL}
        />
      );
      expect(userUiHtml).not.toContain("policy.update");
      expect(userUiHtml).not.toContain("MANGO Corporate LAN VPN Policy");
      expect(userUiHtml).not.toContain("Audit Events");
      expect(userUiHtml).not.toContain("ประวัติ Audit Event");
    }

    // 5c. Admin -> 200 org-wide sessions, CSV with user_email + formula neutralization, 200 Audit Events with id normalization & filtering
    const adminCookie = signSessionCookie("admin@company.local");

    const adminSessionsRes = await handleGetSessions(
      new Request("https://portal.mango.local/api/companion/sessions", {
        headers: { cookie: adminCookie },
      }),
      { repository: repo, netbirdClient: liveClient }
    );
    expect(adminSessionsRes.status).toBe(200);
    const adminSessionsBody = (await adminSessionsRes.json()) as {
      items: Array<{ userId: string }>;
    };
    expect(adminSessionsBody.items).toHaveLength(2);

    const adminCsvRes = await handleExportSessionsCsv(
      new Request("https://portal.mango.local/api/companion/sessions/export", {
        headers: { cookie: adminCookie },
      }),
      { repository: repo, netbirdClient: liveClient }
    );
    expect(adminCsvRes.status).toBe(200);
    const adminCsvBytes = new Uint8Array(await adminCsvRes.arrayBuffer());
    expect(Array.from(adminCsvBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const adminCsvText = Buffer.from(adminCsvBytes).toString("utf8");
    expect(adminCsvText.startsWith("\uFEFF")).toBe(true);
    expect(adminCsvText).toContain("user_email");
    expect(adminCsvText).toContain("alice@company.local");
    expect(adminCsvText).toContain("bob@company.local");
    expect(adminCsvText).toContain("'=CMD|'/C calc'!A0");
    expect(adminCsvText).toContain("'+SUM(A1:A2)");

    const adminAuditAll = await handleGetAuditEvents(
      new Request("https://portal.mango.local/api/companion/audit-events", {
        headers: { cookie: adminCookie },
      }),
      { netbirdClient: liveClient }
    );
    expect(adminAuditAll.status).toBe(200);
    const adminAuditAllBody = (await adminAuditAll.json()) as {
      items: NetBirdAuditEvent[];
      total: number;
      activities: string[];
    };
    expect(adminAuditAllBody.total).toBe(2);
    // Numeric id 9001 coerced to string "9001"
    expect(adminAuditAllBody.items.map((e) => e.id)).toEqual([
      "9001",
      "evt-9002",
    ]);
    expect(adminAuditAllBody.items.every((e) => typeof e.id === "string")).toBe(
      true
    );

    const adminAuditFiltered = await handleGetAuditEvents(
      new Request(
        "https://portal.mango.local/api/companion/audit-events?activity=policy.update&search=Corporate%20LAN",
        { headers: { cookie: adminCookie } }
      ),
      { netbirdClient: liveClient }
    );
    expect(adminAuditFiltered.status).toBe(200);
    const filteredBody = (await adminAuditFiltered.json()) as {
      items: NetBirdAuditEvent[];
      total: number;
    };
    expect(filteredBody.total).toBe(1);
    expect(filteredBody.items[0].id).toBe("9001");
  });

  // ---------------------------------------------------------------------------
  // Flow 6: Deep /api/companion/health readiness & secret-redaction check
  // ---------------------------------------------------------------------------
  it("Flow 6: reports 200 ok / 503 degraded on /api/companion/health without leaking secrets and redacts credentials in structured JSON logs", async () => {
    const dbUrlSecret =
      "postgresql://mango:SuperSecretDbPass99@postgres:5432/mango_companion";
    const netbirdPatSecret = "nbp_LiveSecretToken9876543210";
    const jwtSecret =
      "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyLWFsaWNlIiwiZW1haWwiOiJhbGljZUBjb21wYW55LmxvY2FsIn0.SignatureBytes1234567890";
    const cookieSecret = "mango_session=rawSessionPayload.rawHmacSignature";

    process.env.DATABASE_URL = dbUrlSecret;
    process.env.NETBIRD_API_TOKEN = netbirdPatSecret;
    process.env.SESSION_SECRET = TEST_SESSION_SECRET;

    // Healthy live readiness -> 200 ok
    const okRes = await handleGetHealth({
      netbirdApiMode: "live",
      checkDatabase: async () => ({ status: "ok", latencyMs: 4 }),
      checkNetBird: async () => ({ status: "ok", mode: "live", latencyMs: 12 }),
    });
    expect(okRes.status).toBe(200);
    const okText = await okRes.text();
    const okBody = JSON.parse(okText) as {
      status: string;
      checks: { database: { status: string }; netbird: { status: string } };
    };
    expect(okBody.status).toBe("ok");
    expect(okBody.checks.database.status).toBe("ok");
    expect(okBody.checks.netbird.status).toBe("ok");
    expect(okText).not.toContain("SuperSecretDbPass99");
    expect(okText).not.toContain(netbirdPatSecret);
    expect(okText).not.toContain(TEST_SESSION_SECRET);

    // Degraded live readiness -> 503 degraded
    const degradedRes = await handleGetHealth({
      netbirdApiMode: "live",
      checkDatabase: async () => ({ status: "ok", latencyMs: 3 }),
      checkNetBird: async () => ({
        status: "error",
        mode: "live",
        latencyMs: 3001,
      }),
    });
    expect(degradedRes.status).toBe(503);
    const degradedText = await degradedRes.text();
    const degradedBody = JSON.parse(degradedText) as { status: string };
    expect(degradedBody.status).toBe("degraded");
    expect(degradedText).not.toContain("SuperSecretDbPass99");
    expect(degradedText).not.toContain(netbirdPatSecret);

    // Structured JSON logger redacts tokens, cookies, passwords, JWTs, and DB credentials
    const capturedLines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((line: unknown) => {
      capturedLines.push(String(line));
    });

    const logger = createLogger("capstone-security-check");
    logger.error(
      `Upstream call failed with Authorization: Bearer ${jwtSecret}, Token ${netbirdPatSecret}, ${cookieSecret}, and ${dbUrlSecret}`,
      {
        password: "AdminPlainPassword!",
        netbirdToken: netbirdPatSecret,
        cookie: cookieSecret,
        database_url: dbUrlSecret,
        connectionHint: dbUrlSecret,
        error: new Error(`Failed connecting to ${dbUrlSecret}`),
      }
    );

    expect(capturedLines).toHaveLength(1);
    const rawLine = capturedLines[0];
    const parsedLog = JSON.parse(rawLine) as Record<string, unknown>;
    expect(parsedLog.service).toBe("mango-companion");
    expect(parsedLog.component).toBe("capstone-security-check");
    expect(parsedLog.level).toBe("error");
    expect(parsedLog.password).toBe("[REDACTED]");
    expect(parsedLog.netbirdToken).toBe("[REDACTED]");
    expect(parsedLog.cookie).toBe("[REDACTED]");
    expect(parsedLog.database_url).toBe("[REDACTED]");
    expect(parsedLog.connectionHint).toBe("postgresql://[REDACTED]");

    expect(rawLine).not.toContain("SuperSecretDbPass99");
    expect(rawLine).not.toContain(netbirdPatSecret);
    expect(rawLine).not.toContain("AdminPlainPassword!");
    expect(rawLine).not.toContain("SignatureBytes1234567890");
    expect(rawLine).not.toContain("rawSessionPayload.rawHmacSignature");
  });
});
