#!/usr/bin/env node
/**
 * Automated guardrail scanner for MANGO VPN.
 * Blocks common AI-introduced security regressions (hardcoded secret fallbacks,
 * production MOCK_* fallbacks, SYS_MODULE, and unsafe dev database configuration).
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const TARGET_DIRS = ['Rain', 'Sobree', 'packages'];
const IGNORE_DIRS = new Set(['node_modules', 'dist', 'build', '.git', 'coverage']);

const SECRET_FALLBACK_RE =
  /(JWT_SECRET|REFRESH_SECRET|TOTP_ENCRYPTION_KEY|DAEMON_SHARED_SECRET|HEADSCALE_API_KEY)\s*(\|\||\?\?)\s*['"`]/;

const failures = [];

function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (/\.(ts|tsx|js|jsx|mjs|go|yml|yaml)$/.test(entry.name)) {
      scanFile(full);
    }
  }
}

function scanFile(filePath) {
  const rel = path.relative(ROOT, filePath).replaceAll('\\', '/');
  const isTest = /\.(test|spec)\.|_test\.go$/.test(rel);
  if (isTest) return;

  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split(/\r?\n/);

  lines.forEach((line, idx) => {
    const lineNo = idx + 1;

    // 1. Hardcoded secret fallbacks
    if (SECRET_FALLBACK_RE.test(line)) {
      failures.push(`${rel}:${lineNo} — hardcoded secret fallback is forbidden`);
    }

    // 2. Production MOCK_* fallbacks in Rain/portal or Rain/admin
    if (rel.startsWith('Rain/') && /\bMOCK_(USERS|DEVICES|POLICIES|SESSIONS|LOGS)\b/.test(line)) {
      failures.push(`${rel}:${lineNo} — MOCK_* fallback data is forbidden in production UI/admin`);
    }
  });
}

for (const dir of TARGET_DIRS) {
  walk(path.join(ROOT, dir));
}

// 3. Docker-free dev tooling (scripts/ is outside TARGET_DIRS, so scan explicitly)
for (const rel of ['scripts/dev-db.mjs']) {
  const file = path.join(ROOT, rel);
  if (fs.existsSync(file)) {
    const content = fs.readFileSync(file, 'utf8');
    content.split(/\r?\n/).forEach((line, index) => {
      if (SECRET_FALLBACK_RE.test(line)) {
        failures.push(`${rel}:${index + 1} — hardcoded secret fallback is forbidden`);
      }
      if (/POSTGRES_PASSWORD\s*(\|\||\?\?)\s*['"`]/.test(line)) {
        failures.push(`${rel}:${index + 1} — hardcoded database password fallback is forbidden`);
      }
    });
  }
}

// 4. Compose files: SYS_MODULE and hardcoded secret fallbacks
const COMPOSE_FILES = [
  'docker-compose.yml',
  'deploy/cloud-vm/docker-compose.cloud.yml',
  'deploy/cloud-vm/docker-compose.cloud-targets.yml',
];
for (const rel of COMPOSE_FILES) {
  const composePath = path.join(ROOT, rel);
  if (!fs.existsSync(composePath)) continue;
  const compose = fs.readFileSync(composePath, 'utf8');
  if (/\bSYS_MODULE\b/.test(compose)) {
    failures.push(`${rel} — SYS_MODULE capability is forbidden`);
  }
  compose.split(/\r?\n/).forEach((line, index) => {
    if (SECRET_FALLBACK_RE.test(line)) {
      failures.push(`${rel}:${index + 1} — hardcoded secret fallback is forbidden`);
    }
    if (/POSTGRES_PASSWORD\s*(\|\||\?\?)\s*['"`]/.test(line)) {
      failures.push(`${rel}:${index + 1} — hardcoded database password fallback is forbidden`);
    }
    if (
      /\$\{(JWT_SECRET|REFRESH_SECRET|TOTP_ENCRYPTION_KEY|DAEMON_SHARED_SECRET|HEADSCALE_API_KEY|POSTGRES_PASSWORD):-[^}]+\}/.test(
        line,
      )
    ) {
      failures.push(`${rel}:${index + 1} — hardcoded secret default value in compose is forbidden`);
    }
  });
}

if (failures.length > 0) {
  console.error('❌ Guardrail check failed:\n' + failures.map((f) => `  - ${f}`).join('\n'));
  process.exit(1);
}

console.log('✅ Guardrail check passed (0 violations).');
