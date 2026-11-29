import { describe, expect, test } from "bun:test";

import type { LibraryId } from "../src/domain/library.ts";
import { normalizeLibraryInput } from "../src/lib/normalize.ts";

describe("normalizeLibraryInput", () => {
  const cases: [string, LibraryId | null][] = [
    ["https://github.com/oven-sh/bun", { source: "github", id: "oven-sh/bun" }],
    ["https://github.com/facebook/react/", { source: "github", id: "facebook/react" }],
    [
      "https://github.com/facebook/react/releases",
      { source: "github", id: "facebook/react" },
    ],
    [
      "http://github.com/oven-sh/bun?tab=readme",
      { source: "github", id: "oven-sh/bun" },
    ],
    ["https://www.npmjs.com/package/react", { source: "npm", id: "react" }],
    ["https://www.npmjs.com/package/react/", { source: "npm", id: "react" }],
    [
      "https://www.npmjs.com/package/react/v/19.1.0",
      { source: "npm", id: "react" },
    ],
    ["https://www.npmjs.com/package/@angular/core", { source: "npm", id: "@angular/core" }],
    ["npm:react", { source: "npm", id: "react" }],
    ["npm:react/", { source: "npm", id: "react" }],
    ["npm:@types/node", { source: "npm", id: "@types/node" }],
    ["react", { source: "npm", id: "react" }],
    ["@angular/core", { source: "npm", id: "@angular/core" }],
    ["  bun  ", { source: "npm", id: "bun" }],
  ];

  test.each(cases)("%s -> %p", (input, expected) => {
    expect(normalizeLibraryInput(input)).toEqual(expected);
  });

  test.each([
    "hello there",
    "check out my website https://example.com/foo",
    "",
    "npm:",
    "/just-a-slash",
    "@incomplete",
    ".",
    "npm:..",
    "@scope/..",
    "https://github.com/owner/..",
  ])("%s -> null", (input) => {
    expect(normalizeLibraryInput(input)).toBeNull();
  });
});
