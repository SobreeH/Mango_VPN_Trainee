import { afterEach, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { RoleName } from '@mango/shared';
import jwt from 'jsonwebtoken';
import { loadConfig } from '../../config.js';
import type { HeadscaleClient } from '../../lib/headscale.js';
import { registerVpnRoutes } from './vpn.routes.js';

const testConfig = loadConfig({
  NODE_ENV: 'test',
  PORT: '4000',
  DATABASE_URL: 'postgresql://mango:mangosecret@localhost:15432/mangovpn_v2_test?schema=public',
  JWT_SECRET: 'a'.repeat(32),
  REFRESH_SECRET: 'b'.repeat(32),
  TOTP_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  HEADSCALE_API_KEY: 'hs-test-key',
  HEADSCALE_URL: 'http://headscale:8080',
  HEADSCALE_PUBLIC_URL: 'https://vpn.mango.local',
});

function signTestToken(userId: string, role: RoleName, tokenVersion = 0): string {
  return jwt.sign(
    { sub: userId, role, tokenVersion, type: 'access' },
    testConfig.jwtSecret,
    { algorithm: 'HS256', expiresIn: 900 },
  );
}

describe('VPN v2 Headscale BFF routes', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lists nodes and mints a role-tagged pre-auth key server-side', async () => {
    const userRecord = {
      id: 'user-1',
      username: 'staff.alice',
      email: 'alice@mango.local',
      isActive: true,
      tokenVersion: 0,
      totpEnabled: true,
      headscaleUserId: null as string | null,
      role: { name: RoleName.STAFF },
    };

    const prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue(userRecord),
        update: vi.fn().mockResolvedValue({ ...userRecord, headscaleUserId: 'hs-7' }),
      },
      auditLog: {
        create: vi.fn().mockResolvedValue({ id: 'audit-1' }),
      },
    } as unknown as PrismaClient;

    const headscale: HeadscaleClient = {
      healthCheck: vi.fn().mockResolvedValue(true),
      ensureUser: vi.fn().mockResolvedValue({ id: 'hs-7', name: 'staff.alice' }),
      listNodes: vi.fn().mockResolvedValue([
        {
          id: 'node-1',
          name: 'laptop',
          givenName: 'laptop',
          user: 'staff.alice',
          ipAddresses: ['100.64.0.10'],
          online: true,
          lastSeen: null,
          expiry: null,
          forcedTags: ['tag:staff'],
          validTags: ['tag:staff'],
          availableRoutes: [],
          approvedRoutes: [],
          createdAt: new Date().toISOString(),
        },
      ]),
      expireNode: vi.fn(),
      deleteNode: vi.fn(),
      approveNodeRoutes: vi.fn(),
      listPreAuthKeys: vi.fn().mockResolvedValue([]),
      createPreAuthKey: vi.fn().mockResolvedValue({
        id: 'pak-1',
        user: 'staff.alice',
        key: 'tskey-auth-secret',
        reusable: false,
        ephemeral: true,
        used: false,
        expiration: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        createdAt: new Date().toISOString(),
        aclTags: ['tag:staff'],
      }),
      expirePreAuthKey: vi.fn().mockResolvedValue(undefined),
      getPolicy: vi.fn(),
      setPolicy: vi.fn(),
    };

    const app = Fastify({ logger: false });
    await registerVpnRoutes(app, { config: testConfig, prisma, headscale });

    const token = signTestToken('user-1', RoleName.STAFF);

    const nodesRes = await app.inject({
      method: 'GET',
      url: '/api/vpn/me/nodes',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(nodesRes.statusCode).toBe(200);
    expect(nodesRes.json().items).toHaveLength(1);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/vpn/me/preauth-keys',
      headers: { authorization: `Bearer ${token}` },
      payload: { reusable: false, ephemeral: true, ttlMinutes: 30 },
    });
    expect(createRes.statusCode).toBe(201);
    const body = createRes.json();
    expect(body.loginServerUrl).toBe('https://vpn.mango.local');
    expect(body.tailscaleUpCommand).toBe(
      'tailscale up --login-server=https://vpn.mango.local --authkey=tskey-auth-secret',
    );
    expect(headscale.createPreAuthKey).toHaveBeenCalledWith(
      expect.objectContaining({
        user: 'staff.alice',
        aclTags: ['tag:staff'],
        reusable: false,
        ephemeral: true,
      }),
    );
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { headscaleUserId: 'hs-7' },
    });
    expect(prisma.auditLog.create).toHaveBeenCalled();

    const expireRes = await app.inject({
      method: 'POST',
      url: '/api/vpn/me/preauth-keys/expire',
      headers: { authorization: `Bearer ${token}` },
      payload: { key: 'tskey-auth-secret' },
    });
    expect(expireRes.statusCode).toBe(200);
    expect(expireRes.json()).toEqual({ success: true });
    expect(headscale.expirePreAuthKey).toHaveBeenCalledWith('staff.alice', 'tskey-auth-secret');

    await app.close();
  });
});
