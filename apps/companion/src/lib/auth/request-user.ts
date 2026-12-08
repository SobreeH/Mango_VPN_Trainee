import crypto from "node:crypto";
import {
  createNetBirdClient,
  getNetBirdApiMode,
} from "@/lib/netbird/client";
import type { NetBirdClient, NetBirdUser } from "@/lib/netbird/types";

export type CompanionRole = "admin" | "user";

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: CompanionRole;
}

export const SESSION_COOKIE_NAME = "mango_session";
export const MOCK_USER_COOKIE_NAME = "mango_mock_user";

function parseCookies(cookieHeader: string | null): Map<string, string> {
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

export async function resolveRequestUser(
  request: Request,
  client: NetBirdClient = createNetBirdClient()
): Promise<AuthenticatedUser | null> {
  const mode = getNetBirdApiMode();
  const cookies = parseCookies(request.headers.get("cookie"));

  // 1. Check signed HTTP-only OIDC session cookie (works in both live and mock modes)
  const rawSession = cookies.get(SESSION_COOKIE_NAME);
  const sessionSecret = process.env.SESSION_SECRET;
  if (rawSession && sessionSecret) {
    const verified = verifySignedSessionCookie(rawSession, sessionSecret);
    if (verified) {
      const users = await client.listUsers();
      const matched = users.find(
        (u) => u.email.toLowerCase() === verified.email.toLowerCase()
      );
      if (matched && !matched.is_blocked) {
        return toAuthenticatedUser(matched);
      }
    }
  }

  // 2. Local dev mock mode fallback (dev-only user switcher via header or cookie)
  if (mode === "mock") {
    const mockSelector =
      request.headers.get("x-mango-mock-user") ??
      cookies.get(MOCK_USER_COOKIE_NAME) ??
      "alice@company.local";

    if (mockSelector.toLowerCase() === "anonymous") {
      return null;
    }

    const users = await client.listUsers();
    const matched = users.find(
      (u) =>
        u.email.toLowerCase() === mockSelector.toLowerCase() ||
        u.id === mockSelector ||
        normalizeRole(u.role) === mockSelector.toLowerCase()
    );
    return matched ? toAuthenticatedUser(matched) : null;
  }

  // 3. In live mode, missing/invalid session cookie is strictly unauthenticated
  return null;
}
