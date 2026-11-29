import { runScheduledDigests, runDigest, type DigestDeps, type DigestReport } from "../digest/engine.ts";

/** Run an authenticated HTTP request according to the configured schedule or force flag. */
export async function handleDigestRequest(
  deps: DigestDeps,
  opts: { force?: boolean } = {},
): Promise<{ status: number; body: DigestReport & { forced: boolean } }> {
  const forced = opts.force === true;
  const report = forced ? await runDigest(deps) : await runScheduledDigests(deps);
  return { status: 200, body: { ...report, forced } };
}
