import {
  index,
  inet,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export const VPN_SESSION_STATUSES = [
  "active",
  "disconnected",
  "expired",
] as const;

export type VpnSessionStatus = (typeof VPN_SESSION_STATUSES)[number];

/**
 * MANGO VPN — VPN Session lifecycle table.
 * Contract: contracts/netbird-integration.md (Section 5)
 */
export const vpnSessions = pgTable(
  "vpn_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id").notNull(),
    userEmail: text("user_email").notNull(),
    deviceId: text("device_id").notNull(),
    deviceName: text("device_name").notNull(),
    vpnIp: inet("vpn_ip").notNull(),
    connectedAt: timestamp("connected_at", { withTimezone: true }).notNull(),
    disconnectedAt: timestamp("disconnected_at", { withTimezone: true }),
    status: text("status").$type<VpnSessionStatus>().notNull(),
  },
  (table) => [
    index("vpn_sessions_device_status_idx").on(table.deviceId, table.status),
    index("vpn_sessions_user_connected_idx").on(
      table.userId,
      table.connectedAt
    ),
  ]
);

export type VpnSessionRow = typeof vpnSessions.$inferSelect;
export type NewVpnSessionRow = typeof vpnSessions.$inferInsert;
