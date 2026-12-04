import { afterEach, describe, expect, it, vi } from 'vitest';
import { RoleName } from '@mango/shared';
import {
  buildTailscaleUpCommand,
  HeadscaleApiError,
  HttpHeadscaleClient,
  parseAclPolicySummary,
  roleToAclTag,
  stripHuJsonComments,
  toHeadscaleUsername,
} from './headscale.js';

describe('headscale helpers', () => {
  it('maps RoleName to Headscale ACL tags', () => {
    expect(roleToAclTag(RoleName.ADMIN)).toBe('tag:admin');
    expect(roleToAclTag(RoleName.STAFF)).toBe('tag:staff');
    expect(roleToAclTag(RoleName.CUSTOMER)).toBe('tag:customer');
  });

  it('normalizes usernames for Headscale', () => {
    expect(toHeadscaleUsername('  Alice.Smith@Corp  ')).toBe('alice.smith-corp');
    expect(toHeadscaleUsername('')).toBe('user');
  });

  it('builds tailscale up command', () => {
    expect(buildTailscaleUpCommand('https://vpn.example.com', 'tskey-123')).toBe(
      'tailscale up --login-server=https://vpn.example.com --authkey=tskey-123',
    );
  });

  it('strips HuJSON line/block comments and trailing commas without corrupting URLs in strings', () => {
    const raw = `{
      // line comment
      "tagOwners": {
        "tag:admin": ["autogroup:admin"], // trailing comma
      },
      /* block comment */
      "acls": [
        { "action": "accept", "src": ["https://example.com//keep"], "dst": ["*:*"] },
      ],
    }`;
    const cleaned = stripHuJsonComments(raw);
    const parsed = JSON.parse(cleaned);
    expect(parsed.tagOwners['tag:admin']).toEqual(['autogroup:admin']);
    expect(parsed.acls[0].src).toEqual(['https://example.com//keep']);
  });

  it('summarizes HuJSON ACL policies', () => {
    const policy = `{
      // MANGO VPN v2 policy
      "tagOwners": {
        "tag:admin": ["autogroup:admin"],
        "tag:staff": ["autogroup:admin"],
        "tag:customer": ["autogroup:admin"],
      },
      "acls": [
        { "action": "accept", "src": ["tag:admin"], "dst": ["*:*"] },
        { "action": "accept", "src": ["tag:staff"], "dst": ["10.0.0.0/8:*"] },
      ],
      "grants": [
        { "src": ["tag:admin"], "dst": ["tag:staff"], "ip": ["*"] },
      ],
      "autoApprovers": {
        "routes": {
          "10.10.0.0/16": ["tag:admin"],
        },
      },
    }`;
    const summary = parseAclPolicySummary(policy);
    expect(summary).toEqual({
      tagOwnersCount: 3,
      aclsCount: 2,
      grantsCount: 1,
      autoApproversCount: 1,
      tags: ['tag:admin', 'tag:staff', 'tag:customer'],
    });
  });

  it('returns empty summary for blank policy', () => {
    expect(parseAclPolicySummary('   ')).toEqual({
      tagOwnersCount: 0,
      aclsCount: 0,
      grantsCount: 0,
      autoApproversCount: 0,
      tags: [],
    });
  });
});

describe('HttpHeadscaleClient', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('ensureUser returns existing user without POSTing', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ users: [{ id: '42', name: 'alice' }] }), { status: 200 }),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const client = new HttpHeadscaleClient({
      headscaleUrl: 'http://headscale:8080/',
      headscaleApiKey: 'secret-key',
    });

    const user = await client.ensureUser('Alice');
    expect(user).toEqual({ id: '42', name: 'alice' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('http://headscale:8080/api/v1/user?name=alice');
  });

  it('throws HeadscaleApiError on non-2xx responses', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'invalid api key' }), { status: 401 }),
      ) as unknown as typeof fetch;

    const client = new HttpHeadscaleClient({
      headscaleUrl: 'http://headscale:8080',
      headscaleApiKey: 'bad-key',
    });

    await expect(client.listNodes()).rejects.toThrow(HeadscaleApiError);
  });

  it('healthCheck returns true on 200 and false on error', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ users: [] }), { status: 200 }))
      .mockRejectedValueOnce(new Error('ECONNREFUSED')) as unknown as typeof fetch;

    const client = new HttpHeadscaleClient({
      headscaleUrl: 'http://headscale:8080',
      headscaleApiKey: 'secret-key',
    });

    expect(await client.healthCheck()).toBe(true);
    expect(await client.healthCheck()).toBe(false);
  });
});
