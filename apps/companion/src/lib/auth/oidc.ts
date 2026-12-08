import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getNetBirdApiMode } from "@/lib/netbird/client";
import {
  MOCK_USER_COOKIE_NAME,
  parseCookies,
  SESSION_COOKIE_NAME,
} from "./request-user";

export const OIDC_TX_COOKIE_NAME = "mango_oidc_tx";
const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours (aligned with NetBird peer TTL)
const OIDC_TX_TTL_MS = 10 * 60 * 1000; // 10 minutes

export interface OidcMetadata {
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint?: string;
}

export interface PkcePair {
  codeVerifier: string;
  codeChallenge: string;
  state: string;
}

export interface OidcHandlerDeps {
  fetchImpl?: typeof fetch;
}

export function generatePkcePair(): PkcePair {
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto
    .createHash("sha256")
    .update(codeVerifier)
    .digest("base64url");
  const state = crypto.randomBytes(24).toString("base64url");
  return { codeVerifier, codeChallenge, state };
}

function signPayload(payload: object, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url"
  );
  const sig = crypto
    .createHmac("sha256", secret)
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

function verifyPayload<T>(raw: string, secret: string): T | null {
  const parts = raw.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const expected = crypto
    .createHmac("sha256", secret)
    .update(payloadB64)
    .digest();
  let provided: Buffer;
  try {
    provided = Buffer.from(sigB64, "base64url");
  } catch {
    return null;
  }
  if (
    provided.length !== expected.length ||
    !crypto.timingSafeEqual(provided, expected)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf8")
    ) as T & { exp?: unknown };
    if (typeof parsed.exp === "number" && Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function signSessionCookie(
  email: string,
  secret: string,
  ttlMs: number = SESSION_TTL_MS
): string {
  return signPayload({ email, exp: Date.now() + ttlMs }, secret);
}

function getAppPublicUrl(): string {
  return (
    process.env.APP_PUBLIC_URL?.replace(/\/+$/, "") ||
    "http://portal.mango.localhost:8080"
  );
}

function getSessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (secret && secret.length >= 16) {
    return secret;
  }
  if (getNetBirdApiMode() === "mock") {
    return "local-dev-mock-session-secret-32b";
  }
  throw new Error(
    "SESSION_SECRET (min 16 chars) is required for OIDC session signing."
  );
}

export async function discoverOidcMetadata(
  issuerUrl: string,
  fetchImpl: typeof fetch = fetch
): Promise<OidcMetadata> {
  const base = issuerUrl.replace(/\/+$/, "");
  const response = await fetchImpl(`${base}/.well-known/openid-configuration`, {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(
      `OIDC discovery failed with HTTP ${response.status}.`
    );
  }
  const data = (await response.json()) as Partial<OidcMetadata>;
  if (!data.authorization_endpoint || !data.token_endpoint) {
    throw new Error("OIDC discovery document missing required endpoints.");
  }
  return {
    authorization_endpoint: data.authorization_endpoint,
    token_endpoint: data.token_endpoint,
    userinfo_endpoint: data.userinfo_endpoint,
  };
}

export function extractEmailFromIdToken(
  idToken: string,
  expected: { issuerUrl: string; clientId: string; nowSeconds?: number }
): string | null {
  const parts = idToken.split(".");
  if (parts.length < 2 || !parts[1]) return null;
  try {
    const payload = JSON.parse(
      Buffer.from(parts[1], "base64url").toString("utf8")
    ) as {
      email?: unknown;
      iss?: unknown;
      aud?: unknown;
      exp?: unknown;
    };

    if (typeof payload.email !== "string" || !payload.email) {
      return null;
    }

    const expectedIss = expected.issuerUrl.replace(/\/+$/, "");
    const actualIss =
      typeof payload.iss === "string" ? payload.iss.replace(/\/+$/, "") : "";
    if (!actualIss || actualIss !== expectedIss) {
      return null;
    }

    const audMatches =
      typeof payload.aud === "string"
        ? payload.aud === expected.clientId
        : Array.isArray(payload.aud) &&
          payload.aud.includes(expected.clientId);
    if (!audMatches) {
      return null;
    }

    const nowSec = expected.nowSeconds ?? Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== "number" || payload.exp <= nowSec) {
      return null;
    }

    return payload.email;
  } catch {
    return null;
  }
}

export async function handleOidcLogin(
  deps: OidcHandlerDeps = {}
): Promise<NextResponse> {
  const issuerUrl = process.env.OIDC_ISSUER_URL;
  const clientId = process.env.OIDC_CLIENT_ID || "mango-companion";
  const publicUrl = getAppPublicUrl();

  if (getNetBirdApiMode() === "mock") {
    const res = NextResponse.redirect(`${publicUrl}/`);
    res.cookies.set(MOCK_USER_COOKIE_NAME, "alice@company.local", {
      httpOnly: false,
      sameSite: "lax",
      path: "/",
    });
    return res;
  }

  if (!issuerUrl) {
    return NextResponse.json(
      { error: "OIDC_ISSUER_URL is not configured." },
      { status: 500 }
    );
  }

  let secret: string;
  try {
    secret = getSessionSecret();
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 500 });
  }

  let metadata: OidcMetadata;
  try {
    metadata = await discoverOidcMetadata(issuerUrl, deps.fetchImpl);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json(
      { error: `OIDC discovery unavailable: ${message}` },
      { status: 502 }
    );
  }

  const { codeVerifier, codeChallenge, state } = generatePkcePair();

  const authUrl = new URL(metadata.authorization_endpoint);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", `${publicUrl}/api/auth/callback`);
  authUrl.searchParams.set("scope", "openid profile email");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");

  const txToken = signPayload(
    { state, codeVerifier, exp: Date.now() + OIDC_TX_TTL_MS },
    secret
  );

  const response = NextResponse.redirect(authUrl.toString());
  response.cookies.set(OIDC_TX_COOKIE_NAME, txToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: publicUrl.startsWith("https://"),
    path: "/",
    maxAge: Math.floor(OIDC_TX_TTL_MS / 1000),
  });
  return response;
}

export async function handleOidcCallback(
  request: Request,
  deps: OidcHandlerDeps = {}
): Promise<NextResponse> {
  const issuerUrl = process.env.OIDC_ISSUER_URL;
  const clientId = process.env.OIDC_CLIENT_ID || "mango-companion";
  const clientSecret = process.env.OIDC_CLIENT_SECRET || "";
  const publicUrl = getAppPublicUrl();

  if (!issuerUrl) {
    return NextResponse.json(
      { error: "OIDC_ISSUER_URL is not configured." },
      { status: 500 }
    );
  }

  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const oidcError = url.searchParams.get("error");

  if (oidcError) {
    return NextResponse.json(
      { error: `OIDC provider returned error: ${oidcError}` },
      { status: 400 }
    );
  }

  if (!code || !state) {
    return NextResponse.json(
      { error: "Missing OIDC code or state parameter." },
      { status: 400 }
    );
  }

  let secret: string;
  try {
    secret = getSessionSecret();
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 500 });
  }

  const cookies = parseCookies(request.headers.get("cookie"));
  const rawTx = cookies.get(OIDC_TX_COOKIE_NAME);
  if (!rawTx) {
    return NextResponse.json(
      { error: "Missing OIDC transaction cookie." },
      { status: 400 }
    );
  }

  const tx = verifyPayload<{ state: string; codeVerifier: string }>(
    rawTx,
    secret
  );
  if (!tx || tx.state !== state) {
    return NextResponse.json(
      { error: "Invalid or expired OIDC state." },
      { status: 400 }
    );
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  let metadata: OidcMetadata;
  try {
    metadata = await discoverOidcMetadata(issuerUrl, fetchImpl);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json(
      { error: `OIDC discovery unavailable: ${message}` },
      { status: 502 }
    );
  }

  const form = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: `${publicUrl}/api/auth/callback`,
    client_id: clientId,
    code_verifier: tx.codeVerifier,
  });
  if (clientSecret) {
    form.set("client_secret", clientSecret);
  }

  let tokenRes: Response;
  try {
    tokenRes = await fetchImpl(metadata.token_endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: form.toString(),
      cache: "no-store",
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json(
      { error: `OIDC token endpoint unreachable: ${message}` },
      { status: 502 }
    );
  }

  if (!tokenRes.ok) {
    return NextResponse.json(
      { error: `OIDC token exchange failed with HTTP ${tokenRes.status}.` },
      { status: 502 }
    );
  }

  const tokenJson = (await tokenRes.json()) as {
    access_token?: string;
    id_token?: string;
  };

  let email: string | null = null;
  if (metadata.userinfo_endpoint && tokenJson.access_token) {
    const uiRes = await fetchImpl(metadata.userinfo_endpoint, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${tokenJson.access_token}`,
        Accept: "application/json",
      },
      cache: "no-store",
    });
    if (uiRes.ok) {
      const uiJson = (await uiRes.json()) as { email?: unknown };
      if (typeof uiJson.email === "string" && uiJson.email) {
        email = uiJson.email;
      }
    }
  }

  if (!email && tokenJson.id_token) {
    email = extractEmailFromIdToken(tokenJson.id_token, {
      issuerUrl,
      clientId,
    });
  }

  if (!email) {
    return NextResponse.json(
      { error: "Unable to resolve authenticated user email from OIDC." },
      { status: 502 }
    );
  }

  const sessionToken = signSessionCookie(email, secret);
  const response = NextResponse.redirect(`${publicUrl}/`);
  response.cookies.set(SESSION_COOKIE_NAME, sessionToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: publicUrl.startsWith("https://"),
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
  response.cookies.set(OIDC_TX_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return response;
}

export function handleLogout(): NextResponse {
  const publicUrl = getAppPublicUrl();
  const response = NextResponse.redirect(`${publicUrl}/`);
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  if (getNetBirdApiMode() === "mock") {
    response.cookies.set(MOCK_USER_COOKIE_NAME, "anonymous", {
      httpOnly: false,
      sameSite: "lax",
      path: "/",
    });
  }
  return response;
}

export async function handleMockSwitch(
  request: Request
): Promise<NextResponse> {
  if (getNetBirdApiMode() !== "mock") {
    return NextResponse.json(
      { error: "Mock user switching is disabled when NETBIRD_API_MODE=live." },
      { status: 403 }
    );
  }

  let user = "alice@company.local";
  try {
    const body = (await request.json()) as { user?: unknown };
    if (typeof body.user === "string" && body.user.trim()) {
      user = body.user.trim();
    }
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON payload." },
      { status: 400 }
    );
  }

  const response = NextResponse.json({ ok: true, user }, { status: 200 });
  response.cookies.set(MOCK_USER_COOKIE_NAME, user, {
    httpOnly: false,
    sameSite: "lax",
    path: "/",
  });
  return response;
}
