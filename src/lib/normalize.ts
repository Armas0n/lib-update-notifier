import { isPackageSource, type LibraryId, type PackageSource } from "../domain/library.ts";

/**
 * Turn free-form user text into a library identity, or null when the text
 * isn't a library reference. Accepts:
 * - https://github.com/owner/repo (any trailing path/query is stripped)
 * - https://www.npmjs.com/package/name (trailing paths like /v/19.1.0 are stripped)
 * - npm:name shorthand
 * - bare package name (treated as npm)
 *
 * A github identity may still resolve to npm at lookup time if the repo
 * publishes there (see resolveLibrary).
 */
export function normalizeLibraryInput(text: string): LibraryId | null {
  const trimmed = text.trim();

  const prefix = trimmed.indexOf(":");
  const source = prefix > 0 ? trimmed.slice(0, prefix) : "";
  if (isPackageSource(source)) return packageInput(source, trimmed.slice(prefix + 1));
  if (/^https?:\/\//i.test(trimmed)) {
    let url: URL;
    try { url = new URL(trimmed); } catch { return null; }
    const [, first, second, third] = url.pathname.split("/");
    switch (url.hostname) {
      case "pypi.org": return first === "project" ? packageInput("pypi", second ?? "") : null;
      case "crates.io": return first === "crates" ? packageInput("cargo", second ?? "") : null;
      case "central.sonatype.com":
        return first === "artifact" ? packageInput("maven", `${second ?? ""}:${third ?? ""}`) : null;
      case "pkg.go.dev": {
        const path = url.pathname.replace(/^\/(?:mod\/)?/, "").split("@")[0]!;
        return packageInput("go", path.replace(/\/+$/, ""));
      }
    }
  }
  if (/^[\w.-]+:[\w.-]+$/.test(trimmed) && source !== "npm") return packageInput("maven", trimmed);

  const npmShorthand = trimmed.match(/^npm:([\w@/.-]+)/);
  if (npmShorthand?.[1]) return npmInput(npmShorthand[1].replace(/\/+$/, ""));

  const githubMatch = trimmed.match(/(?:^|\W)github\.com\/([\w.-]+)\/([\w.-]+)/);
  if (githubMatch?.[1] && githubMatch[2]) return githubInput(`${githubMatch[1]}/${githubMatch[2]}`);

  const npmUrlMatch = trimmed.match(/npmjs\.com\/package\/([\w@/.-]+)/);
  if (npmUrlMatch?.[1]) return npmInput(leadingPackageName(npmUrlMatch[1]));

  if (/^[\w.-]+\.[\w-]+\//.test(trimmed)) return packageInput("go", trimmed);

  if (/^[\w@/.-]+$/.test(trimmed)) return npmInput(trimmed);

  return null;
}

/**
 * Extract the package name from an npm-URL path: the first segment, or both
 * segments of an @scope/name. Trailing slash or extra path segments
 * (`react/v/19.1.0`) are dropped.
 */
function leadingPackageName(fragment: string): string {
  const trimmed = fragment.replace(/\/+$/, "");
  if (trimmed.startsWith("@")) {
    return trimmed.match(/^(@[\w.-]+\/[\w.-]+)/)?.[1] ?? "";
  }
  return trimmed.match(/^[\w.-]+/)?.[0] ?? "";
}

/** Validate npm package names: unscoped or @scope/name, nothing extra. */
export function npmInput(name: string): LibraryId | null {
  if (name === "." || name === ".." || name.length > 214) return null;
  if (name.startsWith("@")) {
    if ([".", ".."].includes(name.split("/")[1] ?? "")) return null;
    return /^@[\w.-]+\/[\w.-]+$/.test(name) ? { source: "npm", id: name } : null;
  }
  return /^[\w.-]+$/.test(name) ? { source: "npm", id: name } : null;
}

export function githubInput(repo: string): LibraryId | null {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return null;
  if (repo.split("/").some((part) => part === "." || part === "..")) return null;
  return { source: "github", id: repo };
}

/** Registry identities are canonical keys in subscriptions and are used in fixed-host URLs. */
export function packageInput(source: PackageSource, id: string): LibraryId | null {
  if (!id || id.length > 1000) return null;
  switch (source) {
    case "pypi":
      if (!/^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/i.test(id)) return null;
      return { source, id: id.toLowerCase().replace(/[-_.]+/g, "-") };
    case "cargo":
      return /^[a-z][a-z0-9_-]{0,63}$/i.test(id) ? { source, id: id.toLowerCase() } : null;
    case "go": {
      const [host, ...parts] = id.split("/");
      if (!host || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host)) return null;
      if (!parts.every((part) => /^[a-zA-Z0-9_~-][a-zA-Z0-9._~-]*$/.test(part))) return null;
      return { source, id };
    }
    case "maven":
      return /^[\w-]+(?:\.[\w-]+)*:[\w-]+(?:\.[\w-]+)*$/.test(id) ? { source, id } : null;
  }
}
