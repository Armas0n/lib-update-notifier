import { describe, expect, test } from "bun:test";

import { resolveLibrary } from "../src/lib/resolve.ts";
import type { NpmRegistry } from "../src/ports/npm-registry.ts";
import { fakeGithub, fakeNpm, noPackages } from "./helpers/fakes.ts";

function failingNpm(): NpmRegistry {
  return {
    async getPackage() {
      throw new Error("ECONNRESET");
    },
  };
}

describe("resolveLibrary", () => {
  test("npm identity resolves directly from the registry", async () => {
    const npm = fakeNpm({
      react: { versions: ["19.0.0", "19.1.0", "19.2.0-rc.1"], latest: "19.1.0" },
    });
    const result = await resolveLibrary({ source: "npm", id: "react" }, { packages: noPackages, npm, github: fakeGithub({}) });
    expect(result).toEqual({
      library: { source: "npm", id: "react" },
      displayName: "react",
      currentVersion: "19.1.0",
    });
  });

  test("github repo with npm package resolves to the npm package", async () => {
    const npm = fakeNpm({ react: { versions: ["19.1.0"], latest: "19.1.0" } });
    const github = fakeGithub({
      packageJsonNames: { "facebook/react": "react" },
      versionSources: { "facebook/react": ["v19.0.0"] }, // deliberately stale
    });
    const result = await resolveLibrary(
      { source: "github", id: "facebook/react" },
      { packages: noPackages, npm, github },
    );
    expect(result.library).toEqual({ source: "npm", id: "react" });
    expect(result.currentVersion).toBe("19.1.0");
  });

  test("github repo without npm presence falls back to tags", async () => {
    const github = fakeGithub({
      packageJsonNames: { "oven-sh/bun": "bun" },
      versionSources: { "oven-sh/bun": ["bun-v1.1.30", "bun-v1.2.0", "bun-v1.2.1-canary.0"] },
    });
    const npm = fakeNpm({ bun: null }); // "bun" isn't the real npm package here
    const result = await resolveLibrary(
      { source: "github", id: "oven-sh/bun" },
      { packages: noPackages, npm, github },
    );
    expect(result).toEqual({
      library: { source: "github", id: "oven-sh/bun" },
      displayName: "oven-sh/bun",
      currentVersion: "bun-v1.2.0",
    });
  });

  test("github repo with no npm package.json uses tags directly", async () => {
    const github = fakeGithub({ versionSources: { "some/tool": ["v2.3.4", "v2.4.0"] } });
    const result = await resolveLibrary(
      { source: "github", id: "some/tool" },
      { packages: noPackages, npm: fakeNpm({}), github },
    );
    expect(result.currentVersion).toBe("v2.4.0");
  });

  test("npm prerelease-only latest falls back to highest stable", async () => {
    const npm = fakeNpm({
      lib: { versions: ["3.0.0", "3.1.0-beta.1"], latest: "3.1.0-beta.1" },
    });
    const result = await resolveLibrary({ source: "npm", id: "lib" }, { packages: noPackages, npm, github: fakeGithub({}) });
    expect(result.currentVersion).toBe("3.0.0");
  });

  test("unknown npm package throws LibraryNotFoundError", async () => {
    const npm = fakeNpm({ ghost: null });
    await expect(
      resolveLibrary({ source: "npm", id: "ghost" }, { packages: noPackages, npm, github: fakeGithub({}) }),
    ).rejects.toThrow("Library not found");
  });

  test("github repo with nothing versionable throws LibraryNotFoundError", async () => {
    const github = fakeGithub({ packageJsonNames: { "a/b": null }, versionSources: { "a/b": [] } });
    await expect(
      resolveLibrary({ source: "github", id: "a/b" }, { packages: noPackages, npm: fakeNpm({}), github }),
    ).rejects.toThrow("Library not found");
  });

  test("network errors propagate rather than masquerading as not-found", async () => {
    await expect(
      resolveLibrary({ source: "npm", id: "react" }, { packages: noPackages, npm: failingNpm(), github: fakeGithub({}) }),
    ).rejects.toThrow("ECONNRESET");
  });
});
