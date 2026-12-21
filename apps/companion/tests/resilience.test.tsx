import crypto from "node:crypto";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import CompanionError from "@/app/error";
import {
  PortalClient,
  type PortalClientProps,
} from "@/components/PortalClient";
import {
  createMockSeedSessions,
  InMemoryVpnSessionRepository,
} from "@/db/sessions-repository";
import {
  clearUsersCache,
  SESSION_COOKIE_NAME,
} from "@/lib/auth/request-user";
import { formatLogEntry, type Logger } from "@/lib/logger";
import { createNetBirdClient } from "@/lib/netbird/client";
import { MOCK_NETBIRD_PEERS, MOCK_NETBIRD_USERS } from "@/lib/netbird/mock";
import type { NetBirdClient } from "@/lib/netbird/types";
import { loadPortalData } from "@/lib/portal/load-portal-data";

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
  initialLocale: "en",
  apiMode: "live",
  user: {
    id: "user-uuid-001",
    email: "alice@company.local",
    name: "Alice",
    role: "user",
    provisioned: true,
  },
  users: [MOCK_NETBIRD_USERS[0]],
  devices: [MOCK_NETBIRD_PEERS[0]],
  initialSessions: [
    {
      id: "sess-1",
      userId: "user-uuid-001",
      userEmail: "alice@company.local",
      deviceId: "peer-uuid-001",
      deviceName: "DESKTOP-WIN11-01",
      vpnIp: "100.64.0.12",
      connectedAt: "2026-12-08T08:00:00.000Z",
      disconnectedAt: null,
      status: "active",
    },
  ],
  initialPagination: { page: 1, pageSize: 10, total: 1, totalPages: 1 },
  windowsDownloadUrl: "/downloads/mango-vpn-setup.exe",
  adminDashboardUrl: "https://admin.mango.local",
};

describe("Issue #130 — Companion Portal upstream resilience, error boundary & accessibility", () => {
  const originalMode = process.env.NETBIRD_API_MODE;
  const originalSecret = process.env.SESSION_SECRET;
  const originalBaseUrl = process.env.NETBIRD_API_BASE_URL;
  const originalToken = process.env.NETBIRD_API_TOKEN;

  afterEach(() => {
    process.env.NETBIRD_API_MODE = originalMode;
    process.env.SESSION_SECRET = originalSecret;
    process.env.NETBIRD_API_BASE_URL = originalBaseUrl;
    process.env.NETBIRD_API_TOKEN = originalToken;
    clearUsersCache();
  });

  it("degrades gracefully on NetBird 502 / timeout without crashing and still serves VPN Session history", async () => {
    process.env.NETBIRD_API_MODE = "live";
    process.env.SESSION_SECRET = "0123456789abcdef0123456789abcdef";

    const logLines: string[] = [];
    const testLogger: Logger = {
      debug: (msg, meta) => logLines.push(formatLogEntry("debug", "test", msg, meta)),
      info: (msg, meta) => logLines.push(formatLogEntry("info", "test", msg, meta)),
      warn: (msg, meta) => logLines.push(formatLogEntry("warn", "test", msg, meta)),
      error: (msg, meta) => logLines.push(formatLogEntry("error", "test", msg, meta)),
    };

    const failingClient: NetBirdClient = {
      mode: "live",
      listPeers: async () => {
        throw new Error(
          "NetBird API request failed for /peers with HTTP 502 (Token super-secret-pat-value-9999)"
        );
      },
      listUsers: async () => {
        throw new Error("NetBird API request for /users timed out after 10000ms.");
      },
      listPostureChecks: async () => {
        throw new Error("NetBird API request failed for /posture-checks with HTTP 503.");
      },
      listAuditEvents: async () => {
        throw new Error("NetBird API request failed for /events/audit with HTTP 502.");
      },
    };

    const repo = new InMemoryVpnSessionRepository(createMockSeedSessions());
    const cookie = `${SESSION_COOKIE_NAME}=${signSession(
      "alice@company.local",
      process.env.SESSION_SECRET
    )}`;

    const result = await loadPortalData({
      cookieHeader: cookie,
      netbirdClient: failingClient,
      repository: repo,
      logger: testLogger,
    });

    expect(result.netbirdDegraded).toBe(true);
    expect(result.user).not.toBeNull();
    expect(result.user?.email).toBe("alice@company.local");
    expect(result.user?.role).toBe("user");
    expect(result.devices).toEqual([]);
    // Alice's PostgreSQL/repository VPN Session history is still served!
    expect(result.initialSessions.length).toBe(2);
    expect(
      result.initialSessions.every((s) => s.userEmail === "alice@company.local")
    ).toBe(true);
    expect(result.initialPagination.total).toBe(2);

    // Structured logs must never leak tokens
    const combinedLogs = logLines.join("\n");
    expect(combinedLogs).toContain("Failed to load NetBird peers");
    expect(combinedLogs).not.toContain("super-secret-pat-value-9999");
  });

  it("marks netbirdDegraded when Admin listAuditEvents or listPeers fails while keeping Admin VPN Session history", async () => {
    process.env.NETBIRD_API_MODE = "live";
    process.env.SESSION_SECRET = "0123456789abcdef0123456789abcdef";

    const partialClient: NetBirdClient = {
      mode: "live",
      listPeers: async () => {
        throw new Error("NetBird API request for /peers timed out after 10000ms.");
      },
      listUsers: async () => [...MOCK_NETBIRD_USERS],
      listPostureChecks: async () => [],
      listAuditEvents: async () => {
        throw new Error("NetBird API request failed for /events/audit with HTTP 502.");
      },
    };

    const repo = new InMemoryVpnSessionRepository(createMockSeedSessions());
    const cookie = `${SESSION_COOKIE_NAME}=${signSession(
      "admin@company.local",
      process.env.SESSION_SECRET
    )}`;

    const result = await loadPortalData({
      cookieHeader: cookie,
      netbirdClient: partialClient,
      repository: repo,
    });

    expect(result.netbirdDegraded).toBe(true);
    expect(result.user?.role).toBe("admin");
    expect(result.initialAuditEvents).toEqual([]);
    // Admin still gets all 3 seed VPN Sessions across users
    expect(result.initialSessions.length).toBe(3);
  });

  it("returns netbirdDegraded: false when NetBird API responds normally", async () => {
    process.env.NETBIRD_API_MODE = "live";
    process.env.SESSION_SECRET = "0123456789abcdef0123456789abcdef";

    const healthyClient: NetBirdClient = {
      mode: "live",
      listPeers: async () => [...MOCK_NETBIRD_PEERS],
      listUsers: async () => [...MOCK_NETBIRD_USERS],
      listPostureChecks: async () => [],
      listAuditEvents: async () => [],
    };

    const repo = new InMemoryVpnSessionRepository(createMockSeedSessions());
    const cookie = `${SESSION_COOKIE_NAME}=${signSession(
      "alice@company.local",
      process.env.SESSION_SECRET
    )}`;

    const result = await loadPortalData({
      cookieHeader: cookie,
      netbirdClient: healthyClient,
      repository: repo,
    });

    expect(result.netbirdDegraded).toBe(false);
    expect(result.devices.length).toBeGreaterThan(0);
    expect(result.initialSessions.length).toBe(2);
  });

  it("renders localized degraded connectivity banner in both th and en and omits it when healthy", () => {
    const enDegraded = renderToStaticMarkup(
      <PortalClient {...BASE_PROPS} initialLocale="en" netbirdDegraded={true} />
    );
    expect(enDegraded).toContain('class="degraded-banner"');
    expect(enDegraded).toContain('role="status"');
    expect(enDegraded).toContain('aria-live="polite"');
    expect(enDegraded).toContain("MANGO VPN API Temporarily Unavailable");
    expect(enDegraded).toContain("Retry connection");
    // Cached VPN Session history still renders on the page
    expect(enDegraded).toContain("DESKTOP-WIN11-01");

    const thDegraded = renderToStaticMarkup(
      <PortalClient {...BASE_PROPS} initialLocale="th" netbirdDegraded={true} />
    );
    expect(thDegraded).toContain('class="degraded-banner"');
    expect(thDegraded).toContain("ไม่สามารถเชื่อมต่อ MANGO VPN API ได้ชั่วคราว");
    expect(thDegraded).toContain("ลองเชื่อมต่อใหม่");

    const healthyHtml = renderToStaticMarkup(
      <PortalClient {...BASE_PROPS} initialLocale="en" netbirdDegraded={false} />
    );
    expect(healthyHtml).not.toContain("degraded-banner");
    expect(healthyHtml).toContain("Portal Online");
  });

  it("includes accessible table captions, column scopes, and ARIA labels across tables and controls", () => {
    const sessionsHtml = renderToStaticMarkup(
      <PortalClient
        {...BASE_PROPS}
        initialLocale="en"
        initialTab="sessions"
      />
    );
    expect(sessionsHtml).toContain('<caption class="sr-only">VPN Session History</caption>');
    expect(sessionsHtml).toContain('scope="col"');
    expect(sessionsHtml).toContain('aria-label="Language switcher"');
    expect(sessionsHtml).toContain('aria-label="Color theme"');
    expect(sessionsHtml).toContain('aria-label="Role: User"');

    const auditHtml = renderToStaticMarkup(
      <PortalClient
        {...BASE_PROPS}
        initialLocale="en"
        user={{
          id: "user-uuid-002",
          email: "admin@company.local",
          name: "MANGO Admin",
          role: "admin",
          provisioned: true,
        }}
        initialTab="audit"
        initialAuditEvents={[
          {
            id: "101",
            timestamp: "2026-12-11T08:00:00Z",
            activity: "Peer added to account",
            activity_code: "user.peer.add",
            initiator_id: "user-uuid-001",
            initiator_name: "Alice",
            initiator_email: "alice@company.local",
            target_id: "peer-uuid-001",
            meta: { name: "DESKTOP-WIN11-01" },
          },
        ]}
      />
    );
    expect(auditHtml).toContain('<caption class="sr-only">Audit Events</caption>');
    expect(auditHtml).toContain('scope="col"');
  });

  it("renders secret-safe bilingual Next.js error boundary without leaking error.message, stack, or secrets", () => {
    const sensitiveError = new Error(
      "FATAL: postgresql://mango:supersecret@postgres:5432/mango_companion Authorization: Token nbp_secret_12345"
    ) as Error & { digest?: string };
    sensitiveError.stack =
      "Error: boom\n    at secretInternalHandler (/app/src/lib/secret.ts:42:10)";
    sensitiveError.digest = "invalid digest with spaces / secrets";

    const html = renderToStaticMarkup(
      <CompanionError error={sensitiveError} reset={vi.fn()} />
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain("ลองใหม่ / Try again");
    expect(html).toContain("Something went wrong");
    expect(html).not.toContain("supersecret");
    expect(html).not.toContain("nbp_secret_12345");
    expect(html).not.toContain("secretInternalHandler");
    expect(html).not.toContain("invalid digest");
  });

  it("handles NetBird API HTTP 401 and 404 gracefully in loadPortalData without crashing or leaking tokens", async () => {
    process.env.NETBIRD_API_MODE = "live";
    process.env.SESSION_SECRET = "0123456789abcdef0123456789abcdef";

    const secretToken = "nbp_live_secret_token_should_never_leak";

    for (const [status, expectedReason] of [
      [401, "auth"],
      [404, "not_found"],
    ] as const) {
      clearUsersCache();
      const logLines: string[] = [];
      const testLogger: Logger = {
        debug: (msg, meta) => logLines.push(formatLogEntry("debug", "test", msg, meta)),
        info: (msg, meta) => logLines.push(formatLogEntry("info", "test", msg, meta)),
        warn: (msg, meta) => logLines.push(formatLogEntry("warn", "test", msg, meta)),
        error: (msg, meta) => logLines.push(formatLogEntry("error", "test", msg, meta)),
      };

      const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
        new Response(JSON.stringify({ message: "not found or unauthorized" }), {
          status,
          headers: { "Content-Type": "application/json" },
        })
      );

      const liveClient = createNetBirdClient({
        mode: "live",
        baseUrl: "http://netbird-server:80/api",
        token: secretToken,
        fetchImpl: mockFetch,
      });

      const repo = new InMemoryVpnSessionRepository(createMockSeedSessions());
      const cookie = `${SESSION_COOKIE_NAME}=${signSession(
        "alice@company.local",
        process.env.SESSION_SECRET
      )}`;

      const result = await loadPortalData({
        cookieHeader: cookie,
        netbirdClient: liveClient,
        repository: repo,
        logger: testLogger,
      });

      expect(result.netbirdDegraded).toBe(true);
      expect(result.netbirdErrorReason).toBe(expectedReason);
      expect(result.user).not.toBeNull();
      expect(result.user?.email).toBe("alice@company.local");
      expect(result.user?.degraded).toBe(true);
      expect(result.devices).toEqual([]);
      expect(result.initialSessions.length).toBe(2);

      const combinedLogs = logLines.join("\n");
      expect(combinedLogs).not.toContain(secretToken);
      expect(combinedLogs).not.toContain(cookie);
    }
  });

  it("handles missing NETBIRD_API_TOKEN in live mode gracefully without throwing in SSR", async () => {
    process.env.NETBIRD_API_MODE = "live";
    process.env.NETBIRD_API_BASE_URL = "http://netbird-server:80/api";
    delete process.env.NETBIRD_API_TOKEN;
    process.env.SESSION_SECRET = "0123456789abcdef0123456789abcdef";

    const logLines: string[] = [];
    const testLogger: Logger = {
      debug: (msg, meta) => logLines.push(formatLogEntry("debug", "test", msg, meta)),
      info: (msg, meta) => logLines.push(formatLogEntry("info", "test", msg, meta)),
      warn: (msg, meta) => logLines.push(formatLogEntry("warn", "test", msg, meta)),
      error: (msg, meta) => logLines.push(formatLogEntry("error", "test", msg, meta)),
    };

    const repo = new InMemoryVpnSessionRepository(createMockSeedSessions());
    const cookie = `${SESSION_COOKIE_NAME}=${signSession(
      "alice@company.local",
      process.env.SESSION_SECRET
    )}`;

    const result = await loadPortalData({
      cookieHeader: cookie,
      repository: repo,
      logger: testLogger,
    });

    expect(result.netbirdDegraded).toBe(true);
    expect(result.netbirdErrorReason).toBe("config");
    expect(result.user?.email).toBe("alice@company.local");
    expect(result.user?.degraded).toBe(true);
    expect(result.initialSessions.length).toBe(2);
    expect(logLines.join("\n")).toContain("Failed to initialize NetBird API client");
  });

  it("renders bilingual MANGO VPN API guidance banner without leaking env vars while preserving header, language toggle, and Sign out", () => {
    const enNotFound = renderToStaticMarkup(
      <PortalClient
        {...BASE_PROPS}
        initialLocale="en"
        netbirdDegraded={true}
        netbirdErrorReason="not_found"
      />
    );
    expect(enNotFound).toContain('class="degraded-banner"');
    expect(enNotFound).toContain("HTTP 404");
    expect(enNotFound).toContain("MANGO VPN API");
    expect(enNotFound).not.toContain("NETBIRD_API_TOKEN");
    expect(enNotFound).not.toContain("NETBIRD_API_BASE_URL");
    expect(enNotFound).toContain('aria-label="Language switcher"');
    expect(enNotFound).toContain("Sign out");

    const thAuth = renderToStaticMarkup(
      <PortalClient
        {...BASE_PROPS}
        initialLocale="th"
        netbirdDegraded={true}
        netbirdErrorReason="auth"
      />
    );
    expect(thAuth).toContain('class="degraded-banner"');
    expect(thAuth).toContain("HTTP 401/403");
    expect(thAuth).toContain("MANGO VPN API");
    expect(thAuth).not.toContain("NETBIRD_API_TOKEN");
    expect(thAuth).toContain('aria-label="สลับภาษา"');
    expect(thAuth).toContain("ออกจากระบบ");
  });
});
