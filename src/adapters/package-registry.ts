import { packageInput } from "../lib/normalize.ts";
import type { PackageRegistry } from "../ports/package-registry.ts";
import type { PackageSource } from "../domain/library.ts";

function cratePath(name: string): string {
  if (name.length < 3) return `${name.length}/${name}`;
  if (name.length === 3) return `3/${name[0]}/${name}`;
  return `${name.slice(0, 2)}/${name.slice(2, 4)}/${name}`;
}

function metadataUrl(source: PackageSource, id: string): string {
  switch (source) {
    case "pypi": return `https://pypi.org/simple/${id}/`;
    case "go": {
      const escaped = id.replace(/[A-Z]/g, (letter) => `!${letter.toLowerCase()}`);
      return `https://proxy.golang.org/${escaped}/@v/list`;
    }
    case "cargo": return `https://index.crates.io/${cratePath(id)}`;
    case "maven": {
      const [group, artifact] = id.split(":");
      return `https://repo.maven.apache.org/maven2/${group!.replaceAll(".", "/")}/${artifact}/maven-metadata.xml`;
    }
  }
}

export function createPackageRegistry(request: (url: string, init: RequestInit) => Promise<Response> = fetch): PackageRegistry {
  return {
    async findGoModule(path) {
      const response = await request(`https://pkg.go.dev/v1/package/${path}`, {
        signal: AbortSignal.timeout(15000), redirect: "error",
      });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`pkg.go.dev returned HTTP ${response.status}`);
      const { modulePath } = await response.json();
      if (typeof modulePath !== "string" || !packageInput("go", modulePath)) return null;
      return path.startsWith(modulePath + "/") ? modulePath : null;
    },
    async listVersions({ source, id }) {
      const response = await request(metadataUrl(source, id), {
        headers: source === "pypi" ? { Accept: "application/vnd.pypi.simple.v1+json" } : {},
        signal: AbortSignal.timeout(15000),
        redirect: "error",
      });
      if (response.status === 404 || (source === "go" && response.status === 410)) return null;
      if (!response.ok) throw new Error(`${source} registry returned HTTP ${response.status}`);
      if (source === "pypi") {
        const { versions } = await response.json();
        if (!Array.isArray(versions) || !versions.every((v) => typeof v === "string")) {
          throw new Error("Invalid PyPI version list");
        }
        return versions;
      }
      const body = await response.text();
      switch (source) {
        case "go": return body.trim().split(/\s+/).filter(Boolean);
        case "cargo": return body.trim().split(/\r?\n/).filter(Boolean).flatMap((line) => {
          const row = JSON.parse(line);
          if (typeof row.vers !== "string" || typeof row.yanked !== "boolean") throw new Error("Invalid crate index");
          return row.yanked ? [] : [row.vers];
        });
        case "maven": {
          const versions = body.match(/<versions>([\s\S]*?)<\/versions>/)?.[1];
          if (versions === undefined) throw new Error("Invalid Maven version list");
          return Array.from(versions.matchAll(/<version>([^<]+)<\/version>/g), ([, version]) => version!.trim());
        }
      }
    },
  };
}
