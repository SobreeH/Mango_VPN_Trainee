import { MOCK_NETBIRD_PEERS, MOCK_NETBIRD_USERS } from "./mock";
import {
  netBirdPeersResponseSchema,
  netBirdUsersResponseSchema,
  type NetBirdApiMode,
  type NetBirdClient,
  type NetBirdPeer,
  type NetBirdUser,
} from "./types";

export interface NetBirdClientOptions {
  mode?: NetBirdApiMode;
  baseUrl?: string;
  token?: string;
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
}

class LiveNetBirdClient implements NetBirdClient {
  readonly mode: NetBirdApiMode = "live";
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;

  constructor(baseUrl: string, token: string, fetchImpl: typeof fetch) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.token = token;
    this.fetchImpl = fetchImpl;
  }

  private async requestJson(path: string): Promise<unknown> {
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Token ${this.token}`,
      },
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error(
        `NetBird API request failed for ${path} with HTTP ${response.status}.`
      );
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

  return new LiveNetBirdClient(baseUrl, token, options.fetchImpl ?? fetch);
}
