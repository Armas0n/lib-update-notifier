export interface NpmPackage {
  /** All published version strings, unordered. */
  versions: readonly string[];
  /** The version npm considers "latest"; may be a prerelease. */
  latest: string | null;
}

export interface NpmRegistry {
  /**
   * Fetch a package by name. Returns null when the package does not exist
   * (404). Throws on network/API failure.
   */
  getPackage(name: string): Promise<NpmPackage | null>;
}
