import { getTableColumns, getTableName } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { VPN_SESSION_STATUSES, vpnSessions } from "@/db/schema";

describe("vpn_sessions Drizzle schema", () => {
  it("matches Section 5 of contracts/netbird-integration.md", () => {
    expect(getTableName(vpnSessions)).toBe("vpn_sessions");

    const columns = getTableColumns(vpnSessions);
    const dbColumnNames = Object.values(columns).map((col) => col.name);

    expect(dbColumnNames).toEqual([
      "id",
      "user_id",
      "user_email",
      "device_id",
      "device_name",
      "vpn_ip",
      "connected_at",
      "disconnected_at",
      "status",
    ]);

    expect(columns.id.primary).toBe(true);
    expect(columns.disconnectedAt.notNull).toBe(false);
    expect(columns.connectedAt.notNull).toBe(true);
    expect(VPN_SESSION_STATUSES).toEqual([
      "active",
      "disconnected",
      "expired",
    ]);
  });
});
