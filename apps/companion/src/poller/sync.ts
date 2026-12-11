import type { VpnSessionRepository } from "@/db/sessions-repository";
import { isUserDevicePeer } from "@/lib/netbird/peer-filter";
import type { NetBirdPeer, NetBirdUser } from "@/lib/netbird/types";

export interface ReconcileInput {
  peers: readonly NetBirdPeer[];
  users: readonly NetBirdUser[];
  repository: VpnSessionRepository;
  now?: Date;
  isStartup?: boolean;
}

export interface ReconcileSummary {
  opened: number;
  closed: number;
  expired: number;
  recovered: number;
  unchanged: number;
}

/**
 * Reconciles a NetBird GET /api/peers snapshot against open vpn_sessions rows.
 *
 * Implements all 4 state-transition rules from contracts/netbird-integration.md (Section 5):
 *   1. New active peer (connected: true, login_expired: false, no active row) -> insert 'active'.
 *   2. Still connected (connected: true, login_expired: false, active row exists) -> no-op.
 *   3. Disconnected or expired (connected: false or login_expired: true, active row exists)
 *      -> update disconnected_at = now, status = login_expired ? 'expired' : 'disconnected'.
 *   4. Startup recovery: close stale 'active' rows whose peer is currently disconnected
 *      or no longer present in the peer snapshot.
 */
export async function reconcilePeerSnapshot(
  input: ReconcileInput
): Promise<ReconcileSummary> {
  const now = input.now ?? new Date();
  const isStartup = input.isStartup ?? false;

  const summary: ReconcileSummary = {
    opened: 0,
    closed: 0,
    expired: 0,
    recovered: 0,
    unchanged: 0,
  };

  const userEmailById = new Map<string, string>();
  for (const user of input.users) {
    if (user.email) {
      userEmailById.set(user.id, user.email);
    }
  }

  const peerByDeviceId = new Map<string, NetBirdPeer>();
  for (const peer of input.peers) {
    peerByDeviceId.set(peer.id, peer);
  }

  const activeSessions = await input.repository.findActiveSessions();
  const activeByDeviceId = new Map<string, (typeof activeSessions)[number]>();

  // Step A: Inspect existing 'active' rows for disconnects, expirations, or startup recovery
  for (const session of activeSessions) {
    const peer = peerByDeviceId.get(session.deviceId);

    // Peer disappeared from NetBird, is a non-user Routing Peer, or is disconnected / expired
    if (!peer || !isUserDevicePeer(peer) || !peer.connected || peer.login_expired) {
      const nextStatus =
        peer && isUserDevicePeer(peer) && peer.login_expired === true
          ? "expired"
          : "disconnected";
      await input.repository.closeSession(session.id, now, nextStatus);

      if (isStartup) {
        summary.recovered += 1;
      } else if (nextStatus === "expired") {
        summary.expired += 1;
      } else {
        summary.closed += 1;
      }
      continue;
    }

    // Rule 2: Still connected -> keep active row as-is (no-op)
    activeByDeviceId.set(session.deviceId, session);
    summary.unchanged += 1;
  }

  // Step B: Rule 1 — Open new 'active' rows for newly connected user Device peers
  for (const peer of input.peers) {
    if (!isUserDevicePeer(peer) || !peer.connected || peer.login_expired) {
      continue;
    }
    if (activeByDeviceId.has(peer.id)) {
      continue;
    }

    const userEmail =
      userEmailById.get(peer.user_id) ?? `${peer.user_id}@unknown.local`;

    await input.repository.insertSession({
      userId: peer.user_id,
      userEmail,
      deviceId: peer.id,
      deviceName: peer.name,
      vpnIp: peer.ip,
      connectedAt: now,
      disconnectedAt: null,
      status: "active",
    });
    summary.opened += 1;
  }

  return summary;
}
