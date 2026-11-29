import type { PackageRegistry } from "../ports/package-registry.ts";
import { latestStableRelease, latestStableVersion, type LibraryId } from "../domain/library.ts";
import type { GitHubApi } from "../ports/github-api.ts";
import type { NpmRegistry } from "../ports/npm-registry.ts";

export interface ResolvedLibrary {
  library: LibraryId;
  displayName: string;
  currentVersion: string;
}

export class LibraryNotFoundError extends Error {
  constructor(query: string) {
    super(`Library not found: ${query}`);
  }
}

async function currentNpmVersion(npm: NpmRegistry, name: string): Promise<string | null> {
  const pkg = await npm.getPackage(name);
  if (!pkg) return null;

  // npm's latest dist-tag wins when it's stable; otherwise the highest stable.
  if (pkg.latest && !pkg.latest.includes("-")) return pkg.latest;
  return latestStableVersion(pkg.versions);
}

/**
 * Resolve a user-supplied identity to a trackable library with its current
 * stable version. GitHub repos whose package.json declares an npm name that
 * exists on the registry resolve to that npm package; everything else falls
 * back to GitHub tags/releases. Throws LibraryNotFoundError when nothing
 * versionable is found; rethrows network errors for the caller to handle.
 */
export async function resolveLibrary(
  input: LibraryId,
  deps: { npm: NpmRegistry; github: GitHubApi; packages: PackageRegistry },
): Promise<ResolvedLibrary> {
  if (input.source === "npm") {
    const currentVersion = await currentNpmVersion(deps.npm, input.id);
    if (!currentVersion) throw new LibraryNotFoundError(input.id);
    return { library: input, displayName: input.id, currentVersion };
  }

  if (input.source !== "github") {
    let library = input;
    let versions = await deps.packages.listVersions(library);
    if (input.source === "go" && !versions?.length) {
      const modulePath = await deps.packages.findGoModule(input.id);
      if (modulePath) {
        library = { source: "go", id: modulePath };
        versions = await deps.packages.listVersions(library);
      }
    }
    const latest = latestStableRelease(versions ?? [], input.source);
    if (!latest) throw new LibraryNotFoundError(input.id);
    return { library, displayName: `${library.source}:${library.id}`, currentVersion: latest.raw };
  }

  const npmName = await deps.github.getPackageJsonName(input.id);
  if (npmName) {
    const currentVersion = await currentNpmVersion(deps.npm, npmName);
    if (currentVersion) {
      return { library: { source: "npm", id: npmName }, displayName: npmName, currentVersion };
    }
  }

  const versionSources = await deps.github.listVersionSources(input.id);
  const currentVersion = latestStableVersion(versionSources ?? []);
  if (!currentVersion) throw new LibraryNotFoundError(input.id);
  return { library: input, displayName: input.id, currentVersion };
}
