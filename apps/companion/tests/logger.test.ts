import { describe, expect, it, vi } from "vitest";
import {
  createLogger,
  formatLogEntry,
  redactSecrets,
  redactString,
} from "@/lib/logger";

describe("Secret-redacting structured JSON logger", () => {
  it("redacts sensitive object keys recursively", () => {
    const sanitized = redactSecrets({
      component: "poller",
      token: "nbp_live_secret_123",
      authorization: "Token abcdef123456",
      cookie: "mango_session=payload.sig",
      nested: {
        password: "super-secret-password",
        client_secret: "oidc-secret-value",
        netbird_pat: "pat-xyz",
        database_url: "postgresql://mango:secret@postgres:5432/mango",
        safeField: "DESKTOP-WIN11-01",
      },
    }) as Record<string, unknown>;

    expect(sanitized.component).toBe("poller");
    expect(sanitized.token).toBe("[REDACTED]");
    expect(sanitized.authorization).toBe("[REDACTED]");
    expect(sanitized.cookie).toBe("[REDACTED]");
    expect(sanitized.nested).toEqual({
      password: "[REDACTED]",
      client_secret: "[REDACTED]",
      netbird_pat: "[REDACTED]",
      database_url: "[REDACTED]",
      safeField: "DESKTOP-WIN11-01",
    });
  });

  it("redacts tokens, JWTs, cookies, and PostgreSQL URLs embedded in strings and Error messages", () => {
    const fakeJwt =
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";
    const raw =
      `Failed connecting to postgresql://mango:s3cr3t@db:5432/mango ` +
      `with Bearer superSecretToken12345 and ${fakeJwt} and mango_session=abc.def`;

    const redacted = redactString(raw);
    expect(redacted).not.toContain("s3cr3t");
    expect(redacted).not.toContain("superSecretToken12345");
    expect(redacted).not.toContain(fakeJwt);
    expect(redacted).not.toContain("abc.def");
    expect(redacted).toContain("[REDACTED]");

    const formatted = formatLogEntry("error", "test", "Request failed", {
      error: new Error("Authorization: Token my-secret-pat-9999"),
    });
    const parsed = JSON.parse(formatted) as {
      level: string;
      service: string;
      component: string;
      error: { name: string; message: string };
    };
    expect(parsed.level).toBe("error");
    expect(parsed.service).toBe("mango-companion");
    expect(parsed.component).toBe("test");
    expect(parsed.error.message).not.toContain("my-secret-pat-9999");
  });

  it("handles circular references without throwing and routes levels to console methods", () => {
    const circular: Record<string, unknown> = { ok: true };
    circular.self = circular;

    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const logger = createLogger("unit-test");
    logger.info("Info message", { circular });
    logger.warn("Warn message");
    logger.error("Error message");

    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(errSpy).toHaveBeenCalledTimes(1);
    expect(String(logSpy.mock.calls[0]?.[0])).toContain("[Circular]");

    logSpy.mockRestore();
    warnSpy.mockRestore();
    errSpy.mockRestore();
  });
});
