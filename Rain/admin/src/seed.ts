import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { GatewayIpamMode, PrismaClient, RoleName, VpnProviderType } from '@prisma/client';
import bcrypt from 'bcryptjs';

function loadEnvFileIfPresent(filePath: string): void {
  if (!fs.existsSync(filePath)) return;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const line = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    if (!key || process.env[key] !== undefined) continue;
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

const MIN_ADMIN_PASSWORD_LENGTH = 12;
const BCRYPT_ROUNDS = 10;

const DEFAULT_ROLES: Array<{ name: RoleName; description: string }> = [
  { name: RoleName.ADMIN, description: 'Full administrative access to MANGO VPN' },
  { name: RoleName.STAFF, description: 'Staff VPN access to internal resources' },
  { name: RoleName.CUSTOMER, description: 'Restricted customer VPN access' },
];

export interface SeedResult {
  roles: RoleName[];
  adminUsername: string;
}

/**
 * Seeds the baseline RBAC roles (ADMIN, STAFF, CUSTOMER) and an initial ADMIN user
 * using credentials supplied via environment variables.
 */
export async function seedDatabase(
  prisma: PrismaClient,
  env: NodeJS.ProcessEnv = process.env,
): Promise<SeedResult> {
  const username = env.SEED_ADMIN_USERNAME?.trim();
  if (!username) {
    throw new Error('Missing required environment variable: SEED_ADMIN_USERNAME');
  }

  const password = env.SEED_ADMIN_PASSWORD?.trim();
  if (!password) {
    throw new Error('Missing required environment variable: SEED_ADMIN_PASSWORD');
  }
  if (password.length < MIN_ADMIN_PASSWORD_LENGTH) {
    throw new Error(
      `Environment variable SEED_ADMIN_PASSWORD must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters long`,
    );
  }

  const email = env.SEED_ADMIN_EMAIL?.trim() || `${username}@mangovpn.local`;

  const roleRecords = await Promise.all(
    DEFAULT_ROLES.map((role) =>
      prisma.role.upsert({
        where: { name: role.name },
        update: { description: role.description },
        create: { name: role.name, description: role.description },
      }),
    ),
  );

  const adminRole = roleRecords.find((r) => r.name === RoleName.ADMIN);
  if (!adminRole) {
    throw new Error('Failed to provision ADMIN role');
  }

  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  await prisma.user.upsert({
    where: { username },
    update: {
      email,
      passwordHash,
      roleId: adminRole.id,
      isActive: true,
    },
    create: {
      username,
      email,
      passwordHash,
      roleId: adminRole.id,
      isActive: true,
    },
  });

  await prisma.vpnGateway.upsert({
    where: { name: 'Primary WireGuard Gateway' },
    update: {},
    create: {
      name: 'Primary WireGuard Gateway',
      providerType: VpnProviderType.WIREGUARD,
      endpoint: env.WG_SERVER_ENDPOINT?.trim() || '127.0.0.1:51820',
      subnetCidr: env.WG_GATEWAY_SUBNET?.trim() || '10.13.13.0/24',
      ipamMode: GatewayIpamMode.API_MANAGED,
      dns: (env.WG_DNS ?? '1.1.1.1')
        .split(',')
        .map((d) => d.trim())
        .filter(Boolean),
      allowedRoles: [RoleName.ADMIN, RoleName.STAFF, RoleName.CUSTOMER],
      isDefault: true,
      isEnabled: true,
    },
  });

  const agentVersion = env.SEED_AGENT_VERSION?.trim() ?? '';
  const agentDownloadUrl = env.SEED_AGENT_DOWNLOAD_URL?.trim() ?? '';
  const agentSha256 = env.SEED_AGENT_SHA256?.trim() ?? '';
  const agentSeedValues = [agentVersion, agentDownloadUrl, agentSha256];
  if (agentSeedValues.some(Boolean)) {
    const missing = [
      ['SEED_AGENT_VERSION', agentVersion],
      ['SEED_AGENT_DOWNLOAD_URL', agentDownloadUrl],
      ['SEED_AGENT_SHA256', agentSha256],
    ].filter(([, value]) => !value).map(([name]) => name);
    if (missing.length > 0) {
      throw new Error(
        `SEED_AGENT_VERSION, SEED_AGENT_DOWNLOAD_URL, and SEED_AGENT_SHA256 are required together; missing: ${missing.join(', ')}`,
      );
    }
    if (!/^\d+\.\d+\.\d+$/.test(agentVersion)) {
      throw new Error('SEED_AGENT_VERSION must use X.Y.Z semver');
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(agentDownloadUrl);
    } catch {
      throw new Error('SEED_AGENT_DOWNLOAD_URL must be a valid http: or https: URL');
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error('SEED_AGENT_DOWNLOAD_URL must be a valid http: or https: URL');
    }
    if (!/^[0-9a-fA-F]{64}$/.test(agentSha256)) {
      throw new Error('SEED_AGENT_SHA256 must be a 64-hex SHA-256 checksum');
    }
    const platform = env.SEED_AGENT_PLATFORM?.trim() || 'windows-x64';
    const isRequired = ['true', '1'].includes((env.SEED_AGENT_REQUIRED ?? '').trim().toLowerCase());
    await prisma.agentVersion.upsert({
      where: { version_platform: { version: agentVersion, platform } },
      update: {
        downloadUrl: agentDownloadUrl,
        checksumSha256: agentSha256.toLowerCase(),
        isActive: true,
        isMandatory: isRequired,
      },
      create: {
        version: agentVersion,
        platform,
        downloadUrl: agentDownloadUrl,
        checksumSha256: agentSha256.toLowerCase(),
        isActive: true,
        isMandatory: isRequired,
      },
    });
  }

  return {
    roles: roleRecords.map((r) => r.name),
    adminUsername: username,
  };
}

async function main() {
  loadEnvFileIfPresent(path.resolve(process.cwd(), '.env'));
  loadEnvFileIfPresent(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../.env'),
  );
  const prisma = new PrismaClient();
  try {
    const result = await seedDatabase(prisma, process.env);
    console.log(
      `Seeded roles [${result.roles.join(', ')}] and ADMIN user "${result.adminUsername}".`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

const isEntrypoint =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  main().catch((err) => {
    console.error('Database seed failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
