import crypto from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { POST as setThemeRoute } from "@/app/api/companion/theme/route";
import {
  handleExportSessionsCsv,
  handleGetSessions,
} from "@/lib/sessions/handler";
import {
  createMockSeedSessions,
  InMemoryVpnSessionRepository,
} from "@/db/sessions-repository";
import { verifySignedSessionCookie } from "@/lib/auth/request-user";
import { createNetBirdClient } from "@/lib/netbird/client";

describe("GET /api/companion/sessions", () => {
  const originalMode = process.env.NETBIRD_API_MODE;

  afterEach(() => {
    if (originalMode === undefined) {
      delete process.env.NETBIRD_API_MODE;
    } else {
      process.env.NETBIRD_API_MODE = originalMode;
    }
  });

  it("returns only the signed-in user's VPN Sessions for User role (enforcing isolation)", async () => {
    process.env.NETBIRD_API_MODE = "mock";
    const repository = new InMemoryVpnSessionRepository(
      createMockSeedSessions()
    );
    const netbirdClient = createNetBirdClient({ mode: "mock" });

    // Even if a non-admin user tries to pass another user's userId, it must be ignored
    const request = new Request(
      "http://portal.mango.localhost:8080/api/companion/sessions?userId=user-uuid-002",
      {
        headers: { "x-mango-mock-user": "alice@company.local" },
      }
    );

    const response = await handleGetSessions(request, {
      repository,
      netbirdClient,
    });
    expect(response.status).toBe(200);

    const body = (await response.json()) as {
      items: Array<{ userId: string; userEmail: string }>;
      pagination: { page: number; pageSize: number; total: number; totalPages: number };
    };

    expect(body.pagination.total).toBe(2);
    expect(body.items.every((item) => item.userId === "user-uuid-001")).toBe(
      true
    );
  });

  it("returns all users' VPN Sessions with pagination for Admin role", async () => {
    process.env.NETBIRD_API_MODE = "mock";
    const repository = new InMemoryVpnSessionRepository(
      createMockSeedSessions()
    );
    const netbirdClient = createNetBirdClient({ mode: "mock" });

    const page1Res = await handleGetSessions(
      new Request(
        "http://portal.mango.localhost:8080/api/companion/sessions?page=1&pageSize=2",
        {
          headers: { "x-mango-mock-user": "admin@company.local" },
        }
      ),
      { repository, netbirdClient }
    );

    expect(page1Res.status).toBe(200);
    const page1 = (await page1Res.json()) as {
      items: Array<{ id: string }>;
      pagination: { page: number; pageSize: number; total: number; totalPages: number };
    };
    expect(page1.items).toHaveLength(2);
    expect(page1.pagination).toEqual({
      page: 1,
      pageSize: 2,
      total: 3,
      totalPages: 2,
    });

    const page2Res = await handleGetSessions(
      new Request(
        "http://portal.mango.localhost:8080/api/companion/sessions?page=2&pageSize=2",
        {
          headers: { "x-mango-mock-user": "admin@company.local" },
        }
      ),
      { repository, netbirdClient }
    );
    const page2 = (await page2Res.json()) as { items: Array<{ id: string }> };
    expect(page2.items).toHaveLength(1);
  });

  it("returns HTTP 401 when unauthenticated", async () => {
    process.env.NETBIRD_API_MODE = "mock";
    const repository = new InMemoryVpnSessionRepository(
      createMockSeedSessions()
    );
    const netbirdClient = createNetBirdClient({ mode: "mock" });

    const response = await handleGetSessions(
      new Request(
        "http://portal.mango.localhost:8080/api/companion/sessions",
        {
          headers: { "x-mango-mock-user": "anonymous" },
        }
      ),
      { repository, netbirdClient }
    );

    expect(response.status).toBe(401);
  });

  it("returns HTTP 400 for invalid query parameters", async () => {
    process.env.NETBIRD_API_MODE = "mock";
    const repository = new InMemoryVpnSessionRepository(
      createMockSeedSessions()
    );
    const netbirdClient = createNetBirdClient({ mode: "mock" });

    const response = await handleGetSessions(
      new Request(
        "http://portal.mango.localhost:8080/api/companion/sessions?status=invalid",
        {
          headers: { "x-mango-mock-user": "admin@company.local" },
        }
      ),
      { repository, netbirdClient }
    );

    expect(response.status).toBe(400);
  });

  it("handles malformed percent-encoded cookies without throwing HTTP 500", async () => {
    process.env.NETBIRD_API_MODE = "mock";
    const repository = new InMemoryVpnSessionRepository(
      createMockSeedSessions()
    );
    const netbirdClient = createNetBirdClient({ mode: "mock" });

    const response = await handleGetSessions(
      new Request(
        "http://portal.mango.localhost:8080/api/companion/sessions",
        {
          headers: {
            cookie: "broken=%E0%A4%A; mango_mock_user=alice@company.local",
          },
        }
      ),
      { repository, netbirdClient }
    );

    expect(response.status).toBe(200);
  });

  it("rejects mock user headers/cookies in NETBIRD_API_MODE=live with HTTP 401", async () => {
    process.env.NETBIRD_API_MODE = "live";
    const repository = new InMemoryVpnSessionRepository(
      createMockSeedSessions()
    );
    const netbirdClient = createNetBirdClient({ mode: "mock" });

    const response = await handleGetSessions(
      new Request(
        "http://portal.mango.localhost:8080/api/companion/sessions",
        {
          headers: {
            "x-mango-mock-user": "admin@company.local",
            cookie: "mango_mock_user=admin@company.local",
          },
        }
      ),
      { repository, netbirdClient }
    );

    expect(response.status).toBe(401);
  });

  it("verifies signed session cookies (valid, tampered, and expired)", () => {
    const secret = "test-session-secret-32-bytes-minimum";

    const sign = (payload: object) => {
      const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
        "base64url"
      );
      const sig = crypto
        .createHmac("sha256", secret)
        .update(encoded)
        .digest("base64url");
      return `${encoded}.${sig}`;
    };

    const validCookie = sign({
      email: "alice@company.local",
      exp: Date.now() + 60_000,
    });
    expect(verifySignedSessionCookie(validCookie, secret)).toEqual({
      email: "alice@company.local",
    });

    const tamperedCookie = `${validCookie.slice(0, -2)}AA`;
    expect(verifySignedSessionCookie(tamperedCookie, secret)).toBeNull();

    const expiredCookie = sign({
      email: "alice@company.local",
      exp: Date.now() - 1_000,
    });
    expect(verifySignedSessionCookie(expiredCookie, secret)).toBeNull();
  });

  it("supports ?search= filtering by device name or VPN IP while preserving RBAC", async () => {
    process.env.NETBIRD_API_MODE = "mock";
    const repository = new InMemoryVpnSessionRepository(
      createMockSeedSessions()
    );
    const netbirdClient = createNetBirdClient({ mode: "mock" });

    // Alice searches for LAPTOP -> matches only her LAPTOP-WIN11-02
    const userRes = await handleGetSessions(
      new Request(
        "http://portal.mango.localhost:8080/api/companion/sessions?search=laptop",
        { headers: { "x-mango-mock-user": "alice@company.local" } }
      ),
      { repository, netbirdClient }
    );
    expect(userRes.status).toBe(200);
    const userBody = (await userRes.json()) as {
      items: Array<{ deviceName: string }>;
      pagination: { total: number };
    };
    expect(userBody.pagination.total).toBe(1);
    expect(userBody.items[0].deviceName).toBe("LAPTOP-WIN11-02");

    // Alice searches for ADMIN -> must return 0 (RBAC isolation enforced)
    const isolatedRes = await handleGetSessions(
      new Request(
        "http://portal.mango.localhost:8080/api/companion/sessions?search=ADMIN",
        { headers: { "x-mango-mock-user": "alice@company.local" } }
      ),
      { repository, netbirdClient }
    );
    const isolatedBody = (await isolatedRes.json()) as {
      pagination: { total: number };
    };
    expect(isolatedBody.pagination.total).toBe(0);
  });

  it("exports filtered CSV with UTF-8 BOM and enforces RBAC on GET /api/companion/sessions/export", async () => {
    process.env.NETBIRD_API_MODE = "mock";
    const repository = new InMemoryVpnSessionRepository(
      createMockSeedSessions()
    );
    const netbirdClient = createNetBirdClient({ mode: "mock" });

    // Admin export includes user_email and all matching rows with UTF-8 BOM
    const adminRes = await handleExportSessionsCsv(
      new Request(
        "http://portal.mango.localhost:8080/api/companion/sessions/export?status=active",
        { headers: { "x-mango-mock-user": "admin@company.local" } }
      ),
      { repository, netbirdClient }
    );
    expect(adminRes.status).toBe(200);
    expect(adminRes.headers.get("content-type")).toContain("text/csv");
    const adminBytes = new Uint8Array(await adminRes.arrayBuffer());
    expect(Array.from(adminBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const adminCsv = new TextDecoder("utf-8").decode(adminBytes);
    expect(adminCsv).toContain("user_email,device_name");
    expect(adminCsv).toContain("ADMIN-WIN11-01");
    expect(adminCsv).toContain("DESKTOP-WIN11-01");
    expect(adminCsv).not.toContain("LAPTOP-WIN11-02");

    // User export omits user_email and scopes strictly to own sessions
    const userRes = await handleExportSessionsCsv(
      new Request(
        "http://portal.mango.localhost:8080/api/companion/sessions/export",
        { headers: { "x-mango-mock-user": "alice@company.local" } }
      ),
      { repository, netbirdClient }
    );
    expect(userRes.status).toBe(200);
    const userCsv = await userRes.text();
    expect(userCsv).not.toContain("ADMIN-WIN11-01");
    expect(userCsv).toContain("DESKTOP-WIN11-01");

    // Unauthenticated returns 401
    const unauthRes = await handleExportSessionsCsv(
      new Request(
        "http://portal.mango.localhost:8080/api/companion/sessions/export",
        { headers: { "x-mango-mock-user": "anonymous" } }
      ),
      { repository, netbirdClient }
    );
    expect(unauthRes.status).toBe(401);
  });

  it("persists mango_theme cookie via POST /api/companion/theme", async () => {
    const res = await setThemeRoute(
      new Request("http://portal.mango.localhost:8080/api/companion/theme", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ theme: "light" }),
      })
    );
    expect(res.status).toBe(200);
    expect(res.cookies.get("mango_theme")?.value).toBe("light");
  });
});
