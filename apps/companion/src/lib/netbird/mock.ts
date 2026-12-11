import type {
  NetBirdPeer,
  NetBirdPostureCheck,
  NetBirdUser,
} from "./types";

/**
 * Deterministic NetBird API fixtures for NETBIRD_API_MODE=mock.
 * Shapes strictly follow Section 4 of contracts/netbird-integration.md.
 */
export const MOCK_NETBIRD_USERS: readonly NetBirdUser[] = [
  {
    id: "user-uuid-001",
    email: "alice@company.local",
    name: "Alice",
    role: "user",
    status: "active",
    is_blocked: false,
  },
  {
    id: "user-uuid-002",
    email: "admin@company.local",
    name: "MANGO Admin",
    role: "admin",
    status: "active",
    is_blocked: false,
  },
];

export const MOCK_NETBIRD_PEERS: readonly NetBirdPeer[] = [
  {
    id: "peer-uuid-001",
    name: "DESKTOP-WIN11-01",
    ip: "100.64.0.12",
    connected: true,
    last_seen: "2026-12-08T09:15:00Z",
    os: "windows 11",
    version: "0.35.0",
    user_id: "user-uuid-001",
    login_expired: false,
    groups: [{ id: "grp-1", name: "Engineering" }],
  },
  {
    id: "peer-uuid-002",
    name: "LAPTOP-WIN11-02",
    ip: "100.64.0.15",
    connected: false,
    last_seen: "2026-12-08T08:40:00Z",
    os: "windows 11",
    version: "0.32.1",
    user_id: "user-uuid-001",
    login_expired: true,
    groups: [{ id: "grp-1", name: "Engineering" }],
  },
  {
    id: "peer-uuid-003",
    name: "ADMIN-WIN11-01",
    ip: "100.64.0.2",
    connected: true,
    last_seen: "2026-12-08T09:14:30Z",
    os: "windows 11",
    version: "0.35.0",
    user_id: "user-uuid-002",
    login_expired: false,
    groups: [{ id: "grp-admin", name: "Admin" }],
  },
  {
    id: "peer-router-001",
    name: "mango-routing-peer-01",
    ip: "100.64.0.1",
    connected: true,
    last_seen: "2026-12-08T09:15:00Z",
    os: "linux",
    version: "0.35.0",
    user_id: "",
    login_expired: false,
    groups: [{ id: "grp-routers", name: "MANGO-Routers" }],
  },
];

export const MOCK_NETBIRD_POSTURE_CHECKS: readonly NetBirdPostureCheck[] = [
  {
    id: "pc-uuid-001",
    name: "MANGO Minimum Windows Client Version",
    description:
      "Enforces minimum NetBird Windows VPN Client version (0.35.0)",
    checks: {
      nb_version_check: {
        min_version: "0.35.0",
      },
    },
  },
];
