import type { NpmPackage, NpmRegistry } from "../ports/npm-registry.ts";

interface RegistryDoc {
  versions?: Record<string, unknown>;
  "dist-tags"?: Record<string, string>;
}

export function createNpmRegistry(): NpmRegistry {
  return {
    async getPackage(name) {
      const res = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}`, {
        signal: AbortSignal.timeout(15000),
        redirect: "error",
      });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`npm registry ${res.status} for ${name}`);
      const doc = (await res.json()) as RegistryDoc;
      const versions = Object.keys(doc.versions ?? {});
      const latest = doc["dist-tags"]?.latest;
      return { versions, latest: typeof latest === "string" ? latest : null };
    },
  };
}
