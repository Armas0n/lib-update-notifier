import type { RegistryPackage } from "../domain/library.ts";

export interface PackageRegistry {
  findGoModule(packagePath: string): Promise<string | null>;
  listVersions(library: RegistryPackage): Promise<readonly string[] | null>;
}
