export type Level = "major" | "minor" | "patch";

export const LEVELS: readonly Level[] = ["major", "minor", "patch"] as const;

export function isLevel(value: string): value is Level {
  return (LEVELS as readonly string[]).includes(value);
}

const PACKAGE_SOURCES = ["pypi", "go", "cargo", "maven"] as const;
export type PackageSource = (typeof PACKAGE_SOURCES)[number];
export interface RegistryPackage {
  source: PackageSource;
  id: string;
}

export type Source = "npm" | "github" | PackageSource;

export function isPackageSource(value: string): value is PackageSource {
  return PACKAGE_SOURCES.some((source) => source === value);
}

export type LibraryId =
  | { source: "npm"; id: string }
  | { source: "github"; id: string }
  | RegistryPackage;

export function sameLibrary(a: LibraryId, b: LibraryId): boolean {
  return a.source === b.source && a.id === b.id;
}

export interface Version {
  major: number;
  minor: number;
  patch: number;
  epoch?: number;
  tail?: number[];
  post?: number;
}

/**
 * Parse a version out of a raw version string or git tag. Accepts plain
 * semver (`19.2.0`), `v` prefixes (`v19.2.0`), and tool prefixes (`bun-v1.2.0`).
 * Returns null when no stable x.y.z triple is embedded.
 */
export function parseVersion(raw: string): Version | null {
  // Anchor the tail so `1.2.3.4` doesn't parse as `1.2.3`; allow a prerelease
  // suffix (`-rc.1`) after the triple.
  const match = raw.match(/^(?:.*[^0-9A-Za-z.])?v?(\d+)\.(\d+)\.(\d+)(?:-.+)?$/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

/** A prerelease is any version with a hyphen after the x.y.z triple (`19.2.0-rc.1`). */
export function isPrerelease(raw: string): boolean {
  const match = raw.match(/(?:^|[^0-9A-Za-z.])v?\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)/);
  return match !== null;
}

const stablePatterns: Record<PackageSource, RegExp> = {
  pypi: /^v?(?:(?<epoch>\d+)!)?(?<release>\d+(?:\.\d+)*)(?:\.post(?<post>\d+))?$/i,
  maven: /^(?<release>\d+(?:\.\d+)*)(?:[.-](?:final|release|ga|jre|android))?$/i,
  go: /^v(?<release>\d+\.\d+\.\d+)(?:\+incompatible)?$/,
  cargo: /^(?<release>\d+\.\d+\.\d+)(?:\+[0-9A-Za-z.-]+)?$/,
};

/** Parse stable registry versions, retaining the publisher's spelling separately for links. */
export function registryVersion(raw: string, source: PackageSource): Version | null {
  const groups = raw.match(stablePatterns[source])?.groups;
  if (!groups?.release) return null;
  const parts = groups.release.split(".").map(Number);
  const epoch = Number(groups.epoch ?? 0);
  const post = Number(groups.post ?? -1);
  if (![epoch, post, ...parts].every(Number.isSafeInteger)) return null;
  const [major = 0, minor = 0, patch = 0, ...tail] = parts;
  return { major, minor, patch, tail, epoch, post };
}

export function compareVersions(a: Version, b: Version): number {
  if ((a.epoch ?? 0) !== (b.epoch ?? 0)) return (a.epoch ?? 0) - (b.epoch ?? 0);
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  const patchDifference = a.patch - b.patch;
  if (patchDifference !== 0) return patchDifference;
  for (let i = 0; i < Math.max(a.tail?.length ?? 0, b.tail?.length ?? 0); i++) {
    const delta = (a.tail?.[i] ?? 0) - (b.tail?.[i] ?? 0);
    if (delta) return delta;
  }
  return (a.post ?? -1) - (b.post ?? -1);
}

/** Keep the original tag for display and the parsed version for comparisons. */
interface StableRelease {
  raw: string;
  version: Version;
}

export function latestStableRelease(versions: readonly string[], source: Source = "github"): StableRelease | null {
  let best: StableRelease | null = null;
  for (const raw of versions) {
    const version = stableVersion(raw, source);
    if (version && (!best || compareVersions(version, best.version) > 0)) {
      best = { raw, version };
    }
  }
  return best;
}

export function latestStableVersion(versions: readonly string[]): string | null {
  return latestStableRelease(versions)?.raw ?? null;
}

function stableVersion(raw: string, source: Source): Version | null {
  if (isPackageSource(source)) return registryVersion(raw, source);
  return isPrerelease(raw) ? null : parseVersion(raw);
}
