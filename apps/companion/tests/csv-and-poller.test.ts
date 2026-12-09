import { describe, expect, it } from "vitest";
import { buildSessionsCsv } from "@/lib/sessions/csv";
import {
  awaitWithDeadline,
  isDirectEntrypoint,
  parsePollIntervalSeconds,
} from "@/poller/index";

describe("VPN Session CSV export", () => {
  it("formats RFC 4180 CSV with and without user_email and neutralizes formula injection", () => {
    const csv = buildSessionsCsv(
      [
        {
          userEmail: "alice@company.local",
          deviceName: '=CMD("calc")',
          vpnIp: "100.64.0.12",
          connectedAt: "2026-12-08T08:00:00.000Z",
          disconnectedAt: null,
          status: "active",
        },
      ],
      true
    );

    const lines = csv.split("\r\n");
    expect(lines[0]).toBe(
      "user_email,device_name,vpn_ip,connected_at,disconnected_at,status"
    );
    expect(lines[1]).toContain(`"'=CMD(""calc"")"`);
    expect(lines[1]).toContain("alice@company.local");

    const userCsv = buildSessionsCsv(
      [
        {
          userEmail: "alice@company.local",
          deviceName: "DESKTOP-WIN11-01",
          vpnIp: "100.64.0.12",
          connectedAt: "2026-12-08T08:00:00.000Z",
          disconnectedAt: null,
          status: "active",
        },
      ],
      false
    );
    expect(userCsv.split("\r\n")[0]).toBe(
      "device_name,vpn_ip,connected_at,disconnected_at,status"
    );
    expect(userCsv).not.toContain("alice@company.local");
  });

  it("neutralizes formula injection even with leading spaces, tabs, or newlines", () => {
    const csv = buildSessionsCsv(
      [
        {
          userEmail: "alice@company.local",
          deviceName: '  =CMD("calc")',
          vpnIp: "\n+1+1",
          connectedAt: "\t@SUM(A1:A2)",
          disconnectedAt: null,
          status: "active",
        },
      ],
      false
    );

    expect(csv).toContain(`"'  =CMD(""calc"")"`);
    expect(csv).toContain(`"'\n+1+1"`);
    expect(csv).toContain(`'\t@SUM(A1:A2)`);
  });
});

describe("Poller interval parser (import-safe)", () => {
  it("defaults to 30 seconds and validates positive integers", () => {
    expect(parsePollIntervalSeconds(undefined)).toBe(30);
    expect(parsePollIntervalSeconds("15")).toBe(15);
    expect(() => parsePollIntervalSeconds("0")).toThrow();
    expect(() => parsePollIntervalSeconds("-5")).toThrow();
    expect(() => parsePollIntervalSeconds("abc")).toThrow();
  });

  it("enforces shutdown deadline in awaitWithDeadline", async () => {
    const fast = await awaitWithDeadline(Promise.resolve("ok"), 100);
    expect(fast).toBe(true);

    const slow = await awaitWithDeadline(
      new Promise((resolve) => setTimeout(resolve, 200)),
      20
    );
    expect(slow).toBe(false);
  });

  it("safely evaluates isDirectEntrypoint for missing or non-matching paths", () => {
    expect(isDirectEntrypoint(undefined, import.meta.url)).toBe(false);
    expect(isDirectEntrypoint("/nonexistent/path.ts", import.meta.url)).toBe(
      false
    );
  });
});
