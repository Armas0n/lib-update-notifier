import { describe, expect, test } from "bun:test";

import { scanReleases } from "../src/domain/scan.ts";

describe("scanReleases", () => {
  test("patch threshold matches every stable release", () => {
    const result = scanReleases("19.1.0", ["19.1.1"], "patch");
    expect(result).toEqual({ matched: true, crossingLevel: "patch", latestInWindow: "19.1.1" });
  });

  test("minor threshold skips a plain patch", () => {
    const result = scanReleases("19.1.0", ["19.1.1", "19.1.2"], "minor");
    expect(result.matched).toBe(false);
    // Below-threshold releases still advance the baseline.
    expect(result.latestInWindow).toBe("19.1.2");
  });

  test("major threshold skips a minor", () => {
    const result = scanReleases("19.1.0", ["19.2.0"], "major");
    expect(result.matched).toBe(false);
    expect(result.latestInWindow).toBe("19.2.0");
  });

  test("minor threshold matches a minor despite intervening patches", () => {
    const result = scanReleases("19.1.0", ["19.1.1", "19.2.0", "19.2.1"], "minor");
    expect(result.matched).toBe(true);
    expect(result.crossingLevel).toBe("minor");
    expect(result.latestInWindow).toBe("19.2.1");
  });

  test("buried major surfaces as major with the full jump", () => {
    const result = scanReleases("17.2.0", ["18.0.0", "18.1.0"], "major");
    expect(result).toEqual({ matched: true, crossingLevel: "major", latestInWindow: "18.1.0" });
  });

  test("prereleases never trigger and never advance the baseline", () => {
    const result = scanReleases("19.1.0", ["19.1.1-beta.1", "19.2.0-rc.0"], "patch");
    expect(result).toEqual({ matched: false, latestInWindow: null });
  });

  test("releases at or below the baseline are excluded", () => {
    const result = scanReleases("19.1.0", ["19.0.0", "19.1.0"], "patch");
    expect(result).toEqual({ matched: false, latestInWindow: null });
  });

  test("an identical tag with an oversized patch never advances the baseline", () => {
    const tag = `1.2.${"9".repeat(310)}`;
    expect(scanReleases(tag, [tag], "patch")).toEqual({ matched: false, latestInWindow: null });
  });

  test("prefixed tags (bun-v…) participate like plain semver", () => {
    const result = scanReleases("bun-v1.2.0", ["bun-v1.2.1", "bun-v1.3.0"], "minor");
    expect(result.matched).toBe(true);
    expect(result.crossingLevel).toBe("minor");
    expect(result.latestInWindow).toBe("bun-v1.3.0");
  });

  test("unparseable baseline treats every stable release as a major crossing", () => {
    const result = scanReleases("who-knows", ["1.0.0", "1.0.1"], "major");
    expect(result).toEqual({ matched: true, crossingLevel: "major", latestInWindow: "1.0.1" });
  });

  test("unordered input still finds the true latest", () => {
    const result = scanReleases("2.9.9", ["2.10.0", "2.9.10"], "patch");
    expect(result.latestInWindow).toBe("2.10.0");
  });

  test("empty window on an empty release list", () => {
    expect(scanReleases("1.0.0", [], "patch")).toEqual({
      matched: false,
      latestInWindow: null,
    });
  });
});
