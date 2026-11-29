import {
  compareVersions,
  isPackageSource,
  registryVersion,
  type Source,
  latestStableRelease,
  parseVersion,
  type Level,
  type Version,
} from "./library.ts";

const LEVEL_RANK: Record<Level, number> = { patch: 0, minor: 1, major: 2 };

export type ReleaseWindow =
  | { matched: true; latestInWindow: string; crossingLevel: Level }
  | { matched: false; latestInWindow: string | null; crossingLevel?: never };

/** Which level a release crosses relative to the baseline. */
function crossingOf(base: Version, release: Version): Level {
  if (release.epoch !== base.epoch || release.major !== base.major) return "major";
  if (release.minor !== base.minor) return "minor";
  return "patch";
}

/**
 * Scan unordered release strings for everything strictly newer than the
 * baseline (prereleases excluded). A release matches when its crossing level
 * is at least the threshold; the reported level is the highest crossing in
 * the window, so a major buried under later patches still surfaces as major.
 * An unparseable baseline treats every stable release as a major crossing.
 */
export function scanReleases(
  baseline: string,
  releases: readonly string[],
  threshold: Level,
  source: Source = "github",
): ReleaseWindow {
  const base = isPackageSource(source) ? registryVersion(baseline, source) : parseVersion(baseline);
  const latest = latestStableRelease(releases, source);
  if (latest && (!base || compareVersions(latest.version, base) > 0)) {
    // Relative to a fixed baseline, the greatest version also has the highest crossing level.
    const crossingLevel = base ? crossingOf(base, latest.version) : "major";
    if (LEVEL_RANK[crossingLevel] >= LEVEL_RANK[threshold]) {
      return { matched: true, latestInWindow: latest.raw, crossingLevel };
    }
    return { matched: false, latestInWindow: latest.raw };
  }
  return { matched: false, latestInWindow: null };
}
