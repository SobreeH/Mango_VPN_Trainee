import type { AgentVersionDto } from '@mango/shared';

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

export function compareSemver(a: string, b: string): number | null {
  const left = SEMVER.exec(a);
  const right = SEMVER.exec(b);
  if (!left || !right) return null;
  for (let index = 1; index <= 3; index += 1) {
    const difference = Number(left[index]) - Number(right[index]);
    if (difference !== 0) return difference < 0 ? -1 : 1;
  }
  return 0;
}

function newest(first: AgentVersionDto, second: AgentVersionDto): AgentVersionDto {
  const comparison = compareSemver(first.version, second.version);
  if (comparison === null || comparison === 0) {
    return new Date(first.releasedAt).getTime() >= new Date(second.releasedAt).getTime() ? first : second;
  }
  return comparison > 0 ? first : second;
}

function highest(versions: AgentVersionDto[]): AgentVersionDto | null {
  return versions.reduce<AgentVersionDto | null>((best, version) => best ? newest(best, version) : version, null);
}

export function getWindowsInstallers(versions: AgentVersionDto[]): AgentVersionDto[] {
  return versions
    .filter((version) => version.isActive && (
      version.platform.toLowerCase() === 'windows-x64' || /\.exe(?:$|\?)/i.test(version.downloadUrl)
    ))
    .sort((a, b) => {
      const comparison = compareSemver(b.version, a.version);
      return comparison === null || comparison === 0
        ? new Date(b.releasedAt).getTime() - new Date(a.releasedAt).getTime()
        : comparison;
    });
}

export type AgentUpdateEvaluation = {
  kind: 'up-to-date' | 'optional' | 'required';
  latest: AgentVersionDto | null;
  requiredVersion: AgentVersionDto | null;
};

export function evaluateAgentUpdate(
  currentVersion: string,
  agentPlatform: string | undefined,
  versions: AgentVersionDto[],
): AgentUpdateEvaluation {
  const targetPlatform = (agentPlatform || 'windows-x64').trim().toLowerCase();
  const activeForPlatform = versions.filter((version) => version.isActive && version.platform.toLowerCase() === targetPlatform);
  if (targetPlatform.startsWith('linux') && activeForPlatform.length === 0) {
    return { kind: 'up-to-date', latest: null, requiredVersion: null };
  }
  const latestActive = highest(activeForPlatform);
  const highestRequired = highest(activeForPlatform.filter((version) => version.isRequired));
  if (highestRequired && compareSemver(currentVersion, highestRequired.version) === -1) {
    return { kind: 'required', latest: latestActive ?? highestRequired, requiredVersion: highestRequired };
  }
  if (latestActive && compareSemver(currentVersion, latestActive.version) === -1) {
    return { kind: 'optional', latest: latestActive, requiredVersion: null };
  }
  return { kind: 'up-to-date', latest: latestActive, requiredVersion: null };
}
