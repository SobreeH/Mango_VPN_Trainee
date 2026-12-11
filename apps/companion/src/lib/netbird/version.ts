import type { NetBirdPostureCheck } from "./types";

export const DEFAULT_MIN_WINDOWS_CLIENT_VERSION = "0.35.0";

export type SemverTuple = readonly [number, number, number];

/**
 * Parses a semantic version string (e.g. "0.35.0", "v0.35.2-rc1") into
 * a [major, minor, patch] numeric tuple. Returns null if unparseable.
 */
export function parseSemver(raw: string | null | undefined): SemverTuple | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^v/i, "");
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?(?:[-+].*)?$/.exec(cleaned);
  if (!match) return null;
  const major = Number.parseInt(match[1], 10);
  const minor = Number.parseInt(match[2], 10);
  const patch = match[3] ? Number.parseInt(match[3], 10) : 0;
  if (
    !Number.isFinite(major) ||
    !Number.isFinite(minor) ||
    !Number.isFinite(patch)
  ) {
    return null;
  }
  return [major, minor, patch];
}

/**
 * Compares two semver strings.
 * Returns -1 if a < b, 0 if a === b, 1 if a > b, or null if either is unparseable.
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 | null {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return null;

  for (let i = 0; i < 3; i += 1) {
    if (pa[i] < pb[i]) return -1;
    if (pa[i] > pb[i]) return 1;
  }
  return 0;
}

/**
 * Resolves the active minimum Windows VPN Client version from NetBird
 * GET /api/posture-checks per contracts/netbird-integration.md (Section 4):
 * selects the highest valid `checks.nb_version_check.min_version`, falling
 * back to `envFallback` (MIN_WINDOWS_CLIENT_VERSION) or "0.35.0".
 */
export function resolveMinWindowsClientVersion(
  postureChecks: readonly NetBirdPostureCheck[],
  envFallback: string | undefined = process.env.MIN_WINDOWS_CLIENT_VERSION
): string {
  let highest: string | null = null;

  for (const check of postureChecks) {
    const candidate = check.checks?.nb_version_check?.min_version?.trim();
    if (!candidate || !parseSemver(candidate)) {
      continue;
    }
    if (!highest || compareSemver(candidate, highest) === 1) {
      highest = candidate;
    }
  }

  if (highest) {
    return highest;
  }

  const trimmedFallback = envFallback?.trim();
  if (trimmedFallback && parseSemver(trimmedFallback)) {
    return trimmedFallback;
  }

  return DEFAULT_MIN_WINDOWS_CLIENT_VERSION;
}

/**
 * Returns true iff `peerVersion` is a valid semver strictly below `minVersion`.
 */
export function isDeviceVersionOutdated(
  peerVersion: string | null | undefined,
  minVersion: string
): boolean {
  if (!peerVersion) return false;
  return compareSemver(peerVersion, minVersion) === -1;
}
