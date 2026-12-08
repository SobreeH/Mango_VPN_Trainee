import { afterEach, describe, expect, it, vi } from "vitest";
import {
  extractEmailFromIdToken,
  generatePkcePair,
  handleLogout,
  handleMockSwitch,
  handleOidcCallback,
  handleOidcLogin,
  OIDC_TX_COOKIE_NAME,
} from "@/lib/auth/oidc";
import {
  MOCK_USER_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  verifySignedSessionCookie,
} from "@/lib/auth/request-user";

describe("OIDC Authorization Code + PKCE auth routes", () => {
  const savedEnv = {
    NETBIRD_API_MODE: process.env.NETBIRD_API_MODE,
    OIDC_ISSUER_URL: process.env.OIDC_ISSUER_URL,
    OIDC_CLIENT_ID: process.env.OIDC_CLIENT_ID,
    OIDC_CLIENT_SECRET: process.env.OIDC_CLIENT_SECRET,
    APP_PUBLIC_URL: process.env.APP_PUBLIC_URL,
    SESSION_SECRET: process.env.SESSION_SECRET,
  };

  afterEach(() => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
  });

  it("generates S256 PKCE verifier, challenge, and state", () => {
    const pair = generatePkcePair();
    expect(pair.codeVerifier.length).toBeGreaterThanOrEqual(40);
    expect(pair.codeChallenge.length).toBeGreaterThanOrEqual(40);
    expect(pair.codeChallenge).not.toBe(pair.codeVerifier);
    expect(pair.state.length).toBeGreaterThanOrEqual(24);
  });

  it("runs full OIDC PKCE login -> callback flow and sets signed HTTP-only session cookie", async () => {
    process.env.NETBIRD_API_MODE = "live";
    process.env.OIDC_ISSUER_URL = "http://admin.mango.localhost:8080/oauth2";
    process.env.OIDC_CLIENT_ID = "mango-companion";
    process.env.OIDC_CLIENT_SECRET = "test-client-secret";
    process.env.APP_PUBLIC_URL = "http://portal.mango.localhost:8080";
    process.env.SESSION_SECRET = "0123456789abcdef0123456789abcdef";

    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/.well-known/openid-configuration")) {
        return new Response(
          JSON.stringify({
            authorization_endpoint:
              "http://admin.mango.localhost:8080/oauth2/auth",
            token_endpoint: "http://admin.mango.localhost:8080/oauth2/token",
            userinfo_endpoint:
              "http://admin.mango.localhost:8080/oauth2/userinfo",
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/oauth2/token")) {
        return new Response(
          JSON.stringify({ access_token: "mock-access-token" }),
          { status: 200 }
        );
      }
      if (url.endsWith("/oauth2/userinfo")) {
        return new Response(
          JSON.stringify({ email: "alice@company.local" }),
          { status: 200 }
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    // Step 1: Login redirect
    const loginRes = await handleOidcLogin({ fetchImpl: mockFetch });
    expect(loginRes.status).toBe(307);
    const location = loginRes.headers.get("location");
    expect(location).toBeTruthy();

    const redirectUrl = new URL(location!);
    expect(redirectUrl.origin + redirectUrl.pathname).toBe(
      "http://admin.mango.localhost:8080/oauth2/auth"
    );
    expect(redirectUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(redirectUrl.searchParams.get("redirect_uri")).toBe(
      "http://portal.mango.localhost:8080/api/auth/callback"
    );

    const state = redirectUrl.searchParams.get("state")!;
    const txCookie = loginRes.cookies.get(OIDC_TX_COOKIE_NAME)?.value;
    expect(txCookie).toBeTruthy();

    // Step 2: Callback exchanges code and issues signed mango_session cookie
    const callbackRes = await handleOidcCallback(
      new Request(
        `http://portal.mango.localhost:8080/api/auth/callback?code=auth-code-123&state=${encodeURIComponent(state)}`,
        {
          headers: { cookie: `${OIDC_TX_COOKIE_NAME}=${txCookie}` },
        }
      ),
      { fetchImpl: mockFetch }
    );

    expect(callbackRes.status).toBe(307);
    const sessionCookie = callbackRes.cookies.get(SESSION_COOKIE_NAME)?.value;
    expect(sessionCookie).toBeTruthy();
    expect(
      verifySignedSessionCookie(sessionCookie!, process.env.SESSION_SECRET!)
    ).toEqual({ email: "alice@company.local" });
  });

  it("clears session cookie on logout", () => {
    process.env.NETBIRD_API_MODE = "live";
    process.env.APP_PUBLIC_URL = "http://portal.mango.localhost:8080";
    const res = handleLogout();
    expect(res.status).toBe(307);
    expect(res.cookies.get(SESSION_COOKIE_NAME)?.value).toBe("");
  });

  it("forbids mock user switching when NETBIRD_API_MODE=live", async () => {
    process.env.NETBIRD_API_MODE = "live";
    const res = await handleMockSwitch(
      new Request("http://portal.mango.localhost:8080/api/auth/mock-switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user: "admin@company.local" }),
      })
    );
    expect(res.status).toBe(403);
  });

  it("supports offline mock login even when OIDC_ISSUER_URL is set from .env.example", async () => {
    process.env.NETBIRD_API_MODE = "mock";
    process.env.OIDC_ISSUER_URL = "http://admin.mango.localhost:8080/oauth2";
    process.env.APP_PUBLIC_URL = "http://portal.mango.localhost:8080";

    const mockFetch = vi.fn<typeof fetch>();
    const res = await handleOidcLogin({ fetchImpl: mockFetch });

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(
      "http://portal.mango.localhost:8080/"
    );
    expect(res.cookies.get(MOCK_USER_COOKIE_NAME)?.value).toBe(
      "alice@company.local"
    );
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("validates iss, aud, and exp claims in extractEmailFromIdToken", () => {
    const makeJwt = (payload: object) => {
      const h = Buffer.from(JSON.stringify({ alg: "RS256" })).toString(
        "base64url"
      );
      const p = Buffer.from(JSON.stringify(payload)).toString("base64url");
      return `${h}.${p}.sig`;
    };

    const nowSec = 1_800_000_000;
    const expected = {
      issuerUrl: "http://admin.mango.localhost:8080/oauth2",
      clientId: "mango-companion",
      nowSeconds: nowSec,
    };

    expect(
      extractEmailFromIdToken(
        makeJwt({
          email: "alice@company.local",
          iss: "http://admin.mango.localhost:8080/oauth2/",
          aud: "mango-companion",
          exp: nowSec + 300,
        }),
        expected
      )
    ).toBe("alice@company.local");

    expect(
      extractEmailFromIdToken(
        makeJwt({
          email: "alice@company.local",
          iss: "https://evil.example/oauth2",
          aud: "mango-companion",
          exp: nowSec + 300,
        }),
        expected
      )
    ).toBeNull();

    expect(
      extractEmailFromIdToken(
        makeJwt({
          email: "alice@company.local",
          iss: "http://admin.mango.localhost:8080/oauth2",
          aud: "other-client",
          exp: nowSec + 300,
        }),
        expected
      )
    ).toBeNull();

    expect(
      extractEmailFromIdToken(
        makeJwt({
          email: "alice@company.local",
          iss: "http://admin.mango.localhost:8080/oauth2",
          aud: "mango-companion",
          exp: nowSec - 10,
        }),
        expected
      )
    ).toBeNull();
  });

  it("returns HTTP 502 JSON error when OIDC discovery is unreachable in live mode", async () => {
    process.env.NETBIRD_API_MODE = "live";
    process.env.OIDC_ISSUER_URL = "http://admin.mango.localhost:8080/oauth2";
    process.env.SESSION_SECRET = "0123456789abcdef0123456789abcdef";

    const failingFetch = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error("ECONNREFUSED"));

    const res = await handleOidcLogin({ fetchImpl: failingFetch });
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("OIDC discovery unavailable");
  });
});
