import { describe, expect, it } from "vitest";
import { MOCK_NETBIRD_PEERS } from "@/lib/netbird/mock";
import {
  filterUserDevicePeers,
  isUserDevicePeer,
  ROUTING_PEER_GROUP_NAME,
} from "@/lib/netbird/peer-filter";
import type { NetBirdPeer } from "@/lib/netbird/types";

function makePeer(overrides: Partial<NetBirdPeer> = {}): NetBirdPeer {
  return {
    id: "peer-win-1",
    name: "DESKTOP-WIN11-01",
    ip: "100.64.0.12",
    connected: true,
    last_seen: "2026-12-10T09:00:00Z",
    os: "windows 11",
    version: "0.35.0",
    user_id: "user-uuid-001",
    login_expired: false,
    groups: [{ id: "grp-eng", name: "Engineering" }],
    ...overrides,
  };
}

describe("User Device vs Routing Peer filtering", () => {
  it("accepts normal end-user Windows Devices", () => {
    expect(isUserDevicePeer(makePeer())).toBe(true);
  });

  it("excludes Setup-Key peers with empty or whitespace-only user_id", () => {
    expect(
      isUserDevicePeer(
        makePeer({
          id: "peer-setup-1",
          name: "linux-gw-01",
          os: "linux",
          user_id: "",
          groups: [{ id: "grp-infra", name: "Infra" }],
        })
      )
    ).toBe(false);

    expect(isUserDevicePeer(makePeer({ user_id: "   " }))).toBe(false);
  });

  it("excludes peers in group MANGO-Routers even if user_id is non-empty", () => {
    expect(
      isUserDevicePeer(
        makePeer({
          id: "peer-router-with-user",
          name: "mango-routing-peer-02",
          os: "linux",
          user_id: "user-uuid-002",
          groups: [
            { id: "grp-admin", name: "Admin" },
            { id: "grp-routers", name: ROUTING_PEER_GROUP_NAME },
          ],
        })
      )
    ).toBe(false);
  });

  it("filters out the mock Routing Peer fixture while retaining user Devices", () => {
    const filtered = filterUserDevicePeers(MOCK_NETBIRD_PEERS);

    expect(
      MOCK_NETBIRD_PEERS.some((p) =>
        p.groups.some((g) => g.name === ROUTING_PEER_GROUP_NAME)
      )
    ).toBe(true);
    expect(filtered.every((p) => p.user_id.trim().length > 0)).toBe(true);
    expect(
      filtered.some((p) =>
        p.groups.some((g) => g.name === ROUTING_PEER_GROUP_NAME)
      )
    ).toBe(false);
    expect(filtered.map((p) => p.id)).toEqual([
      "peer-uuid-001",
      "peer-uuid-002",
      "peer-uuid-003",
    ]);
  });
});
