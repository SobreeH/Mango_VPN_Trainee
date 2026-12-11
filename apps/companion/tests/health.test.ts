import { afterEach, describe, expect, it } from "vitest";
import { GET } from "@/app/api/companion/health/route";
import { handleGetHealth } from "@/lib/health/handler";

describe("GET /api/companion/health", () => {
  const originalMode = process.env.NETBIRD_API_MODE;
  const originalDbUrl = process.env.DATABASE_URL;

  afterEach(() => {
    if (originalMode === undefined) {
      delete process.env.NETBIRD_API_MODE;
    } else {
      process.env.NETBIRD_API_MODE = originalMode;
    }
    if (originalDbUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDbUrl;
    }
  });

  it("returns HTTP 200 in NETBIRD_API_MODE=mock when DATABASE_URL is unset", async () => {
    process.env.NETBIRD_API_MODE = "mock";
    delete process.env.DATABASE_URL;
    const response = await GET();

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      status: string;
      service: string;
      netbirdApiMode: string;
      checks: {
        database: { status: string };
        netbird: { status: string; mode: string };
      };
      timestamp: string;
    };

    expect(body.status).toBe("ok");
    expect(body.service).toBe("mango-companion");
    expect(body.netbirdApiMode).toBe("mock");
    expect(body.checks.database.status).toBe("not_configured");
    expect(body.checks.netbird).toEqual({ status: "mock", mode: "mock" });
    expect(Number.isNaN(Date.parse(body.timestamp))).toBe(false);
  });

  it("returns HTTP 200 in live mode when both PostgreSQL and NetBird probes succeed", async () => {
    const response = await handleGetHealth({
      netbirdApiMode: "live",
      checkDatabase: async () => ({ status: "ok", latencyMs: 4 }),
      checkNetBird: async (mode) => ({ status: "ok", mode, latencyMs: 12 }),
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      status: string;
      netbirdApiMode: string;
      checks: {
        database: { status: string; latencyMs: number };
        netbird: { status: string; mode: string; latencyMs: number };
      };
    };
    expect(body.status).toBe("ok");
    expect(body.netbirdApiMode).toBe("live");
    expect(body.checks.database).toEqual({ status: "ok", latencyMs: 4 });
    expect(body.checks.netbird).toEqual({
      status: "ok",
      mode: "live",
      latencyMs: 12,
    });
  });

  it("returns HTTP 503 degraded in live mode when PostgreSQL probe fails without leaking credentials", async () => {
    const response = await handleGetHealth({
      netbirdApiMode: "live",
      checkDatabase: async () => ({ status: "error", latencyMs: 15 }),
      checkNetBird: async (mode) => ({ status: "ok", mode, latencyMs: 10 }),
    });

    expect(response.status).toBe(503);
    const raw = await response.text();
    const body = JSON.parse(raw) as {
      status: string;
      checks: { database: { status: string }; netbird: { status: string } };
    };
    expect(body.status).toBe("degraded");
    expect(body.checks.database.status).toBe("error");
    expect(body.checks.netbird.status).toBe("ok");
    expect(raw).not.toContain("postgresql://");
  });

  it("returns HTTP 503 degraded in live mode when NetBird API probe fails", async () => {
    const response = await handleGetHealth({
      netbirdApiMode: "live",
      checkDatabase: async () => ({ status: "ok", latencyMs: 3 }),
      checkNetBird: async (mode) => ({ status: "error", mode, latencyMs: 50 }),
    });

    expect(response.status).toBe(503);
    const body = (await response.json()) as {
      status: string;
      checks: { database: { status: string }; netbird: { status: string } };
    };
    expect(body.status).toBe("degraded");
    expect(body.checks.database.status).toBe("ok");
    expect(body.checks.netbird.status).toBe("error");
  });

  it("returns HTTP 503 degraded in mock mode if configured database probe errors", async () => {
    const response = await handleGetHealth({
      netbirdApiMode: "mock",
      checkDatabase: async () => ({ status: "error", latencyMs: 8 }),
      checkNetBird: async (mode) => ({ status: "mock", mode }),
    });

    expect(response.status).toBe(503);
    const body = (await response.json()) as { status: string };
    expect(body.status).toBe("degraded");
  });
});
