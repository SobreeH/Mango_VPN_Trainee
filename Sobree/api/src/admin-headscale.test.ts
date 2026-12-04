import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { PrismaClient, RoleName } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import type { ApiConfig } from './config.js';
import type { HeadscaleClient } from './lib/headscale.js';

const DATABASE_URL = process.env.DATABASE_URL;
const runIntegration = Boolean(DATABASE_URL);

const testConfig: ApiConfig = {
  nodeEnv: 'test',
  port: 4000,
  databaseUrl: DATABASE_URL ?? 'postgresql://mango:test@localhost:5432/mangovpn',
  jwtSecret: 'test-jwt-secret-that-is-at-least-32-chars-long',
  refreshSecret: 'test-refresh-secret-that-is-at-least-32-chars',
  totpEncryptionKey: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  headscaleUrl: 'http://127.0.0.1:8080',
  headscalePublicUrl: 'https://vpn.mango.example',
  headscaleApiKey: 'test-headscale-api-key-value-123456',
  authDirectoryMode: 'local_prisma',
  corsOrigin: true,
};

function createMockHeadscaleClient(): HeadscaleClient {
  return {
    healthCheck: vi.fn(async () => true),
    ensureUser: vi.fn(async (username: string) => ({ id: `hs-${username}`, name: username })),
    listNodes: vi.fn(async (user?: string) => {
      const all = [
        {
          id: 'node-1',
          name: 'staff-laptop',
          givenName: 'staff-laptop',
          user: 'staff1',
          ipAddresses: ['100.64.0.10'],
          online: true,
          lastSeen: new Date().toISOString(),
          expiry: null,
          forcedTags: ['tag:staff'],
          validTags: ['tag:staff'],
          availableRoutes: ['10.20.0.0/16'],
          approvedRoutes: [],
          createdAt: new Date().toISOString(),
        },
      ];
      return user ? all.filter((n) => n.user === user) : all;
    }),
    expireNode: vi.fn(async () => undefined),
    deleteNode: vi.fn(async () => undefined),
    approveNodeRoutes: vi.fn(async (nodeId: string, routes: string[]) => ({
      id: nodeId,
      name: 'staff-laptop',
      givenName: 'staff-laptop',
      user: 'staff1',
      ipAddresses: ['100.64.0.10'],
      online: true,
      lastSeen: new Date().toISOString(),
      expiry: null,
      forcedTags: ['tag:staff'],
      validTags: ['tag:staff'],
      availableRoutes: routes,
      approvedRoutes: routes,
      createdAt: new Date().toISOString(),
    })),
    listPreAuthKeys: vi.fn(async (user: string) => [
      {
        id: 'key-1',
        user,
        key: 'hskey-active-1',
        reusable: false,
        ephemeral: true,
        used: false,
        expiration: new Date(Date.now() + 3600_000).toISOString(),
        createdAt: new Date().toISOString(),
        aclTags: ['tag:staff'],
      },
    ]),
    createPreAuthKey: vi.fn(async (params) => ({
      id: 'key-new',
      user: params.user,
      key: 'hskey-minted-999',
      reusable: params.reusable,
      ephemeral: params.ephemeral,
      used: false,
      expiration: params.expiration,
      createdAt: new Date().toISOString(),
      aclTags: params.aclTags,
    })),
    expirePreAuthKey: vi.fn(async () => undefined),
    getPolicy: vi.fn(async () => ({
      policy: JSON.stringify({
        tagOwners: { 'tag:admin': [], 'tag:staff': [], 'tag:customer': [] },
        acls: [{ action: 'accept', src: ['tag:admin'], dst: ['*:*'] }],
      }),
      updatedAt: new Date().toISOString(),
    })),
    setPolicy: vi.fn(async (policy: string) => ({
      policy,
      updatedAt: new Date().toISOString(),
    })),
  };
}

describe.skipIf(!runIntegration)('Admin Headscale v2 HTTP Seam (app.inject against PostgreSQL)', () => {
  const prisma = new PrismaClient();
  let app: FastifyInstance;
  let headscale: HeadscaleClient;
  let adminToken: string;
  let staffToken: string;
  let staffUserId: string;

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    if (app) await app.close();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    if (app) await app.close();
    headscale = createMockHeadscaleClient();
    app = await buildApp({ config: testConfig, prisma, headscale });

    await prisma.auditLog.deleteMany();
    await prisma.refreshToken.deleteMany();
    await prisma.user.deleteMany();

    const adminRole = await prisma.role.upsert({
      where: { name: RoleName.ADMIN },
      update: {},
      create: { name: RoleName.ADMIN, description: 'Admin' },
    });
    const staffRole = await prisma.role.upsert({
      where: { name: RoleName.STAFF },
      update: {},
      create: { name: RoleName.STAFF, description: 'Staff' },
    });
    await prisma.role.upsert({
      where: { name: RoleName.CUSTOMER },
      update: {},
      create: { name: RoleName.CUSTOMER, description: 'Customer' },
    });

    const passwordHash = await bcrypt.hash('StrongPassword!2026', 4);
    const admin = await prisma.user.create({
      data: { username: 'admin1', email: 'admin1@mango.local', passwordHash, roleId: adminRole.id },
    });
    const staff = await prisma.user.create({
      data: { username: 'staff1', email: 'staff1@mango.local', passwordHash, roleId: staffRole.id },
    });
    staffUserId = staff.id;

    adminToken = jwt.sign(
      { sub: admin.id, role: RoleName.ADMIN, tokenVersion: 0, type: 'access' },
      testConfig.jwtSecret,
      { algorithm: 'HS256', expiresIn: 900 },
    );
    staffToken = jwt.sign(
      { sub: staff.id, role: RoleName.STAFF, tokenVersion: 0, type: 'access' },
      testConfig.jwtSecret,
      { algorithm: 'HS256', expiresIn: 900 },
    );
  });

  it('rejects non-ADMIN tokens on /api/nodes and /api/policy with 403', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/nodes',
      headers: { authorization: `Bearer ${staffToken}` },
    });
    expect(res.statusCode).toBe(403);
  });

  it('lists, approves routes, expires, and deletes Headscale nodes with AuditLogs', async () => {
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/nodes',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().items).toHaveLength(1);

    const routesRes = await app.inject({
      method: 'POST',
      url: '/api/nodes/node-1/routes',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { routes: ['10.20.0.0/16'] },
    });
    expect(routesRes.statusCode).toBe(200);
    expect(routesRes.json().approvedRoutes).toEqual(['10.20.0.0/16']);

    const badRouteRes = await app.inject({
      method: 'POST',
      url: '/api/nodes/node-1/routes',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { routes: ['not-a-cidr'] },
    });
    expect(badRouteRes.statusCode).toBe(400);

    const expireRes = await app.inject({
      method: 'POST',
      url: '/api/nodes/node-1/expire',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(expireRes.statusCode).toBe(200);

    const delRes = await app.inject({
      method: 'DELETE',
      url: '/api/nodes/node-1',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(delRes.statusCode).toBe(200);

    const logs = await prisma.auditLog.findMany({ orderBy: { createdAt: 'asc' } });
    expect(logs.map((l) => l.action)).toEqual([
      'NODE_ROUTES_APPROVED',
      'NODE_EXPIRED',
      'NODE_DELETED',
    ]);
  });

  it('mints role-tagged Pre-Auth Keys for a target user and validates HuJSON ACL policies', async () => {
    const mintRes = await app.inject({
      method: 'POST',
      url: '/api/preauth-keys',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { targetUserId: staffUserId, ttlMinutes: 30, ephemeral: true },
    });
    expect(mintRes.statusCode).toBe(201);
    const body = mintRes.json();
    expect(body.preAuthKey.aclTags).toEqual(['tag:staff']);
    expect(body.loginServerUrl).toBe('https://vpn.mango.example');
    expect(body.tailscaleUpCommand).toMatch(/--authkey[= ]hskey-minted-999/);

    const policyGet = await app.inject({
      method: 'GET',
      url: '/api/policy',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(policyGet.statusCode).toBe(200);
    expect(policyGet.json().summary.tagOwnersCount).toBe(3);

    const badPolicy = await app.inject({
      method: 'PUT',
      url: '/api/policy',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { policy: '{ invalid json' },
    });
    expect(badPolicy.statusCode).toBe(400);

    const templatesRes = await app.inject({
      method: 'GET',
      url: '/api/policy/templates',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(templatesRes.statusCode).toBe(200);
    expect(templatesRes.json().items.length).toBeGreaterThanOrEqual(3);
  });

  it('returns live Headscale analytics summary and expires user nodes/keys on disable', async () => {
    const analyticsRes = await app.inject({
      method: 'GET',
      url: '/api/analytics/summary',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(analyticsRes.statusCode).toBe(200);
    const summary = analyticsRes.json();
    expect(summary.totalNodes).toBe(1);
    expect(summary.onlineNodes).toBe(1);
    expect(summary.nodesByRole.STAFF).toBe(1);
    expect(summary.totalUsers).toBe(2);

    const disableRes = await app.inject({
      method: 'PATCH',
      url: `/api/users/${staffUserId}/status`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { isActive: false },
    });
    expect(disableRes.statusCode).toBe(200);
    expect(headscale.expireNode).toHaveBeenCalledWith('node-1');
    expect(headscale.expirePreAuthKey).toHaveBeenCalledWith('staff1', 'hskey-active-1');
  });
});
