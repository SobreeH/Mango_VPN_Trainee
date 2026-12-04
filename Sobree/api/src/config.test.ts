import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

const validEnv = (): NodeJS.ProcessEnv => ({
  NODE_ENV: 'test',
  PORT: '4000',
  DATABASE_URL: 'postgresql://mango:mangosecret@localhost:15432/mangovpn_v2_test?schema=public',
  JWT_SECRET: 'a'.repeat(32),
  REFRESH_SECRET: 'b'.repeat(32),
  TOTP_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  HEADSCALE_API_KEY: 'hs-test-api-key',
});

describe('loadConfig (fail-fast environment validation)', () => {
  it('returns validated config when all required environment variables are present and strong', () => {
    const config = loadConfig(validEnv());

    expect(config.port).toBe(4000);
    expect(config.databaseUrl).toContain('postgresql://');
    expect(config.jwtSecret).toHaveLength(32);
    expect(config.refreshSecret).toHaveLength(32);
    expect(config.totpEncryptionKey).toHaveLength(64);
    expect(config.headscaleApiKey).toBe('hs-test-api-key');
    expect(config.headscaleUrl).toBe('http://127.0.0.1:8080');
    expect(config.headscalePublicUrl).toBe('http://127.0.0.1:8080');
    expect(config.authDirectoryMode).toBe('local_prisma');
  });

  it.each([
    'DATABASE_URL',
    'JWT_SECRET',
    'REFRESH_SECRET',
    'TOTP_ENCRYPTION_KEY',
    'HEADSCALE_API_KEY',
  ] as const)('throws when %s is missing', (key) => {
    const env = validEnv();
    delete env[key];

    expect(() => loadConfig(env)).toThrow(key);
  });

  it.each(['JWT_SECRET', 'REFRESH_SECRET'] as const)(
    'throws when %s is weaker than 32 characters',
    (key) => {
      const env = validEnv();
      env[key] = 'too-short';

      expect(() => loadConfig(env)).toThrow(key);
    },
  );

  it('throws when TOTP_ENCRYPTION_KEY is not a 64-char hex string (32 bytes)', () => {
    const env = validEnv();
    env.TOTP_ENCRYPTION_KEY = 'not-a-valid-32-byte-hex-key';

    expect(() => loadConfig(env)).toThrow('TOTP_ENCRYPTION_KEY');
  });

  it('throws when AUTH_DIRECTORY_MODE=external_db without COMPANY_DB_URL', () => {
    const env = validEnv();
    env.AUTH_DIRECTORY_MODE = 'external_db';

    expect(() => loadConfig(env)).toThrow('COMPANY_DB_URL');
  });

  it('accepts AUTH_DIRECTORY_MODE=external_db when COMPANY_DB_URL is set', () => {
    const env = validEnv();
    env.AUTH_DIRECTORY_MODE = 'external_db';
    env.COMPANY_DB_URL = 'postgresql://corp:pass@corp-db:5432/employees';

    const config = loadConfig(env);
    expect(config.authDirectoryMode).toBe('external_db');
    expect(config.companyDbUrl).toBe('postgresql://corp:pass@corp-db:5432/employees');
  });
});
