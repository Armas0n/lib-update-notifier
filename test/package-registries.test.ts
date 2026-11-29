import { expect, test } from "bun:test";
import { createPackageRegistry } from "../src/adapters/package-registry.ts";
import { MemorySubscriptionStore } from "../src/adapters/memory-subscriptions.ts";
import { runDigest } from "../src/digest/engine.ts";
import type { PackageSource } from "../src/domain/library.ts";
import { scanReleases } from "../src/domain/scan.ts";
import { normalizeLibraryInput } from "../src/lib/normalize.ts";
import { LibraryNotFoundError, resolveLibrary } from "../src/lib/resolve.ts";
import { fakeGithub, fakeNpm } from "./helpers/fakes.ts";

interface Example {
  source: PackageSource;
  id: string;
  link: string;
  endpoint: string;
  baseline: string;
  latest: string;
  feed: string;
  releasePage: string;
}
const examples: Example[] = [
  {
    source: "pypi", id: "my-lib", link: "https://pypi.org/project/My_Lib/1.0/",
    endpoint: "https://pypi.org/simple/my-lib/", baseline: "1.9", latest: "2.0",
    feed: JSON.stringify({ versions: ["3.0rc1", "2.0", "1.9", "3.0.dev1"] }),
    releasePage: "https://pypi.org/project/my-lib/2.0/",
  },
  {
    source: "go", id: "github.com/Owner/Lib/v2", link: "https://pkg.go.dev/github.com/Owner/Lib/v2@v2.0.0",
    endpoint: "https://proxy.golang.org/github.com/!owner/!lib/v2/@v/list", baseline: "v2.0.0", latest: "v2.3.0",
    feed: "v2.4.0-rc.1\nv2.3.0\nv2.0.0\n",
    releasePage: "https://pkg.go.dev/github.com/Owner/Lib/v2@v2.3.0",
  },
  {
    source: "cargo", id: "serde", link: "https://crates.io/crates/serde/1.2.0",
    endpoint: "https://index.crates.io/se/rd/serde", baseline: "1.2.0", latest: "1.3.0",
    feed: [{ vers: "1.2.0" }, { vers: "1.3.0" }, { vers: "2.0.0", yanked: true }, { vers: "3.0.0-beta" }]
      .map((row) => JSON.stringify({ yanked: false, ...row })).join("\n"),
    releasePage: "https://crates.io/crates/serde/1.3.0",
  },
  {
    source: "maven", id: "org.example:lib", link: "https://central.sonatype.com/artifact/org.example/lib/1.9",
    endpoint: "https://repo.maven.apache.org/maven2/org/example/lib/maven-metadata.xml",
    baseline: "1.9", latest: "2.0.Final",
    feed: "<metadata><versioning><versions><version>3.0-RC1</version><version>2.0.Final</version><version>3.0-SNAPSHOT</version></versions></versioning></metadata>",
    releasePage: "https://central.sonatype.com/artifact/org.example/lib/2.0.Final",
  },
];

test.each(examples)("$source resolves a link and sends one matching digest", async (e) => {
  const packages = createPackageRegistry(async (url, init) => {
    expect(url).toBe(e.endpoint);
    if (e.source === "pypi") expect(new Headers(init.headers).get("Accept")).toContain("+json");
    return new Response(e.feed);
  });
  const deps = { packages, github: fakeGithub({}), npm: fakeNpm({}) };
  const input = normalizeLibraryInput(e.link)!;
  expect(input).toEqual({ source: e.source, id: e.id });
  expect(normalizeLibraryInput(`${e.source}:${e.id}`)).toEqual(input);
  const library = await resolveLibrary(input, deps);
  expect(library.currentVersion).toBe(e.latest);

  const store = new MemorySubscriptionStore();
  await store.upsert({ userId: 1, library: input, displayName: library.displayName, level: "minor", lastNotifiedVersion: e.baseline });
  const messages: string[] = [];
  const digest = {
    ...deps, store, clock: { now: () => new Date(0) }, timeZone: "UTC",
    telegram: { async sendMessage(_id: number, message: string) { messages.push(message); } },
  };
  await runDigest(digest);
  await runDigest(digest);
  expect(messages).toHaveLength(1);
  expect(messages[0]).toContain(e.releasePage);
  expect(messages[0]).toContain(`${e.baseline} → ${e.latest}`);
  expect((await store.listAll())[0]?.lastNotifiedVersion).toBe(e.latest);
});

test("pkg.go.dev module links preserve the major-version suffix", () => {
  expect(normalizeLibraryInput("https://pkg.go.dev/mod/example.org/tool/v2@v2.1.0")).toEqual({
    source: "go", id: "example.org/tool/v2",
  });
});

test("Go package URLs resolve to a trackable module", async () => {
  const packages = createPackageRegistry(async (url) => {
    if (url === "https://proxy.golang.org/golang.org/x/time/rate/@v/list") return new Response("", { status: 404 });
    if (url === "https://pkg.go.dev/v1/package/golang.org/x/time/rate") return Response.json({ modulePath: "golang.org/x/time" });
    expect(url).toBe("https://proxy.golang.org/golang.org/x/time/@v/list");
    return new Response("v0.12.0\n");
  });
  const resolved = await resolveLibrary(normalizeLibraryInput("https://pkg.go.dev/golang.org/x/time/rate")!, {
    packages, github: fakeGithub({}), npm: fakeNpm({}),
  });
  expect(resolved.library).toEqual({ source: "go", id: "golang.org/x/time" });
});

test("registry lookup distinguishes missing packages and transient errors", async () => {
  const input = normalizeLibraryInput("cargo:example")!;
  for (const status of [404, 429]) {
    const packages = createPackageRegistry(async () => new Response(null, { status }));
    const lookup = resolveLibrary(input, { packages, github: fakeGithub({}), npm: fakeNpm({}) });
    if (status === 404) await expect(lookup).rejects.toBeInstanceOf(LibraryNotFoundError);
    else await expect(lookup).rejects.toThrow("429");
  }
});

test("PyPI epochs cross major, post releases cross patch, and shorter versions compare numerically", () => {
  expect(scanReleases("2.9", ["2.10", "2.11b4"], "minor", "pypi").latestInWindow).toBe("2.10");
  expect(scanReleases("2.10", ["2.10.0.post1"], "patch", "pypi").crossingLevel).toBe("patch");
  expect(scanReleases("2.10", ["1!1.0"], "major", "pypi").crossingLevel).toBe("major");
});
