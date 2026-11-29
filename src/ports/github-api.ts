export interface GitHubApi {
  /**
   * The `name` field of the repo's package.json, or null when the repo has
   * no package.json (or the repo doesn't exist). Throws on network failure.
   */
  getPackageJsonName(repo: string): Promise<string | null>;

  /**
   * Version-ish refs for the repo: git tags first, falling back to release
   * names when no tags parse as versions. Empty array when the repo has
   * neither; null when the repo doesn't exist (404). Throws on network
   * failure.
   */
  listVersionSources(repo: string): Promise<readonly string[] | null>;
}
