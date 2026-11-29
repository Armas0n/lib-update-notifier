import { describe, expect, test } from "bun:test";

import {
  compareVersions,
  isPrerelease,
  latestStableVersion,
  parseVersion,
} from "../src/domain/library.ts";

describe("parseVersion", () => {
  test.each([
    ["19.2.0", { major: 19, minor: 2, patch: 0 }],
    ["v1.2.3", { major: 1, minor: 2, patch: 3 }],
    ["bun-v1.2.10", { major: 1, minor: 2, patch: 10 }],
    ["release-2.0.0", { major: 2, minor: 0, patch: 0 }],
  ])("%s -> %p", (raw, expected) => {
    expect(parseVersion(raw)).toEqual(expected);
  });

  test.each(["not-a-version", "1.2", "latest", "v1.2.3.4"])("%s -> null", (raw) => {
    expect(parseVersion(raw)).toBeNull();
  });
});

describe("isPrerelease", () => {
  test.each(["19.2.0-rc.1", "v1.0.0-beta.3", "1.2.3-alpha", "bun-v1.2.3-canary.0"])(
    "%s is prerelease",
    (raw) => expect(isPrerelease(raw)).toBe(true),
  );

  test.each(["19.2.0", "v1.2.3", "bun-v1.2.3"])("%s is stable", (raw) =>
    expect(isPrerelease(raw)).toBe(false),
  );
});

describe("latestStableVersion", () => {
  test("picks highest stable, ignoring prereleases and unparseable tags", () => {
    const versions = [
      "19.0.0",
      "19.1.0-rc.1",
      "19.1.0",
      "19.2.0-canary.3",
      "19.2.0",
      "nightly",
    ];
    expect(latestStableVersion(versions)).toBe("19.2.0");
  });

  test("returns null when nothing stable exists", () => {
    expect(latestStableVersion(["1.0.0-alpha", "next"])).toBeNull();
  });

  test("handles major rollover correctly", () => {
    expect(latestStableVersion(["2.10.0", "2.9.9", "10.0.0"])).toBe("10.0.0");
  });
});

describe("compareVersions", () => {
  test("orders across all three segments", () => {
    const low = { major: 1, minor: 2, patch: 3 };
    expect(compareVersions(low, { major: 2, minor: 0, patch: 0 })).toBeLessThan(0);
    expect(compareVersions(low, { major: 1, minor: 3, patch: 0 })).toBeLessThan(0);
    expect(compareVersions(low, { major: 1, minor: 2, patch: 4 })).toBeLessThan(0);
    expect(compareVersions(low, { ...low })).toBe(0);
  });
});
