import {
  RoleName,
  type AclPolicySummaryDto,
  type HeadscaleNodeDto,
  type PreAuthKeyDto,
} from '@mango/shared';
import type { ApiConfig } from '../config.js';

export interface HeadscaleUserRecord {
  id: string;
  name: string;
}

export interface CreateHeadscalePreAuthKeyParams {
  user: string;
  reusable: boolean;
  ephemeral: boolean;
  expiration: string;
  aclTags: string[];
}

export interface HeadscalePolicyRecord {
  policy: string;
  updatedAt: string | null;
}

export interface HeadscaleClient {
  healthCheck(): Promise<boolean>;
  ensureUser(username: string): Promise<HeadscaleUserRecord>;
  listNodes(user?: string): Promise<HeadscaleNodeDto[]>;
  expireNode(nodeId: string): Promise<void>;
  deleteNode(nodeId: string): Promise<void>;
  approveNodeRoutes(nodeId: string, routes: string[]): Promise<HeadscaleNodeDto>;
  listPreAuthKeys(user: string): Promise<PreAuthKeyDto[]>;
  createPreAuthKey(params: CreateHeadscalePreAuthKeyParams): Promise<PreAuthKeyDto>;
  expirePreAuthKey(user: string, key: string): Promise<void>;
  getPolicy(): Promise<HeadscalePolicyRecord>;
  setPolicy(policy: string): Promise<HeadscalePolicyRecord>;
}

export class HeadscaleApiError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'HeadscaleApiError';
  }
}

export function roleToAclTag(role: RoleName): string {
  switch (role) {
    case RoleName.ADMIN:
      return 'tag:admin';
    case RoleName.STAFF:
      return 'tag:staff';
    case RoleName.CUSTOMER:
    default:
      return 'tag:customer';
  }
}

export function toHeadscaleUsername(username: string): string {
  const normalized = username
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '-');
  return normalized || 'user';
}

export function buildTailscaleUpCommand(loginServerUrl: string, authKey: string): string {
  return `tailscale up --login-server=${loginServerUrl} --authkey=${authKey}`;
}

/**
 * Strips HuJSON line/block comments and trailing commas so JSON.parse can validate and summarize policies.
 */
export function stripHuJsonComments(raw: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  let i = 0;

  while (i < raw.length) {
    const ch = raw[i];
    const next = raw[i + 1];

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < raw.length && raw[i] !== '\n') i += 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out.replace(/,\s*([}\]])/g, '$1');
}

export function parseAclPolicySummary(rawPolicy: string): AclPolicySummaryDto {
  const cleaned = stripHuJsonComments(rawPolicy).trim();
  if (!cleaned) {
    return {
      tagOwnersCount: 0,
      aclsCount: 0,
      grantsCount: 0,
      autoApproversCount: 0,
      tags: [],
    };
  }
  const parsed = JSON.parse(cleaned) as Record<string, unknown>;
  const tagOwners =
    parsed.tagOwners && typeof parsed.tagOwners === 'object' && !Array.isArray(parsed.tagOwners)
      ? (parsed.tagOwners as Record<string, unknown>)
      : {};
  const tags = Object.keys(tagOwners);
  const acls = Array.isArray(parsed.acls) ? parsed.acls : [];
  const grants = Array.isArray(parsed.grants) ? parsed.grants : [];
  const autoApprovers =
    parsed.autoApprovers &&
    typeof parsed.autoApprovers === 'object' &&
    !Array.isArray(parsed.autoApprovers)
      ? (parsed.autoApprovers as Record<string, unknown>)
      : {};
  const routesApprovers =
    autoApprovers.routes &&
    typeof autoApprovers.routes === 'object' &&
    !Array.isArray(autoApprovers.routes)
      ? Object.keys(autoApprovers.routes as Record<string, unknown>).length
      : 0;

  return {
    tagOwnersCount: tags.length,
    aclsCount: acls.length,
    grantsCount: grants.length,
    autoApproversCount: routesApprovers,
    tags,
  };
}

interface RawHeadscaleNode {
  id?: string | number;
  name?: string;
  givenName?: string;
  user?: { id?: string | number; name?: string } | string;
  ipAddresses?: string[];
  online?: boolean;
  lastSeen?: string | null;
  expiry?: string | null;
  forcedTags?: string[];
  validTags?: string[];
  availableRoutes?: string[];
  approvedRoutes?: string[];
  createdAt?: string;
}

interface RawHeadscalePreAuthKey {
  id?: string | number;
  user?: string | { id?: string | number; name?: string };
  key?: string;
  reusable?: boolean;
  ephemeral?: boolean;
  used?: boolean;
  expiration?: string;
  createdAt?: string;
  aclTags?: string[];
}

function mapRawNode(raw: RawHeadscaleNode): HeadscaleNodeDto {
  const userName =
    typeof raw.user === 'string' ? raw.user : raw.user?.name ?? '';
  return {
    id: String(raw.id ?? ''),
    name: raw.name ?? '',
    givenName: raw.givenName ?? raw.name ?? '',
    user: userName,
    ipAddresses: Array.isArray(raw.ipAddresses) ? raw.ipAddresses : [],
    online: Boolean(raw.online),
    lastSeen: raw.lastSeen ?? null,
    expiry: raw.expiry ?? null,
    forcedTags: Array.isArray(raw.forcedTags) ? raw.forcedTags : [],
    validTags: Array.isArray(raw.validTags) ? raw.validTags : [],
    availableRoutes: Array.isArray(raw.availableRoutes) ? raw.availableRoutes : [],
    approvedRoutes: Array.isArray(raw.approvedRoutes) ? raw.approvedRoutes : [],
    createdAt: raw.createdAt ?? new Date(0).toISOString(),
  };
}

function mapRawPreAuthKey(raw: RawHeadscalePreAuthKey, fallbackUser = ''): PreAuthKeyDto {
  const userName =
    typeof raw.user === 'string'
      ? raw.user
      : raw.user?.name ?? fallbackUser;
  return {
    id: String(raw.id ?? ''),
    user: userName,
    ...(raw.key ? { key: raw.key } : {}),
    reusable: Boolean(raw.reusable),
    ephemeral: Boolean(raw.ephemeral),
    used: Boolean(raw.used),
    expiration: raw.expiration ?? new Date(0).toISOString(),
    createdAt: raw.createdAt ?? new Date(0).toISOString(),
    aclTags: Array.isArray(raw.aclTags) ? raw.aclTags : [],
  };
}

export class HttpHeadscaleClient implements HeadscaleClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;

  constructor(config: Pick<ApiConfig, 'headscaleUrl' | 'headscaleApiKey'>, timeoutMs = 8000) {
    this.baseUrl = config.headscaleUrl.replace(/\/+$/, '');
    this.apiKey = config.headscaleApiKey;
    this.timeoutMs = timeoutMs;
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      const text = await res.text();
      if (!res.ok) {
        let message = text || `Headscale responded with HTTP ${res.status}`;
        try {
          const parsed = JSON.parse(text) as { message?: string };
          if (parsed.message) message = parsed.message;
        } catch {
          // keep raw text
        }
        throw new HeadscaleApiError(res.status, message);
      }

      if (!text) return {} as T;
      return JSON.parse(text) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  async healthCheck(): Promise<boolean> {
    try {
      await this.request<{ users?: unknown[] }>('GET', '/api/v1/user');
      return true;
    } catch {
      return false;
    }
  }

  async ensureUser(username: string): Promise<HeadscaleUserRecord> {
    const name = toHeadscaleUsername(username);
    const list = await this.request<{ users?: Array<{ id?: string | number; name?: string }> }>(
      'GET',
      `/api/v1/user?name=${encodeURIComponent(name)}`,
    );
    const existing = list.users?.find((u) => u.name === name);
    if (existing) {
      return { id: String(existing.id ?? name), name: existing.name ?? name };
    }

    const created = await this.request<{ user?: { id?: string | number; name?: string } }>(
      'POST',
      '/api/v1/user',
      { name },
    );
    return {
      id: String(created.user?.id ?? name),
      name: created.user?.name ?? name,
    };
  }

  async listNodes(user?: string): Promise<HeadscaleNodeDto[]> {
    const qs = user ? `?user=${encodeURIComponent(toHeadscaleUsername(user))}` : '';
    const data = await this.request<{ nodes?: RawHeadscaleNode[] }>('GET', `/api/v1/node${qs}`);
    return (data.nodes ?? []).map(mapRawNode);
  }

  async expireNode(nodeId: string): Promise<void> {
    await this.request('POST', `/api/v1/node/${encodeURIComponent(nodeId)}/expire`);
  }

  async deleteNode(nodeId: string): Promise<void> {
    await this.request('DELETE', `/api/v1/node/${encodeURIComponent(nodeId)}`);
  }

  async approveNodeRoutes(nodeId: string, routes: string[]): Promise<HeadscaleNodeDto> {
    const data = await this.request<{ node?: RawHeadscaleNode }>(
      'POST',
      `/api/v1/node/${encodeURIComponent(nodeId)}/approved_routes`,
      { routes },
    );
    return mapRawNode(data.node ?? { id: nodeId, approvedRoutes: routes });
  }

  async listPreAuthKeys(user: string): Promise<PreAuthKeyDto[]> {
    const normalized = toHeadscaleUsername(user);
    const data = await this.request<{ preAuthKeys?: RawHeadscalePreAuthKey[] }>(
      'GET',
      `/api/v1/preauthkey?user=${encodeURIComponent(normalized)}`,
    );
    return (data.preAuthKeys ?? []).map((k) => mapRawPreAuthKey(k, normalized));
  }

  async createPreAuthKey(params: CreateHeadscalePreAuthKeyParams): Promise<PreAuthKeyDto> {
    const normalized = toHeadscaleUsername(params.user);
    const data = await this.request<{ preAuthKey?: RawHeadscalePreAuthKey }>(
      'POST',
      '/api/v1/preauthkey',
      {
        user: normalized,
        reusable: params.reusable,
        ephemeral: params.ephemeral,
        expiration: params.expiration,
        aclTags: params.aclTags,
      },
    );
    return mapRawPreAuthKey(data.preAuthKey ?? { user: normalized, ...params }, normalized);
  }

  async expirePreAuthKey(user: string, key: string): Promise<void> {
    await this.request('POST', '/api/v1/preauthkey/expire', {
      user: toHeadscaleUsername(user),
      key,
    });
  }

  async getPolicy(): Promise<HeadscalePolicyRecord> {
    const data = await this.request<{ policy?: string; updatedAt?: string | null }>(
      'GET',
      '/api/v1/policy',
    );
    return {
      policy: data.policy ?? '',
      updatedAt: data.updatedAt ?? null,
    };
  }

  async setPolicy(policy: string): Promise<HeadscalePolicyRecord> {
    const data = await this.request<{ policy?: string; updatedAt?: string | null }>(
      'PUT',
      '/api/v1/policy',
      { policy },
    );
    return {
      policy: data.policy ?? policy,
      updatedAt: data.updatedAt ?? new Date().toISOString(),
    };
  }
}
