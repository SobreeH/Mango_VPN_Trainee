import { describe, expect, it } from 'vitest';
import { compareSemver, evaluateAgentUpdate, getWindowsInstallers } from './agentVersion';
import type { AgentVersionDto } from '@mango/shared';

const version = (overrides: Partial<AgentVersionDto> = {}): AgentVersionDto => ({
  id: 'v', version: '1.0.0', platform: 'windows-x64', downloadUrl: 'https://example.test/a.exe',
  sha256Checksum: 'a'.repeat(64), isActive: true, isRequired: false, releasedAt: '2026-01-01T00:00:00Z', ...overrides,
});

describe('agent version helpers', () => {
  it.each([['1.2.3', '1.2.4', -1], ['2.0.0', '1.9.9', 1], ['1.0.0', '1.0.0', 0] as const])(
    'compares strict semver', (a, b, expected) => expect(compareSemver(a, b)).toBe(expected),
  );
  it('returns null for malformed semver', () => {
    expect(compareSemver('v1.0.0', '1.0.0')).toBeNull();
    expect(compareSemver('1.0', '1.0.0')).toBeNull();
  });
  it('filters active Windows installers and sorts by version then release date', () => {
    const result = getWindowsInstallers([
      version({ id: 'old', version: '1.9.0' }), version({ id: 'new', version: '2.0.0' }),
      version({ id: 'exe', platform: 'linux-x64', version: '3.0.0' }), version({ id: 'off', isActive: false, version: '9.0.0' }),
    ]);
    expect(result.map((item) => item.id)).toEqual(['exe', 'new', 'old']);
  });
  it('evaluates optional and required updates for the target platform', () => {
    const latest = version({ id: 'latest', version: '2.0.0', downloadUrl: 'https://example.test/2.exe' });
    const required = version({ id: 'required', version: '1.5.0', isRequired: true });
    expect(evaluateAgentUpdate('1.0.0', undefined, [latest, required])).toEqual({ kind: 'required', latest, requiredVersion: required });
    expect(evaluateAgentUpdate('1.0.0', 'windows-x64', [latest])).toMatchObject({ kind: 'optional', latest });
    expect(evaluateAgentUpdate('2.0.0', 'windows-x64', [latest])).toMatchObject({ kind: 'up-to-date', latest });
  });
  it('does not block Linux when no Linux release exists', () => {
    expect(evaluateAgentUpdate('1.0.0', ' linux-x64 ', [version({ isRequired: true })])).toEqual({ kind: 'up-to-date', latest: null, requiredVersion: null });
  });
});
