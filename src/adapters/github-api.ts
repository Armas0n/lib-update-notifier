import { npmInput } from "../lib/normalize.ts";
import { parseVersion } from "../domain/library.ts";
import type { GitHubApi } from "../ports/github-api.ts";

interface TagList {
  name?: string;
}

interface ReleaseList {
  tag_name?: string;
}

function authHeaders(token: string | undefined): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function createGitHubApi(token: string | undefined): GitHubApi {
  async function getJson<T>(path: string): Promise<T | null> {
    const res = await fetch(`https://api.github.com${path}`, {
      signal: AbortSignal.timeout(15000),
      headers: { Accept: "application/vnd.github+json", ...authHeaders(token) },
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GitHub API ${res.status} for ${path}`);
    return (await res.json()) as T;
  }

  /** Pages through a list endpoint, capped so one runaway repo can't loop forever. */
  async function getAll<T>(path: string, maxPages = 3): Promise<T[]> {
    const items: T[] = [];
    for (let page = 1; page <= maxPages; page++) {
      const batch = (await getJson<T[]>(`${path}${path.includes("?") ? "&" : "?"}page=${page}`)) ?? [];
      items.push(...batch);
      if (batch.length < 100) break;
    }
    return items;
  }

  return {
    async getPackageJsonName(repo) {
      const contents = await getJson<{ content?: string; encoding?: string }>(
        `/repos/${repo}/contents/package.json`,
      );
      if (!contents?.content) return null;
      if (contents.encoding !== "base64") return null;
      try {
        const pkg = JSON.parse(atob(contents.content)) as { name?: unknown };
        return typeof pkg.name === "string" ? npmInput(pkg.name)?.id ?? null : null;
      } catch {
        return null;
      }
    },

    async listVersionSources(repo) {
      const repoInfo = await getJson<unknown>(`/repos/${repo}`);
      if (!repoInfo) return null; // repo gone

      const tags = await getAll<TagList>(`/repos/${repo}/tags?per_page=100`);
      const tagNames = tags.map((t) => t.name ?? "");
      if (tagNames.some((t) => parseVersion(t) !== null)) return tagNames;

      const releases = await getAll<ReleaseList>(`/repos/${repo}/releases?per_page=100`);
      return releases.map((r) => r.tag_name ?? "").filter(Boolean);
    },
  };
}
