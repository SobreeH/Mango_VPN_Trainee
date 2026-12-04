import {
  RoleName,
  type AclPolicySummaryDto,
  type AuthUserDto,
  type HeadscaleNodeDto,
  type PreAuthKeyDto,
} from '@mango/shared';

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthUserDto;
  }
}

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface CreateHeadscalePreAuthKeyParams {
  user: string;
  reusable: boolean;
  ephemeral: boolean;
  expiration: string;
  aclTags: string[];
}

export interface AdminHeadscaleClient {
  ensureUser(username: string): Promise<{ id: string; name: string }>;
  listNodes(user?: string): Promise<HeadscaleNodeDto[]>;
  expireNode(nodeId: string): Promise<void>;
  deleteNode(nodeId: string): Promise<void>;
  approveNodeRoutes(nodeId: string, routes: string[]): Promise<HeadscaleNodeDto>;
  listPreAuthKeys(user: string): Promise<PreAuthKeyDto[]>;
  createPreAuthKey(params: CreateHeadscalePreAuthKeyParams): Promise<PreAuthKeyDto>;
  expirePreAuthKey(user: string, key: string): Promise<void>;
  getPolicy(): Promise<{ policy: string; updatedAt: string | null }>;
  setPolicy(policy: string): Promise<{ policy: string; updatedAt: string | null }>;
}

const ROLE_ACL_TAG_MAP: Record<RoleName, string> = {
  [RoleName.ADMIN]: 'tag:admin',
  [RoleName.STAFF]: 'tag:staff',
  [RoleName.CUSTOMER]: 'tag:customer',
};

export function roleToAclTag(role: RoleName): string {
  return ROLE_ACL_TAG_MAP[role] ?? 'tag:customer';
}

export function toHeadscaleUsername(username: string): string {
  const normalized = username
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return normalized || 'user';
}

/**
 * Parses HuJSON (JSON with `//` line comments, `/* *\/` block comments, and trailing commas).
 * Throws SyntaxError if the input is not valid HuJSON.
 */
export function parseHujson(raw: string): unknown {
  let out = '';
  let inString = false;
  let escapeNext = false;
  let i = 0;

  while (i < raw.length) {
    const ch = raw[i];
    const next = i + 1 < raw.length ? raw[i + 1] : '';

    if (inString) {
      out += ch;
      if (escapeNext) {
        escapeNext = false;
      } else if (ch === '\\') {
        escapeNext = true;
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

    // Line comment //
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < raw.length && raw[i] !== '\n') {
        i += 1;
      }
      continue;
    }

    // Block comment /* ... */
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) {
        i += 1;
      }
      if (i >= raw.length) {
        throw new SyntaxError('Unterminated block comment in HuJSON policy');
      }
      i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }

  // Strip trailing commas before } or ] (outside strings)
  let cleaned = '';
  inString = false;
  escapeNext = false;
  for (let j = 0; j < out.length; j += 1) {
    const ch = out[j];
    if (inString) {
      cleaned += ch;
      if (escapeNext) {
        escapeNext = false;
      } else if (ch === '\\') {
        escapeNext = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }

    if (ch === ',') {
      let k = j + 1;
      while (k < out.length && /\s/.test(out[k] ?? '')) {
        k += 1;
      }
      if (k < out.length && (out[k] === '}' || out[k] === ']')) {
        continue;
      }
    }

    cleaned += ch;
  }

  return JSON.parse(cleaned);
}

export function parseAclPolicySummary(rawPolicy: string): AclPolicySummaryDto {
  const empty: AclPolicySummaryDto = {
    tagOwnersCount: 0,
    aclsCount: 0,
    grantsCount: 0,
    autoApproversCount: 0,
    tags: [],
  };

  if (!rawPolicy || !rawPolicy.trim()) {
    return empty;
  }

  try {
    const parsed = parseHujson(rawPolicy);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return empty;
    }

    const doc = parsed as Record<string, unknown>;
    const tagOwners =
      doc.tagOwners && typeof doc.tagOwners === 'object' && !Array.isArray(doc.tagOwners)
        ? (doc.tagOwners as Record<string, unknown>)
        : {};
    const tags = Object.keys(tagOwners).sort();

    const aclsCount = Array.isArray(doc.acls) ? doc.acls.length : 0;
    const grantsCount = Array.isArray(doc.grants) ? doc.grants.length : 0;

    let autoApproversCount = 0;
    if (
      doc.autoApprovers &&
      typeof doc.autoApprovers === 'object' &&
      !Array.isArray(doc.autoApprovers)
    ) {
      const autoApprovers = doc.autoApprovers as Record<string, unknown>;
      if (
        autoApprovers.routes &&
        typeof autoApprovers.routes === 'object' &&
        !Array.isArray(autoApprovers.routes)
      ) {
        autoApproversCount += Object.keys(autoApprovers.routes as Record<string, unknown>).length;
      }
      if (Array.isArray(autoApprovers.exitNode)) {
        autoApproversCount += autoApprovers.exitNode.length;
      }
    }

    return {
      tagOwnersCount: tags.length,
      aclsCount,
      grantsCount,
      autoApproversCount,
      tags,
    };
  } catch {
    return empty;
  }
}
