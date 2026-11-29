import type { GitHubApi } from "../../src/ports/github-api.ts";
import type { NpmPackage, NpmRegistry } from "../../src/ports/npm-registry.ts";

/**
 * Fake npm registry. Throws on unexpected lookups so a test that misses a
 * fixture fails loudly instead of treating it as "package not found".
 */
export function fakeNpm(packages: Record<string, NpmPackage | null>): NpmRegistry {
  return {
    async getPackage(name) {
      if (!(name in packages)) throw new Error(`unexpected npm lookup: ${name}`);
      return packages[name]!;
    },
  };
}

export function fakeGithub(opts: {
  packageJsonNames?: Record<string, string | null>;
  versionSources?: Record<string, string[] | null>;
}): GitHubApi {
  return {
    async getPackageJsonName(repo) {
      return opts.packageJsonNames?.[repo] ?? null;
    },
    async listVersionSources(repo) {
      const sources = opts.versionSources?.[repo];
      return sources === undefined ? null : sources; // undefined = repo gone
    },
  };
}


export const noPackages = {
  async findGoModule(): Promise<string | null> { throw new Error("Unexpected Go package lookup"); },
  async listVersions(): Promise<string[]> {
    throw new Error("Unexpected registry lookup");
  },
};
