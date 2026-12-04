#!/usr/bin/env node
/**
 * Cross-platform `.env` initializer for MANGO VPN v2 (Headscale-backed).
 * Runs identically on Linux, macOS, and Windows with zero external dependencies.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_TEMPLATE = path.join(ROOT, '.env.example');
const DEFAULT_OUTPUT = path.join(ROOT, '.env');

const USAGE = `Usage: node scripts/init-env.mjs [options]

Creates or updates .env from .env.example with fresh cryptographic secrets and
Headscale v2 defaults (UTF-8 without BOM).

Options:
  --force            Overwrite an existing .env file with newly generated secrets
  --output <path>    Target env file path (default: .env at repository root)
  -h, --help         Show this help message`;

function parseArgs(argv) {
  const options = {
    force: false,
    output: DEFAULT_OUTPUT,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      options.help = true;
    } else if (arg === '--force') {
      options.force = true;
    } else if (arg === '--output' || arg.startsWith('--output=')) {
      const value = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : argv[++i];
      if (!value) {
        throw new Error('--output requires a file path.');
      }
      options.output = path.resolve(process.cwd(), value);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

function getEnvValue(text, key) {
  const match = text.match(new RegExp(`^${key}=(.*)$`, 'm'));
  return match ? match[1].trim() : '';
}

function setEnvValue(text, key, value) {
  const lineRegex = new RegExp(`^${key}=.*$`, 'm');
  const nextLine = `${key}=${value}`;
  if (lineRegex.test(text)) {
    return text.replace(lineRegex, () => nextLine);
  }
  const suffix = text.endsWith('\n') || text === '' ? '' : '\n';
  return `${text}${suffix}${nextLine}\n`;
}

function writeUtf8NoBom(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content.replace(/^\uFEFF/, ''), { encoding: 'utf8', mode: 0o600 });
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }

  if (options.help) {
    console.log(USAGE);
    return;
  }

  if (!fs.existsSync(DEFAULT_TEMPLATE)) {
    console.error(`Template file not found: ${DEFAULT_TEMPLATE}`);
    process.exitCode = 1;
    return;
  }

  const targetPath = options.output;
  const displayPath = path.relative(ROOT, targetPath) || '.env';
  const exists = fs.existsSync(targetPath);

  if (exists && !options.force) {
    const existing = fs.readFileSync(targetPath, 'utf8');
    console.log(`${displayPath} already exists; leaving it unchanged (pass --force to regenerate).`);
    if (getEnvValue(existing, 'HEADSCALE_API_KEY') === '') {
      console.log(
        'Hint: HEADSCALE_API_KEY is unset. After running `docker compose up -d headscale`, generate one with:',
      );
      console.log('  docker exec mango-headscale headscale apikeys create');
    }
    return;
  }

  let content = fs.readFileSync(DEFAULT_TEMPLATE, 'utf8');
  const pgUser = getEnvValue(content, 'POSTGRES_USER') || 'mango';
  const pgDb = getEnvValue(content, 'POSTGRES_DB') || 'mangovpn';
  const pgPort = getEnvValue(content, 'POSTGRES_PORT') || '15432';

  const dbPassword = crypto.randomBytes(24).toString('base64url');
  const jwtSecret = crypto.randomBytes(32).toString('base64');
  const refreshSecret = crypto.randomBytes(32).toString('base64');
  const totpKey = crypto.randomBytes(32).toString('hex');

  content = setEnvValue(content, 'POSTGRES_USER', pgUser);
  content = setEnvValue(content, 'POSTGRES_PASSWORD', dbPassword);
  content = setEnvValue(content, 'POSTGRES_DB', pgDb);
  content = setEnvValue(
    content,
    'DATABASE_URL',
    `postgresql://${pgUser}:${dbPassword}@localhost:${pgPort}/${pgDb}?schema=public`,
  );
  content = setEnvValue(content, 'JWT_SECRET', jwtSecret);
  content = setEnvValue(content, 'REFRESH_SECRET', refreshSecret);
  content = setEnvValue(content, 'TOTP_ENCRYPTION_KEY', totpKey);

  // Ensure Headscale v2 and UserDirectoryAdapter defaults are initialized cleanly.
  content = setEnvValue(content, 'HEADSCALE_PORT', getEnvValue(content, 'HEADSCALE_PORT') || '8080');
  content = setEnvValue(content, 'HEADSCALE_URL', getEnvValue(content, 'HEADSCALE_URL') || 'http://127.0.0.1:8080');
  content = setEnvValue(
    content,
    'HEADSCALE_PUBLIC_URL',
    getEnvValue(content, 'HEADSCALE_PUBLIC_URL') || 'http://localhost:8080',
  );
  content = setEnvValue(
    content,
    'AUTH_DIRECTORY_MODE',
    getEnvValue(content, 'AUTH_DIRECTORY_MODE') || 'local_prisma',
  );
  if (!/^HEADSCALE_API_KEY=/m.test(content)) {
    content = setEnvValue(content, 'HEADSCALE_API_KEY', '');
  }

  writeUtf8NoBom(targetPath, content);
  console.log(`Created ${displayPath} with fresh random secrets and Headscale v2 defaults (UTF-8 without BOM).`);
  if (getEnvValue(content, 'HEADSCALE_API_KEY') === '') {
    console.log(
      'Next: start Headscale (`docker compose up -d headscale`) and mint HEADSCALE_API_KEY with:',
    );
    console.log('  docker exec mango-headscale headscale apikeys create');
  }
  console.log('Keep this file private and never commit it to git.');
}

main();
