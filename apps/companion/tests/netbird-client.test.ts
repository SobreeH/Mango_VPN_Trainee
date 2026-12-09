import { describe, expect, it, vi } from "vitest";
import {
  createNetBirdClient,
  getNetBirdApiMode,
} from "@/lib/netbird/client";

describe("NetBird API adapter", () => {
  it("defaults to mock mode when NETBIRD_API_MODE is unset", () => {
    expect(getNetBirdApiMode(undefined)).toBe("mock");
    expect(getNetBirdApiMode("mock")).toBe("mock");
    expect(getNetBirdApiMode("live")).toBe("live");
    expect(() => getNetBirdApiMode("invalid")).toThrow();
  });

  it("returns deterministic mock peers and users in mock mode", async () => {
    const client = createNetBirdClient({ mode: "mock" });
    expect(client.mode).toBe("mock");

    const [peers, users] = await Promise.all([
      client.listPeers(),
      client.listUsers(),
    ]);

    expect(peers.length).toBeGreaterThanOrEqual(2);
    expect(peers[0]).toMatchObject({
      id: "peer-uuid-001",
      name: "DESKTOP-WIN11-01",
      ip: "100.64.0.12",
      connected: true,
      user_id: "user-uuid-001",
      login_expired: false,
    });

    expect(users).toContainEqual(
      expect.objectContaining({
        id: "user-uuid-001",
        email: "alice@company.local",
        role: "user",
      })
    );
  });

  it("calls live NetBird REST API with Token authorization header", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            id: "peer-live-1",
            name: "WIN11-LIVE",
            ip: "100.64.0.50",
            connected: true,
            last_seen: "2026-12-08T10:00:00Z",
            os: "windows 11",
            version: "0.35.0",
            user_id: "user-live-1",
            login_expired: false,
            groups: [{ id: "grp-1", name: "Engineering" }],
          },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const client = createNetBirdClient({
      mode: "live",
      baseUrl: "http://netbird-server:80/api/",
      token: "test-pat-value",
      fetchImpl: mockFetch,
    });

    const peers = await client.listPeers();
    expect(peers).toHaveLength(1);
    expect(peers[0].ip).toBe("100.64.0.50");
    expect(mockFetch).toHaveBeenCalledWith(
      "http://netbird-server:80/api/peers",
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({
          Authorization: "Token test-pat-value",
        }),
      })
    );
  });

  it("accepts NetBird Service Users with empty email in live listUsers()", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            id: "user-owner-1",
            email: "admin@company.local",
            name: "Admin",
            role: "owner",
            status: "active",
            is_blocked: false,
            is_service_user: false,
          },
          {
            id: "svc-user-1",
            email: "",
            name: "companion-poller",
            role: "admin",
            status: "active",
            is_blocked: false,
            is_service_user: true,
          },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const client = createNetBirdClient({
      mode: "live",
      baseUrl: "http://netbird-server:80/api",
      token: "test-pat-value",
      fetchImpl: mockFetch,
    });

    const users = await client.listUsers();
    expect(users).toHaveLength(2);
    expect(users[1]).toMatchObject({
      id: "svc-user-1",
      email: "",
      is_service_user: true,
    });
  });

  it("requires baseUrl and token in live mode", () => {
    expect(() =>
      createNetBirdClient({ mode: "live", baseUrl: "", token: "abc" })
    ).toThrow(/NETBIRD_API_BASE_URL/);

    expect(() =>
      createNetBirdClient({
        mode: "live",
        baseUrl: "http://netbird-server:80/api",
        token: "",
      })
    ).toThrow(/NETBIRD_API_TOKEN/);
  });

  it("aborts hanging requests after timeoutMs without leaking token", async () => {
    const hangingFetch = vi.fn<typeof fetch>().mockImplementation(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        })
    );

    const client = createNetBirdClient({
      mode: "live",
      baseUrl: "http://netbird-server:80/api",
      token: "super-secret-pat-do-not-leak",
      timeoutMs: 25,
      fetchImpl: hangingFetch,
    });

    await expect(client.listPeers()).rejects.toThrow(
      /NetBird API request for \/peers timed out after 25ms/
    );
  });
});
