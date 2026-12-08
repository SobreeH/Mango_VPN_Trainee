import { afterEach, describe, expect, it } from "vitest";
import { handleGetSessions } from "@/lib/sessions/handler";
import {
  createMockSeedSessions,
  InMemoryVpnSessionRepository,
} from "@/db/sessions-repository";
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
});
