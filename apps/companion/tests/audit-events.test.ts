import { afterEach, describe, expect, it, vi } from "vitest";
import { handleGetAuditEvents } from "@/lib/audit/handler";
import { createNetBirdClient } from "@/lib/netbird/client";
import type { NetBirdClient } from "@/lib/netbird/types";

describe("GET /api/companion/audit-events & NetBirdClient.listAuditEvents()", () => {
  const originalMode = process.env.NETBIRD_API_MODE;

  afterEach(() => {
    if (originalMode === undefined) {
      delete process.env.NETBIRD_API_MODE;
    } else {
      process.env.NETBIRD_API_MODE = originalMode;
    }
  });

  it("returns HTTP 401 when unauthenticated", async () => {
    process.env.NETBIRD_API_MODE = "mock";
    const netbirdClient = createNetBirdClient({ mode: "mock" });

    const response = await handleGetAuditEvents(
      new Request(
        "http://portal.mango.localhost:8080/api/companion/audit-events",
        {
          headers: { "x-mango-mock-user": "anonymous" },
        }
      ),
      { netbirdClient }
    );

    expect(response.status).toBe(401);
  });

  it("returns HTTP 401 in live mode when no valid signed session cookie is present", async () => {
    process.env.NETBIRD_API_MODE = "live";
    const netbirdClient = createNetBirdClient({ mode: "mock" });

    const response = await handleGetAuditEvents(
      new Request(
        "http://portal.mango.localhost:8080/api/companion/audit-events",
        {
          headers: {
            "x-mango-mock-user": "admin@company.local",
            cookie: "mango_mock_user=admin@company.local",
          },
        }
      ),
      { netbirdClient }
    );

    expect(response.status).toBe(401);
  });

  it("returns HTTP 403 Forbidden for non-Admin User sessions without leaking Audit Event data", async () => {
    process.env.NETBIRD_API_MODE = "mock";
    const listAuditEventsSpy = vi.fn();
    const baseMock = createNetBirdClient({ mode: "mock" });
    const netbirdClient: NetBirdClient = {
      mode: "mock",
      listPeers: () => baseMock.listPeers(),
      listUsers: () => baseMock.listUsers(),
      listPostureChecks: () => baseMock.listPostureChecks(),
      listAuditEvents: listAuditEventsSpy,
    };

    const response = await handleGetAuditEvents(
      new Request(
        "http://portal.mango.localhost:8080/api/companion/audit-events",
        {
          headers: { "x-mango-mock-user": "alice@company.local" },
        }
      ),
      { netbirdClient }
    );

    expect(response.status).toBe(403);
    const body = (await response.json()) as { error: string; items?: unknown };
    expect(body.error).toMatch(/Admin role required/i);
    expect(body.items).toBeUndefined();
    expect(listAuditEventsSpy).not.toHaveBeenCalled();
  });

  it("returns HTTP 200 with sorted Audit Events and supports ?search= and ?activity= filtering for Admin", async () => {
    process.env.NETBIRD_API_MODE = "mock";
    const netbirdClient = createNetBirdClient({ mode: "mock" });

    const allRes = await handleGetAuditEvents(
      new Request(
        "http://portal.mango.localhost:8080/api/companion/audit-events",
        {
          headers: { "x-mango-mock-user": "admin@company.local" },
        }
      ),
      { netbirdClient }
    );
    expect(allRes.status).toBe(200);
    const allBody = (await allRes.json()) as {
      items: Array<{
        id: string;
        timestamp: string;
        activity_code: string;
      }>;
      total: number;
      activities: string[];
    };
    expect(allBody.total).toBeGreaterThanOrEqual(4);
    expect(allBody.activities).toContain("policy.update");
    expect(allBody.activities).toContain("user.peer.add");
    // Newest first
    expect(Date.parse(allBody.items[0].timestamp)).toBeGreaterThanOrEqual(
      Date.parse(allBody.items[1].timestamp)
    );

    // Filter by activity_code
    const actRes = await handleGetAuditEvents(
      new Request(
        "http://portal.mango.localhost:8080/api/companion/audit-events?activity=user.peer.add",
        {
          headers: { "x-mango-mock-user": "admin@company.local" },
        }
      ),
      { netbirdClient }
    );
    expect(actRes.status).toBe(200);
    const actBody = (await actRes.json()) as {
      items: Array<{ activity_code: string; meta: Record<string, unknown> }>;
      total: number;
    };
    expect(actBody.total).toBe(1);
    expect(actBody.items[0].activity_code).toBe("user.peer.add");
    expect(actBody.items[0].meta.name).toBe("DESKTOP-WIN11-01");

    // Filter by search substring (meta / initiator)
    const searchRes = await handleGetAuditEvents(
      new Request(
        "http://portal.mango.localhost:8080/api/companion/audit-events?search=LAPTOP-WIN11-02",
        {
          headers: { "x-mango-mock-user": "admin@company.local" },
        }
      ),
      { netbirdClient }
    );
    expect(searchRes.status).toBe(200);
    const searchBody = (await searchRes.json()) as {
      items: Array<{ activity_code: string }>;
      total: number;
    };
    expect(searchBody.total).toBe(1);
    expect(searchBody.items[0].activity_code).toBe("peer.login.expire");
  });

  it("returns HTTP 400 on invalid query parameters", async () => {
    process.env.NETBIRD_API_MODE = "mock";
    const netbirdClient = createNetBirdClient({ mode: "mock" });

    const response = await handleGetAuditEvents(
      new Request(
        "http://portal.mango.localhost:8080/api/companion/audit-events?limit=0",
        {
          headers: { "x-mango-mock-user": "admin@company.local" },
        }
      ),
      { netbirdClient }
    );

    expect(response.status).toBe(400);
  });

  it("returns HTTP 502 when NetBird /events/audit fails", async () => {
    process.env.NETBIRD_API_MODE = "mock";
    const baseMock = createNetBirdClient({ mode: "mock" });
    const failingClient: NetBirdClient = {
      mode: "live",
      listPeers: () => baseMock.listPeers(),
      listUsers: () => baseMock.listUsers(),
      listPostureChecks: () => baseMock.listPostureChecks(),
      listAuditEvents: async () => {
        throw new Error("Upstream failed with Token super-secret-pat-value");
      },
    };
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await handleGetAuditEvents(
      new Request(
        "http://portal.mango.localhost:8080/api/companion/audit-events",
        {
          headers: { "x-mango-mock-user": "admin@company.local" },
        }
      ),
      { netbirdClient: failingClient }
    );

    expect(response.status).toBe(502);
    const body = (await response.json()) as { error: string };
    expect(body.error).not.toContain("super-secret-pat-value");
    expect(errSpy).toHaveBeenCalled();
    const logged = String(errSpy.mock.calls[0]?.[0] ?? "");
    expect(logged).not.toContain("super-secret-pat-value");
    errSpy.mockRestore();
  });

  it("normalizes numeric & string IDs, nullable fields, and skips malformed entries in live listAuditEvents()", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            id: 9001,
            timestamp: "2026-12-11T08:00:00Z",
            activity: "Peer added to account",
            activity_code: "user.peer.add",
            initiator_id: "user-1",
            initiator_name: null,
            initiator_email: null,
            target_id: null,
            meta: null,
          },
          {
            id: "9002",
            timestamp: "2026-12-11T08:05:00Z",
            activity: "Policy updated",
            meta: { name: "Corp LAN" },
          },
          {
            // Malformed entry missing required timestamp & activity
            id: { bad: true },
          },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const client = createNetBirdClient({
      mode: "live",
      baseUrl: "http://netbird-server:80/api",
      token: "test-pat-token",
      fetchImpl: mockFetch,
    });

    const events = await client.listAuditEvents();
    expect(events).toHaveLength(2);
    expect(events[0]).toEqual({
      id: "9001",
      timestamp: "2026-12-11T08:00:00Z",
      activity: "Peer added to account",
      activity_code: "user.peer.add",
      initiator_id: "user-1",
      initiator_name: "",
      initiator_email: "",
      target_id: "",
      meta: {},
    });
    expect(events[1]).toEqual({
      id: "9002",
      timestamp: "2026-12-11T08:05:00Z",
      activity: "Policy updated",
      activity_code: "",
      initiator_id: "",
      initiator_name: "",
      initiator_email: "",
      target_id: "",
      meta: { name: "Corp LAN" },
    });
    expect(warnSpy).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });
});
