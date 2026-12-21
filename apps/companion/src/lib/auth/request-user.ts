import crypto from "node:crypto";
import { createLogger } from "@/lib/logger";
import {
  createNetBirdClient,
  getNetBirdApiMode,
} from "@/lib/netbird/client";
import type { NetBirdClient, NetBirdUser } from "@/lib/netbird/types";

const logger = createLogger("request-user");

export type CompanionRole = "admin" | "user";

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: CompanionRole;
  /** False when OIDC login succeeded but user email is not yet in NetBird GET /api/users */
  provisioned?: boolean;
  /** True when NetBird GET /api/users was unreachable and least-privilege fallback was used */
  degraded?: boolean;
}

export const SESSION_COOKIE_NAME = "mango_session";
export const MOCK_USER_COOKIE_NAME = "mango_mock_user";

const USERS_CACHE_TTL_MS = 30_000;
let cachedUsers: { mode: string; expiresAt: number; users: NetBirdUser[] } | null =
  null;

export function clearUsersCache(): void {
  cachedUsers = null;
}

async function listUsersCached(client: NetBirdClient): Promise<NetBirdUser[]> {
  if (client.mode === "mock") {
    return client.listUsers();
  }
  const now = Date.now();
  if (
    cachedUsers &&
    cachedUsers.mode === client.mode &&
    now < cachedUsers.expiresAt
  ) {
    return cachedUsers.users;
  }
  const users = await client.listUsers();
  cachedUsers = {
    mode: client.mode,
    expiresAt: now + USERS_CACHE_TTL_MS,
    users,
  };
  return users;
}

export function parseCookies(
  cookieHeader: string | null
): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!cookieHeader) {
    return cookies;
  }
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    let val = rawVal;
    try {
      val = decodeURIComponent(rawVal);
    } catch {
      val = rawVal;
    }
    cookies.set(key, val);
  }
  return cookies;
}

function normalizeRole(rawRole: string): CompanionRole {
  const lower = rawRole.toLowerCase();
  return lower === "admin" || lower === "owner" ? "admin" : "user";
}

function toAuthenticatedUser(user: NetBirdUser): AuthenticatedUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: normalizeRole(user.role),
    provisioned: true,
  };
}

function toUnprovisionedUser(email: string): AuthenticatedUser {
  const localPart = email.split("@")[0]?.trim();
  return {
    id: `unprovisioned:${email.toLowerCase()}`,
    email,
    name: localPart || email,
    role: "user",
    provisioned: false,
  };
}

function toDegradedUser(email: string): AuthenticatedUser {
  const localPart = email.split("@")[0]?.trim();
  return {
    id: `degraded:${email.toLowerCase()}`,
    email,
    name: localPart || email,
    role: "user",
    provisioned: true,
    degraded: true,
  };
}

/**
 * Verifies an HMAC-SHA256 signed session cookie payload (`base64url(json).base64url(sig)`).
 */
export function verifySignedSessionCookie(
  rawCookie: string,
  secret: string
): { email: string } | null {
  const parts = rawCookie.split(".");
  if (parts.length !== 2) {
    return null;
  }
  const [payloadB64, signatureB64] = parts;
  if (!payloadB64 || !signatureB64) {
    return null;
  }

  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(payloadB64)
    .digest();

  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(signatureB64, "base64url");
  } catch {
    return null;
  }

  if (
    providedSig.length !== expectedSig.length ||
    !crypto.timingSafeEqual(providedSig, expectedSig)
  ) {
    return null;
  }

  try {
    const decoded = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf8")
    ) as { email?: unknown; exp?: unknown };

    if (typeof decoded.email !== "string" || !decoded.email) {
      return null;
    }
    if (typeof decoded.exp === "number" && Date.now() > decoded.exp) {
      return null;
    }
    return { email: decoded.email };
  } catch {
    return null;
  }
}

export async function resolveUserFromCookieHeader(
  cookieHeader: string | null,
  mockHeader: string | null = null,
  client?: NetBirdClient
): Promise<AuthenticatedUser | null> {
  const mode = getNetBirdApiMode();
  const cookies = parseCookies(cookieHeader);

  // 1. Check signed HTTP-only OIDC session cookie (works in both live and mock modes)
  const rawSession = cookies.get(SESSION_COOKIE_NAME);
  const sessionSecret = process.env.SESSION_SECRET;
  if (rawSession && sessionSecret) {
    const verified = verifySignedSessionCookie(rawSession, sessionSecret);
    if (verified) {
      try {
        const effectiveClient = client ?? createNetBirdClient();
        const users = await listUsersCached(effectiveClient);
        const matched = users.find(
          (u) =>
            !u.is_service_user &&
            u.email.length > 0 &&
            u.email.toLowerCase() === verified.email.toLowerCase()
        );
        if (matched) {
          return matched.is_blocked ? null : toAuthenticatedUser(matched);
        }
        // Valid OIDC session not yet synced/provisioned in NetBird GET /api/users:
        // default safely to least-privilege "user" role with provisioned: false.
        return toUnprovisionedUser(verified.email);
      } catch (error: unknown) {
        logger.warn(
          "Failed to resolve user via NetBird /api/users; falling back to degraded session.",
          { error }
        );
        if (cachedUsers && cachedUsers.mode === (client?.mode ?? mode)) {
          const staleMatched = cachedUsers.users.find(
            (u) =>
              !u.is_service_user &&
              u.email.length > 0 &&
              u.email.toLowerCase() === verified.email.toLowerCase()
          );
          if (staleMatched) {
            return staleMatched.is_blocked
              ? null
              : { ...toAuthenticatedUser(staleMatched), degraded: true };
          }
        }
        return toDegradedUser(verified.email);
      }
    }
  }

  // 2. Local dev mock mode fallback (dev-only user switcher via header or cookie)
  if (mode === "mock") {
    const mockSelector =
      mockHeader ??
      cookies.get(MOCK_USER_COOKIE_NAME) ??
      "alice@company.local";

    if (mockSelector.toLowerCase() === "anonymous") {
      return null;
    }

    try {
      const effectiveClient = client ?? createNetBirdClient();
      const users = await listUsersCached(effectiveClient);
      const matched = users.find(
        (u) =>
          u.email.toLowerCase() === mockSelector.toLowerCase() ||
          u.id === mockSelector ||
          normalizeRole(u.role) === mockSelector.toLowerCase()
      );
      return matched ? toAuthenticatedUser(matched) : null;
    } catch (error: unknown) {
      logger.warn("Failed to resolve mock user from NetBird client.", {
        error,
      });
      return null;
    }
  }

  // 3. In live mode, missing/invalid session cookie is strictly unauthenticated
  return null;
}

export async function resolveRequestUser(
  request: Request,
  client?: NetBirdClient
): Promise<AuthenticatedUser | null> {
  return resolveUserFromCookieHeader(
    request.headers.get("cookie"),
    request.headers.get("x-mango-mock-user"),
    client
  );
}
