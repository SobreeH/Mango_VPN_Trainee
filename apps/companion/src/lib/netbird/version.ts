import type { NetBirdPostureCheck } from "./types";

export const DEFAULT_MIN_WINDOWS_CLIENT_VERSION = "0.35.0";

export interface ParsedSemver {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: readonly (number | string)[] | null;
}

export type DeviceVersionStatus = "outdated" | "compliant" | "unknown";

/**
 * Returns true iff the peer OS string identifies a Windows Device
 * (e.g. "windows 11", "Windows 10", "windows").
 */
export function isWindowsDevice(os: string | null | undefined): boolean {
  if (!os) return false;
  return /^windows\b/i.test(os.trim());
}

/**
 * Normalizes a version string for display by stripping any leading "v"/"V"
 * prefix so templates rendering `v{label}` never produce `vv0.35.0`.
 */
export function formatVersionLabel(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw.trim().replace(/^v+/i, "");
}

/**
 * Parses a SemVer 2.0.0 string (e.g. "0.35.0", "v0.35.0-rc.1+build.4")
 * preserving prerelease identifiers while ignoring build metadata (+...).
 * Returns null if unparseable.
 */
export function parseSemver(
  raw: string | null | undefined
): ParsedSemver | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^v/i, "");
  const match =
    /^(\d+)\.(\d+)(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
      cleaned
    );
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

  let prerelease: (number | string)[] | null = null;
  if (match[4]) {
    const parts = match[4].split(".");
    if (parts.some((p) => p.length === 0)) {
      return null;
    }
    prerelease = parts.map((part) =>
      /^\d+$/.test(part) ? Number.parseInt(part, 10) : part
    );
  }

  return { major, minor, patch, prerelease };
}

function comparePrerelease(
  a: readonly (number | string)[] | null,
  b: readonly (number | string)[] | null
): -1 | 0 | 1 {
  if (!a && !b) return 0;
  // Per SemVer 2.0.0: a prerelease version has lower precedence than a normal release
  if (a && !b) return -1;
  if (!a && b) return 1;

  const left = a!;
  const right = b!;
  const len = Math.min(left.length, right.length);
  for (let i = 0; i < len; i += 1) {
    const l = left[i];
    const r = right[i];
    if (l === r) continue;
    const lNum = typeof l === "number";
    const rNum = typeof r === "number";
    if (lNum && rNum) {
      return l < r ? -1 : 1;
    }
    // Numeric identifiers always have lower precedence than non-numeric identifiers
    if (lNum && !rNum) return -1;
    if (!lNum && rNum) return 1;
    return String(l) < String(r) ? -1 : 1;
  }
  if (left.length === right.length) return 0;
  return left.length < right.length ? -1 : 1;
}

/**
 * Compares two SemVer strings including prerelease precedence
 * (e.g. "0.35.0-rc1" < "0.35.0").
 * Returns -1 if a < b, 0 if a === b, 1 if a > b, or null if either is unparseable.
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 | null {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return null;

  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;

  return comparePrerelease(pa.prerelease, pb.prerelease);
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
 * Evaluates a Device's client version against minVersion without failing open
 * on empty or unparseable version strings.
 */
export function getDeviceVersionStatus(
  peerVersion: string | null | undefined,
  minVersion: string
): DeviceVersionStatus {
  if (!peerVersion) return "unknown";
  const cmp = compareSemver(peerVersion, minVersion);
  if (cmp === null) return "unknown";
  return cmp === -1 ? "outdated" : "compliant";
}

/**
 * Returns true iff `peerVersion` is a valid semver strictly below `minVersion`.
 */
export function isDeviceVersionOutdated(
  peerVersion: string | null | undefined,
  minVersion: string
): boolean {
  return getDeviceVersionStatus(peerVersion, minVersion) === "outdated";
}
