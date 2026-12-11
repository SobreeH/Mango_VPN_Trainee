import type { NetBirdPeer } from "./types";

export const ROUTING_PEER_GROUP_NAME = "MANGO-Routers";

/**
 * Returns true iff the peer is a real end-user Device per
 * contracts/netbird-integration.md (Section 5):
 *   - non-empty user_id (excludes headless Setup-Key Routing Peers)
 *   - not a member of group "MANGO-Routers"
 */
export function isUserDevicePeer(peer: NetBirdPeer): boolean {
  if (peer.user_id.trim().length === 0) {
    return false;
  }
  return !peer.groups.some((group) => group.name === ROUTING_PEER_GROUP_NAME);
}

export function filterUserDevicePeers(
  peers: readonly NetBirdPeer[]
): NetBirdPeer[] {
  return peers.filter(isUserDevicePeer);
}
