import { afterEach, describe, expect, it } from "vitest";
import { GET } from "@/app/api/companion/health/route";

describe("GET /api/companion/health", () => {
  const originalMode = process.env.NETBIRD_API_MODE;

  afterEach(() => {
    if (originalMode === undefined) {
      delete process.env.NETBIRD_API_MODE;
    } else {
      process.env.NETBIRD_API_MODE = originalMode;
    }
  });

  it("returns HTTP 200 in NETBIRD_API_MODE=mock", async () => {
    process.env.NETBIRD_API_MODE = "mock";
    const response = await GET();

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      status: string;
      service: string;
      netbirdApiMode: string;
      timestamp: string;
    };

    expect(body.status).toBe("ok");
    expect(body.service).toBe("mango-companion");
    expect(body.netbirdApiMode).toBe("mock");
    expect(Number.isNaN(Date.parse(body.timestamp))).toBe(false);
  });
});
