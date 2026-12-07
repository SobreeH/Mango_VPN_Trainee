#!/usr/bin/env node
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const portalDir = path.resolve(rootDir, 'Rain/portal');

const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';
const YELLOW = '\x1b[33m';
const CYAN = '\x1b[36m';
const GREEN = '\x1b[32m';

const instances = [
  { role: 'Admin', port: 3000, color: YELLOW },
  { role: 'Staff', port: 3001, color: CYAN },
  { role: 'Customer', port: 3002, color: GREEN },
];

console.log(`${BOLD}============================================================${RESET}`);
console.log(`${BOLD}🥭 MANGO VPN — Launching All 3 Role Portals...${RESET}`);
console.log(`${BOLD}============================================================${RESET}`);
console.log(`  🛡️  Admin Portal    : http://localhost:3000`);
console.log(`  💼  Staff Portal    : http://localhost:3001`);
console.log(`  🌐  Customer Portal : http://localhost:3002`);
console.log(`${BOLD}============================================================${RESET}`);
console.log(`  กด ${BOLD}Ctrl + C${RESET} เพื่อปิดระบบทั้งหมดพร้อมกัน\n`);

const isWindows = process.platform === 'win32';
const npmCmd = isWindows ? 'npm.cmd' : 'npm';

const procs = [];

// Launch Portals on 3000, 3001, 3002
for (const { role, port, color } of instances) {
  const child = spawn(npmCmd, ['run', 'dev', '--', '--port', String(port)], {
    cwd: portalDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: isWindows,
  });
  procs.push(child);

  const prefix = `${color}[${role} :${port}]${RESET} `;

  child.stdout.on('data', (data) => {
    const lines = data.toString().split('\n').filter(Boolean);
    for (const line of lines) {
      if (line.includes('ready in') || line.includes('Local:')) {
        console.log(`${prefix}${line.trim()}`);
      }
    }
  });

  child.stderr.on('data', (data) => {
    const lines = data.toString().split('\n').filter(Boolean);
    for (const line of lines) {
      console.error(`${prefix}${line}`);
    }
  });
}

function cleanup() {
  console.log(`\n${BOLD}Shutting down all role portals...${RESET}`);
  for (const child of procs) {
    try {
      if (isWindows && child.pid) {
        spawn('taskkill', ['/pid', String(child.pid), '/f', '/t'], { stdio: 'ignore' });
      } else {
        child.kill('SIGINT');
      }
    } catch {
      // ignore
    }
  }
  process.exit(0);
}

process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);
