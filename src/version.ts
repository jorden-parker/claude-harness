export const ATTRIBUTION_FALSE_MIN_VERSION = "2.1.281";

export function parseVersion(text: string): number[] | undefined {
  const match = text.match(/(\d+)\.(\d+)\.(\d+)/);
  return match ? match.slice(1, 4).map(Number) : undefined;
}

export function isAtLeast(version: number[], minimum: string): boolean {
  const floor = parseVersion(minimum)!;
  for (let index = 0; index < 3; index++) {
    if (version[index] !== floor[index]) return version[index] > floor[index];
  }
  return true;
}

export function attributionOffValue(claudeVersion: string | undefined): unknown {
  const version = claudeVersion ? parseVersion(claudeVersion) : undefined;
  if (version && isAtLeast(version, ATTRIBUTION_FALSE_MIN_VERSION)) return false;
  return { commit: "", pr: "", sessionUrl: false };
}
