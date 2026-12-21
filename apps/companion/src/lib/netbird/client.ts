import { createLogger } from "@/lib/logger";
import {
  MOCK_NETBIRD_AUDIT_EVENTS,
  MOCK_NETBIRD_PEERS,
  MOCK_NETBIRD_POSTURE_CHECKS,
  MOCK_NETBIRD_USERS,
} from "./mock";
import {
  netBirdAuditEventSchema,
  netBirdPeersResponseSchema,
  netBirdPostureCheckSchema,
  netBirdUsersResponseSchema,
  type NetBirdApiMode,
  type NetBirdAuditEvent,
  type NetBirdClient,
  type NetBirdPeer,
  type NetBirdPostureCheck,
  type NetBirdUser,
} from "./types";

const logger = createLogger("netbird-client");

export const DEFAULT_NETBIRD_TIMEOUT_MS = 10_000;

export type NetBirdErrorReason = "auth" | "not_found" | "config" | "unavailable";

export class NetBirdApiError extends Error {
  readonly status?: number;
  readonly path?: string;

  constructor(status: number, path: string) {
    super(`NetBird API request failed for ${path} with HTTP ${status}.`);
    this.name = "NetBirdApiError";
    this.status = status;
    this.path = path;
  }
}

export function classifyNetBirdError(error: unknown): NetBirdErrorReason {
  if (error instanceof NetBirdApiError) {
    if (error.status === 401 || error.status === 403) {
      return "auth";
    }
    if (error.status === 404) {
      return "not_found";
    }
    return "unavailable";
  }

  const message = error instanceof Error ? error.message : String(error ?? "");
  if (
    /NETBIRD_API_TOKEN|NETBIRD_API_BASE_URL|NETBIRD_API_MODE/i.test(message)
  ) {
    return "config";
  }
  if (/\bHTTP\s+(401|403)\b/i.test(message)) {
    return "auth";
  }
  if (/\bHTTP\s+404\b/i.test(message)) {
    return "not_found";
  }
  return "unavailable";
}

export interface NetBirdClientOptions {
  mode?: NetBirdApiMode;
  baseUrl?: string;
  token?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export function getNetBirdApiMode(
  rawMode: string | undefined = process.env.NETBIRD_API_MODE
): NetBirdApiMode {
  if (!rawMode || rawMode.toLowerCase() === "mock") {
    return "mock";
  }
  if (rawMode.toLowerCase() === "live") {
    return "live";
  }
  throw new Error(
    `Invalid NETBIRD_API_MODE "${rawMode}". Expected "mock" or "live".`
  );
}

class MockNetBirdClient implements NetBirdClient {
  readonly mode: NetBirdApiMode = "mock";

  async listPeers(): Promise<NetBirdPeer[]> {
    return MOCK_NETBIRD_PEERS.map((peer) => ({
      ...peer,
      groups: peer.groups.map((group) => ({ ...group })),
    }));
  }

  async listUsers(): Promise<NetBirdUser[]> {
    return MOCK_NETBIRD_USERS.map((user) => ({ ...user }));
  }

  async listPostureChecks(): Promise<NetBirdPostureCheck[]> {
    return MOCK_NETBIRD_POSTURE_CHECKS.map((check) => ({
      ...check,
      checks: check.checks
        ? {
            ...check.checks,
            nb_version_check: check.checks.nb_version_check
              ? { ...check.checks.nb_version_check }
              : check.checks.nb_version_check,
          }
        : check.checks,
    }));
  }

  async listAuditEvents(): Promise<NetBirdAuditEvent[]> {
    return MOCK_NETBIRD_AUDIT_EVENTS.map((event) => ({
      ...event,
      meta: { ...event.meta },
    }));
  }
}

class LiveNetBirdClient implements NetBirdClient {
  readonly mode: NetBirdApiMode = "live";
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(
    baseUrl: string,
    token: string,
    timeoutMs: number,
    fetchImpl: typeof fetch
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.token = token;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = fetchImpl;
  }

  private async requestJson(path: string): Promise<unknown> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => {
      controller.abort();
    }, this.timeoutMs);

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: `Token ${this.token}`,
        },
        cache: "no-store",
        signal: controller.signal,
      });
    } catch (error: unknown) {
      if (controller.signal.aborted) {
        throw new Error(
          `NetBird API request for ${path} timed out after ${this.timeoutMs}ms.`
        );
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
    }

    if (!response.ok) {
      throw new NetBirdApiError(response.status, path);
    }

    return response.json();
  }

  async listPeers(): Promise<NetBirdPeer[]> {
    const payload = await this.requestJson("/peers");
    return netBirdPeersResponseSchema.parse(payload);
  }

  async listUsers(): Promise<NetBirdUser[]> {
    const payload = await this.requestJson("/users");
    return netBirdUsersResponseSchema.parse(payload);
  }

  async listPostureChecks(): Promise<NetBirdPostureCheck[]> {
    const payload = await this.requestJson("/posture-checks");
    if (!Array.isArray(payload)) {
      throw new Error(
        "NetBird API /posture-checks returned a non-array payload."
      );
    }

    const valid: NetBirdPostureCheck[] = [];
    for (let i = 0; i < payload.length; i += 1) {
      const parsed = netBirdPostureCheckSchema.safeParse(payload[i]);
      if (parsed.success) {
        valid.push(parsed.data);
      } else {
        logger.warn("Skipping malformed posture-check entry.", { index: i });
      }
    }
    return valid;
  }

  async listAuditEvents(): Promise<NetBirdAuditEvent[]> {
    const payload = await this.requestJson("/events/audit");
    if (!Array.isArray(payload)) {
      throw new Error(
        "NetBird API /events/audit returned a non-array payload."
      );
    }

    const valid: NetBirdAuditEvent[] = [];
    for (let i = 0; i < payload.length; i += 1) {
      const parsed = netBirdAuditEventSchema.safeParse(payload[i]);
      if (parsed.success) {
        valid.push(parsed.data);
      } else {
        logger.warn("Skipping malformed audit-event entry.", { index: i });
      }
    }
    return valid;
  }
}

export function createNetBirdClient(
  options: NetBirdClientOptions = {}
): NetBirdClient {
  const mode = options.mode ?? getNetBirdApiMode();
  if (mode === "mock") {
    return new MockNetBirdClient();
  }

  const baseUrl =
    options.baseUrl ?? process.env.NETBIRD_API_BASE_URL ?? "";
  const token = options.token ?? process.env.NETBIRD_API_TOKEN ?? "";
  const timeoutMs = options.timeoutMs ?? DEFAULT_NETBIRD_TIMEOUT_MS;

  if (!baseUrl) {
    throw new Error(
      "NETBIRD_API_BASE_URL is required when NETBIRD_API_MODE=live."
    );
  }
  if (!token) {
    throw new Error(
      "NETBIRD_API_TOKEN is required when NETBIRD_API_MODE=live."
    );
  }

  return new LiveNetBirdClient(
    baseUrl,
    token,
    timeoutMs,
    options.fetchImpl ?? fetch
  );
}
