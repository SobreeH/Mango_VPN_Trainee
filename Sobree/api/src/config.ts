import type { AuthDirectoryMode } from '@mango/shared';

export interface ApiConfig {
  nodeEnv: string;
  port: number;
  databaseUrl: string;
  jwtSecret: string;
  refreshSecret: string;
  totpEncryptionKey: string;
  headscaleUrl: string;
  headscalePublicUrl: string;
  headscaleApiKey: string;
  authDirectoryMode: AuthDirectoryMode;
  companyDbUrl?: string;
  corsOrigin: string | string[] | boolean;
}

const MIN_SECRET_LENGTH = 32;
const HEX_64_REGEX = /^[0-9a-fA-F]{64}$/;
const VALID_DIRECTORY_MODES: readonly AuthDirectoryMode[] = ['local_prisma', 'external_db'];

function requireNonEmpty(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

function requireStrongSecret(env: NodeJS.ProcessEnv, key: string): string {
  const value = requireNonEmpty(env, key);
  if (value.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `Environment variable ${key} must be at least ${MIN_SECRET_LENGTH} characters long`,
    );
  }
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const databaseUrl = requireNonEmpty(env, 'DATABASE_URL');
  const jwtSecret = requireStrongSecret(env, 'JWT_SECRET');
  const refreshSecret = requireStrongSecret(env, 'REFRESH_SECRET');
  const headscaleApiKey = requireNonEmpty(env, 'HEADSCALE_API_KEY');

  const totpEncryptionKey = requireNonEmpty(env, 'TOTP_ENCRYPTION_KEY');
  if (!HEX_64_REGEX.test(totpEncryptionKey)) {
    throw new Error(
      'Environment variable TOTP_ENCRYPTION_KEY must be a 64-character hex string (32 bytes)',
    );
  }

  const parsedPort = Number(env.PORT ?? '4000');
  if (!Number.isInteger(parsedPort) || parsedPort <= 0 || parsedPort > 65535) {
    throw new Error('Environment variable PORT must be a valid TCP port (1-65535)');
  }

  const rawDirMode = (env.AUTH_DIRECTORY_MODE?.trim() || 'local_prisma') as AuthDirectoryMode;
  if (!VALID_DIRECTORY_MODES.includes(rawDirMode)) {
    throw new Error(
      `Environment variable AUTH_DIRECTORY_MODE must be one of: ${VALID_DIRECTORY_MODES.join(', ')}`,
    );
  }

  const companyDbUrl = env.COMPANY_DB_URL?.trim() || undefined;
  if (rawDirMode === 'external_db' && !companyDbUrl) {
    throw new Error(
      'Environment variable COMPANY_DB_URL is required when AUTH_DIRECTORY_MODE=external_db',
    );
  }

  const headscaleUrl = (env.HEADSCALE_URL?.trim() || 'http://127.0.0.1:8080').replace(/\/+$/, '');
  const headscalePublicUrl = (env.HEADSCALE_PUBLIC_URL?.trim() || headscaleUrl).replace(/\/+$/, '');

  return {
    nodeEnv: env.NODE_ENV ?? 'development',
    port: parsedPort,
    databaseUrl,
    jwtSecret,
    refreshSecret,
    totpEncryptionKey,
    headscaleUrl,
    headscalePublicUrl,
    headscaleApiKey,
    authDirectoryMode: rawDirMode,
    companyDbUrl,
    corsOrigin: (() => {
      const devOrigins = [
        'http://localhost:3000',
        'http://localhost:3001',
        'http://localhost:3002',
        'http://127.0.0.1:3000',
        'http://127.0.0.1:3001',
        'http://127.0.0.1:3002',
      ];
      if (!env.CORS_ORIGIN) {
        return devOrigins;
      }
      const parsed = env.CORS_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean);
      if (env.NODE_ENV === 'production') {
        const first = parsed[0];
        return parsed.length === 1 && first ? first : parsed;
      }
      return Array.from(new Set([...parsed, ...devOrigins]));
    })(),
  };
}
