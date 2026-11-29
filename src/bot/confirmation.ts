import { isPackageSource, parseVersion, registryVersion, type Level, type LibraryId } from "../domain/library.ts";

export function releaseExamples(library: LibraryId, baseline: string, level: Level): string {
  const version = isPackageSource(library.source) ? registryVersion(baseline, library.source) : parseVersion(baseline);
  const levels = { major: "major", minor: "minor and major", patch: "patch, minor and major" };
  const threshold = `I'll report ${levels[level]} releases`;
  if (!version) return threshold + ".";
  const { major, minor, patch } = version;
  const prefix = version.epoch ? version.epoch + "!" : baseline.startsWith("v") ? "v" : "";
  const examples = [];
  if (level === "patch") examples.push(`${prefix}${major}.${minor}.${patch + 1}`);
  if (level !== "major") examples.push(`${prefix}${major}.${minor + 1}.0`);
  examples.push(`${prefix}${major + 1}.0.0`);
  const note = library.source === "go" ? " A new /vN module path needs its own subscription." : "";
  return `${threshold}, for example ${examples.join(" or ")}.${note}`;
}
