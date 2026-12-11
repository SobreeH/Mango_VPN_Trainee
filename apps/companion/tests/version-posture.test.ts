import { describe, expect, it, vi } from "vitest";
import { createNetBirdClient } from "@/lib/netbird/client";
import type { NetBirdPostureCheck } from "@/lib/netbird/types";
import {
  compareSemver,
  DEFAULT_MIN_WINDOWS_CLIENT_VERSION,
  isDeviceVersionOutdated,
  parseSemver,
  resolveMinWindowsClientVersion,
} from "@/lib/netbird/version";

describe("Posture Check version comparison & resolution", () => {
  it("parses and compares semver strings including v-prefixed and prerelease values", () => {
    expect(parseSemver("0.35.0")).toEqual([0, 35, 0]);
    expect(parseSemver("v1.2.3-rc1")).toEqual([1, 2, 3]);
    expect(parseSemver("invalid")).toBeNull();

    expect(compareSemver("0.32.1", "0.35.0")).toBe(-1);
    expect(compareSemver("0.35.0", "0.35.0")).toBe(0);
    expect(compareSemver("0.36.0", "0.35.0")).toBe(1);
    expect(compareSemver("1.0.0", "0.99.9")).toBe(1);
    expect(compareSemver("bad", "0.35.0")).toBeNull();
  });

  it("selects the highest nb_version_check.min_version across multiple posture checks", () => {
    const checks: NetBirdPostureCheck[] = [
      {
        id: "pc-1",
        name: "Geo check only",
        checks: {},
      },
      {
        id: "pc-2",
        name: "Older baseline",
        checks: { nb_version_check: { min_version: "0.34.0" } },
      },
      {
        id: "pc-3",
        name: "Strict Windows baseline",
        checks: { nb_version_check: { min_version: "0.38.2" } },
      },
      {
        id: "pc-4",
        name: "Middle baseline",
        checks: { nb_version_check: { min_version: "0.35.0" } },
      },
    ];

    expect(resolveMinWindowsClientVersion(checks, "0.30.0")).toBe("0.38.2");
  });

  it("falls back to env MIN_WINDOWS_CLIENT_VERSION and then default 0.35.0", () => {
    const noVersionChecks: NetBirdPostureCheck[] = [
      { id: "pc-geo", name: "Geo only", checks: { nb_version_check: null } },
    ];

    expect(resolveMinWindowsClientVersion(noVersionChecks, "0.36.5")).toBe(
      "0.36.5"
    );
    expect(resolveMinWindowsClientVersion([], "")).toBe(
      DEFAULT_MIN_WINDOWS_CLIENT_VERSION
    );
    expect(resolveMinWindowsClientVersion([], "not-a-version")).toBe(
      DEFAULT_MIN_WINDOWS_CLIENT_VERSION
    );
  });

  it("flags devices strictly below minVersion as outdated", () => {
    expect(isDeviceVersionOutdated("0.32.1", "0.35.0")).toBe(true);
    expect(isDeviceVersionOutdated("0.35.0", "0.35.0")).toBe(false);
    expect(isDeviceVersionOutdated("0.36.0", "0.35.0")).toBe(false);
    expect(isDeviceVersionOutdated("", "0.35.0")).toBe(false);
  });

  it("fetches GET /api/posture-checks in live mode and returns mock fixture in mock mode", async () => {
    const mockClient = createNetBirdClient({ mode: "mock" });
    const mockChecks = await mockClient.listPostureChecks();
    expect(mockChecks.length).toBeGreaterThanOrEqual(1);
    expect(resolveMinWindowsClientVersion(mockChecks)).toBe("0.35.0");

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            id: "pc-live-1",
            name: "MANGO Live Min Version",
            description: "Requires 0.40.0",
            checks: {
              nb_version_check: { min_version: "0.40.0" },
              os_version_check: { windows: { min_kernel_version: "10.0" } },
            },
          },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const liveClient = createNetBirdClient({
      mode: "live",
      baseUrl: "http://netbird-server:80/api",
      token: "test-pat",
      fetchImpl: mockFetch,
    });

    const liveChecks = await liveClient.listPostureChecks();
    expect(resolveMinWindowsClientVersion(liveChecks)).toBe("0.40.0");
    expect(mockFetch).toHaveBeenCalledWith(
      "http://netbird-server:80/api/posture-checks",
      expect.objectContaining({
        method: "GET",
      })
    );
  });
});
