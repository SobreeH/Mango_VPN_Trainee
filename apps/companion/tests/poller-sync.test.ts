import { describe, expect, it } from "vitest";
import { InMemoryVpnSessionRepository } from "@/db/sessions-repository";
import type { NetBirdPeer, NetBirdUser } from "@/lib/netbird/types";
import { reconcilePeerSnapshot } from "@/poller/sync";

const USERS: NetBirdUser[] = [
  {
    id: "user-1",
    email: "alice@company.local",
    name: "Alice",
    role: "user",
    status: "active",
    is_blocked: false,
  },
  {
    id: "user-2",
    email: "bob@company.local",
    name: "Bob",
    role: "user",
    status: "active",
    is_blocked: false,
  },
];

function makePeer(overrides: Partial<NetBirdPeer> = {}): NetBirdPeer {
  return {
    id: "peer-1",
    name: "DESKTOP-WIN11-01",
    ip: "100.64.0.12",
    connected: true,
    last_seen: "2026-12-08T09:15:00Z",
    os: "windows 11",
    version: "0.35.0",
    user_id: "user-1",
    login_expired: false,
    groups: [{ id: "grp-1", name: "Engineering" }],
    ...overrides,
  };
}

describe("VPN Session poller state transitions", () => {
  it("Rule 1 & 2: inserts active row on connect and is a no-op while still connected", async () => {
    const repo = new InMemoryVpnSessionRepository();
    const t1 = new Date("2026-12-08T09:00:00Z");
    const t2 = new Date("2026-12-08T09:00:30Z");

    // Rule 1: connected: false -> true (no active row)
    const first = await reconcilePeerSnapshot({
      peers: [makePeer({ connected: true, login_expired: false })],
      users: USERS,
      repository: repo,
      now: t1,
    });

    expect(first).toEqual({
      opened: 1,
      closed: 0,
      expired: 0,
      recovered: 0,
      unchanged: 0,
    });

    const afterFirst = repo.getAll();
    expect(afterFirst).toHaveLength(1);
    expect(afterFirst[0]).toMatchObject({
      userId: "user-1",
      userEmail: "alice@company.local",
      deviceId: "peer-1",
      deviceName: "DESKTOP-WIN11-01",
      vpnIp: "100.64.0.12",
      connectedAt: t1,
      disconnectedAt: null,
      status: "active",
    });

    // Rule 2: still connected -> no-op
    const second = await reconcilePeerSnapshot({
      peers: [makePeer({ connected: true, login_expired: false })],
      users: USERS,
      repository: repo,
      now: t2,
    });

    expect(second).toEqual({
      opened: 0,
      closed: 0,
      expired: 0,
      recovered: 0,
      unchanged: 1,
    });
    expect(repo.getAll()).toHaveLength(1);
  });

  it("Rule 3a: closes active row as disconnected when connected becomes false", async () => {
    const repo = new InMemoryVpnSessionRepository();
    const tConnect = new Date("2026-12-08T09:00:00Z");
    const tDisconnect = new Date("2026-12-08T09:10:00Z");

    await reconcilePeerSnapshot({
      peers: [makePeer({ connected: true, login_expired: false })],
      users: USERS,
      repository: repo,
      now: tConnect,
    });

    const summary = await reconcilePeerSnapshot({
      peers: [makePeer({ connected: false, login_expired: false })],
      users: USERS,
      repository: repo,
      now: tDisconnect,
    });

    expect(summary).toEqual({
      opened: 0,
      closed: 1,
      expired: 0,
      recovered: 0,
      unchanged: 0,
    });

    const rows = repo.getAll();
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("disconnected");
    expect(rows[0].disconnectedAt).toEqual(tDisconnect);
  });

  it("Rule 3b: closes active row as expired when login_expired becomes true", async () => {
    const repo = new InMemoryVpnSessionRepository();
    const tConnect = new Date("2026-12-08T09:00:00Z");
    const tExpire = new Date("2026-12-08T17:00:00Z");

    await reconcilePeerSnapshot({
      peers: [makePeer({ connected: true, login_expired: false })],
      users: USERS,
      repository: repo,
      now: tConnect,
    });

    const summary = await reconcilePeerSnapshot({
      peers: [makePeer({ connected: false, login_expired: true })],
      users: USERS,
      repository: repo,
      now: tExpire,
    });

    expect(summary).toEqual({
      opened: 0,
      closed: 0,
      expired: 1,
      recovered: 0,
      unchanged: 0,
    });

    const rows = repo.getAll();
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("expired");
    expect(rows[0].disconnectedAt).toEqual(tExpire);
  });

  it("Rule 4: startup recovery closes stale active rows for disconnected or missing peers", async () => {
    const tOld = new Date("2026-12-08T07:00:00Z");
    const tStartup = new Date("2026-12-08T09:00:00Z");

    const repo = new InMemoryVpnSessionRepository([
      {
        id: "stale-disconnected",
        userId: "user-1",
        userEmail: "alice@company.local",
        deviceId: "peer-1",
        deviceName: "DESKTOP-WIN11-01",
        vpnIp: "100.64.0.12",
        connectedAt: tOld,
        disconnectedAt: null,
        status: "active",
      },
      {
        id: "stale-removed",
        userId: "user-2",
        userEmail: "bob@company.local",
        deviceId: "peer-removed",
        deviceName: "OLD-LAPTOP",
        vpnIp: "100.64.0.99",
        connectedAt: tOld,
        disconnectedAt: null,
        status: "active",
      },
      {
        id: "still-live",
        userId: "user-2",
        userEmail: "bob@company.local",
        deviceId: "peer-2",
        deviceName: "BOB-WIN11",
        vpnIp: "100.64.0.22",
        connectedAt: tOld,
        disconnectedAt: null,
        status: "active",
      },
    ]);

    const summary = await reconcilePeerSnapshot({
      peers: [
        makePeer({ id: "peer-1", connected: false, login_expired: false }),
        makePeer({
          id: "peer-2",
          user_id: "user-2",
          name: "BOB-WIN11",
          ip: "100.64.0.22",
          connected: true,
          login_expired: false,
        }),
      ],
      users: USERS,
      repository: repo,
      now: tStartup,
      isStartup: true,
    });

    expect(summary).toEqual({
      opened: 0,
      closed: 0,
      expired: 0,
      recovered: 2,
      unchanged: 1,
    });

    const rowsById = new Map(repo.getAll().map((r) => [r.id, r]));
    expect(rowsById.get("stale-disconnected")?.status).toBe("disconnected");
    expect(rowsById.get("stale-disconnected")?.disconnectedAt).toEqual(
      tStartup
    );
    expect(rowsById.get("stale-removed")?.status).toBe("disconnected");
    expect(rowsById.get("stale-removed")?.disconnectedAt).toEqual(tStartup);
    expect(rowsById.get("still-live")?.status).toBe("active");
    expect(rowsById.get("still-live")?.disconnectedAt).toBeNull();
  });

  it("opens a new VPN Session row when a peer reconnects after disconnecting", async () => {
    const repo = new InMemoryVpnSessionRepository();

    await reconcilePeerSnapshot({
      peers: [makePeer({ connected: true })],
      users: USERS,
      repository: repo,
      now: new Date("2026-12-08T09:00:00Z"),
    });
    await reconcilePeerSnapshot({
      peers: [makePeer({ connected: false })],
      users: USERS,
      repository: repo,
      now: new Date("2026-12-08T09:05:00Z"),
    });
    await reconcilePeerSnapshot({
      peers: [makePeer({ connected: true })],
      users: USERS,
      repository: repo,
      now: new Date("2026-12-08T09:10:00Z"),
    });

    const rows = repo.getAll();
    expect(rows).toHaveLength(2);
    expect(rows[0].status).toBe("disconnected");
    expect(rows[1].status).toBe("active");
  });
});
