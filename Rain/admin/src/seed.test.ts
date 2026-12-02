import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient, RoleName } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { seedDatabase } from './seed.js';

const TEST_DB_URL =
  process.env.DATABASE_URL ??
  'postgresql://mango:mangosecret@localhost:15432/mangovpn_v2_test?schema=public';

describe('Database Seeder (Rain/admin/src/seed.ts)', () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = new PrismaClient({
      datasources: { db: { url: TEST_DB_URL } },
    });
    await prisma.$connect();
  });

  beforeEach(async () => {
    await prisma.user.deleteMany();
    await prisma.role.deleteMany();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('throws if SEED_ADMIN_USERNAME is missing', async () => {
    await expect(
      seedDatabase(prisma, {
        SEED_ADMIN_PASSWORD: 'SuperSecurePassword123!',
      }),
    ).rejects.toThrow(/SEED_ADMIN_USERNAME/i);
  });

  it('throws if SEED_ADMIN_PASSWORD is missing or too short', async () => {
    await expect(
      seedDatabase(prisma, {
        SEED_ADMIN_USERNAME: 'admin',
      }),
    ).rejects.toThrow(/SEED_ADMIN_PASSWORD/i);

    await expect(
      seedDatabase(prisma, {
        SEED_ADMIN_USERNAME: 'admin',
        SEED_ADMIN_PASSWORD: 'short',
      }),
    ).rejects.toThrow(/SEED_ADMIN_PASSWORD/i);
  });

  it('provisions ADMIN, STAFF, CUSTOMER roles and an initial ADMIN user with hashed password', async () => {
    const result = await seedDatabase(prisma, {
      SEED_ADMIN_USERNAME: 'rootadmin',
      SEED_ADMIN_PASSWORD: 'StrongAdminPassword!99',
      SEED_ADMIN_EMAIL: 'rootadmin@mango.internal',
    });

    expect(result.roles).toEqual(
      expect.arrayContaining([RoleName.ADMIN, RoleName.STAFF, RoleName.CUSTOMER]),
    );
    expect(result.adminUsername).toBe('rootadmin');

    const roles = await prisma.role.findMany();
    expect(roles).toHaveLength(3);

    const admin = await prisma.user.findUnique({
      where: { username: 'rootadmin' },
      include: { role: true },
    });
    expect(admin).not.toBeNull();
    expect(admin!.email).toBe('rootadmin@mango.internal');
    expect(admin!.role.name).toBe(RoleName.ADMIN);
    expect(admin!.isActive).toBe(true);
    expect(admin!.totpEnabled).toBe(false);
    expect(await bcrypt.compare('StrongAdminPassword!99', admin!.passwordHash)).toBe(true);

    // Idempotent second run
    await seedDatabase(prisma, {
      SEED_ADMIN_USERNAME: 'rootadmin',
      SEED_ADMIN_PASSWORD: 'StrongAdminPassword!99',
      SEED_ADMIN_EMAIL: 'rootadmin@mango.internal',
    });
    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.role.count()).toBe(3);
  });
});

describe('AgentVersion seed configuration', () => {
  function mockPrisma() {
    const agentVersion = { upsert: async (args: unknown) => args };
    const role = {
      upsert: async ({ create }: { create: { name: RoleName; description: string } }) => ({ id: create.name, ...create }),
    };
    const user = { upsert: async () => ({}) };
    const vpnGateway = { upsert: async () => ({}) };
    return { role, user, vpnGateway, agentVersion } as unknown as PrismaClient;
  }

  const baseEnv = {
    SEED_ADMIN_USERNAME: 'admin',
    SEED_ADMIN_PASSWORD: 'StrongAdminPassword!99',
  };

  it('requires all AgentVersion variables together', async () => {
    await expect(seedDatabase(mockPrisma(), { ...baseEnv, SEED_AGENT_VERSION: '2.0.0' })).rejects.toThrow(
      /SEED_AGENT_DOWNLOAD_URL.*SEED_AGENT_SHA256/i,
    );
  });

  it('upserts a normalized Windows AgentVersion with required status', async () => {
    const calls: unknown[] = [];
    const prisma = mockPrisma() as unknown as { agentVersion: { upsert: (args: unknown) => Promise<unknown> } };
    prisma.agentVersion.upsert = async (args) => { calls.push(args); return args; };
    await seedDatabase(prisma as unknown as PrismaClient, {
      ...baseEnv,
      SEED_AGENT_VERSION: '2.0.0',
      SEED_AGENT_DOWNLOAD_URL: ' https://example.test/mango.exe ',
      SEED_AGENT_SHA256: 'A'.repeat(64),
      SEED_AGENT_REQUIRED: '1',
    });
    expect(calls[0]).toEqual(expect.objectContaining({
      where: { version_platform: { version: '2.0.0', platform: 'windows-x64' } },
      create: expect.objectContaining({ checksumSha256: 'a'.repeat(64), isMandatory: true }),
      update: expect.objectContaining({ checksumSha256: 'a'.repeat(64), isMandatory: true }),
    }));
  });
});
