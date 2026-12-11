import { describe, expect, it, vi } from "vitest";
import { createNetBirdClient } from "@/lib/netbird/client";
import type { NetBirdPostureCheck } from "@/lib/netbird/types";
import {
  compareSemver,
  DEFAULT_MIN_WINDOWS_CLIENT_VERSION,
  formatVersionLabel,
  getDeviceVersionStatus,
  isDeviceVersionOutdated,
  isWindowsDevice,
  parseSemver,
  resolveMinWindowsClientVersion,
} from "@/lib/netbird/version";

describe("Posture Check version comparison & resolution", () => {
  it("parses and compares semver strings including prerelease precedence", () => {
    expect(parseSemver("0.35.0")).toEqual({
      major: 0,
      minor: 35,
      patch: 0,
      prerelease: null,
    });
    expect(parseSemver("v1.2.3-rc.1")).toEqual({
      major: 1,
      minor: 2,
      patch: 3,
      prerelease: ["rc", 1],
    });
    expect(parseSemver("invalid")).toBeNull();

    expect(compareSemver("0.32.1", "0.35.0")).toBe(-1);
    expect(compareSemver("0.35.0", "0.35.0")).toBe(0);
    expect(compareSemver("0.36.0", "0.35.0")).toBe(1);
    expect(compareSemver("1.0.0", "0.99.9")).toBe(1);
    expect(compareSemver("bad", "0.35.0")).toBeNull();

    // SemVer 2.0.0 prerelease precedence: 0.35.0-rc1 < 0.35.0
    expect(compareSemver("0.35.0-rc1", "0.35.0")).toBe(-1);
    expect(compareSemver("0.35.0", "0.35.0-rc1")).toBe(1);
    expect(compareSemver("0.35.0-alpha.1", "0.35.0-beta.1")).toBe(-1);
    expect(compareSemver("0.35.0-rc.1", "0.35.0-rc.2")).toBe(-1);
    expect(isDeviceVersionOutdated("0.35.0-rc1", "0.35.0")).toBe(true);
  });

  it("identifies Windows devices and avoids false positives on Linux/macOS", () => {
    expect(isWindowsDevice("windows 11")).toBe(true);
    expect(isWindowsDevice("Windows 10 Pro")).toBe(true);
    expect(isWindowsDevice("windows")).toBe(true);
    expect(isWindowsDevice("linux")).toBe(false);
    expect(isWindowsDevice("Ubuntu 24.04")).toBe(false);
    expect(isWindowsDevice("darwin 14.5")).toBe(false);
    expect(isWindowsDevice("")).toBe(false);
    expect(formatVersionLabel("v0.35.0")).toBe("0.35.0");
  });

  it("selects the highest nb_version_check.min_version across multiple posture checks", () => {
    const checks: NetBirdPostureCheck[] = [
      {
        id: "pc-1",
        name: "Geo check only",
        description: null,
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
        name: "Null min_version",
        checks: { nb_version_check: { min_version: null } },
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

  it("returns tri-state device version status without failing open on empty/invalid versions", () => {
    expect(getDeviceVersionStatus("0.32.1", "0.35.0")).toBe("outdated");
    expect(getDeviceVersionStatus("0.35.0-rc1", "0.35.0")).toBe("outdated");
    expect(getDeviceVersionStatus("0.35.0", "0.35.0")).toBe("compliant");
    expect(getDeviceVersionStatus("0.36.0", "0.35.0")).toBe("compliant");
    expect(getDeviceVersionStatus("", "0.35.0")).toBe("unknown");
    expect(getDeviceVersionStatus("unknown-dev", "0.35.0")).toBe("unknown");
  });

  it("handles nullable fields and skips malformed posture-check entries in live mode", async () => {
    const mockClient = createNetBirdClient({ mode: "mock" });
    const mockChecks = await mockClient.listPostureChecks();
    expect(mockChecks.length).toBeGreaterThanOrEqual(1);
    expect(resolveMinWindowsClientVersion(mockChecks)).toBe("0.35.0");

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            id: "pc-null-fields",
            name: "Null description & null min_version",
            description: null,
            checks: {
              nb_version_check: { min_version: null },
            },
          },
          {
            // Malformed entry missing required id/name
            bad: true,
          },
          {
            id: "pc-live-1",
            name: "MANGO Live Min Version",
            description: null,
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
    expect(liveChecks).toHaveLength(2);
    expect(resolveMinWindowsClientVersion(liveChecks)).toBe("0.40.0");
    expect(warnSpy).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });
});
