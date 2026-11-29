import pg from "pg";
import { setTimeout as sleep } from "node:timers/promises";
import { createApp } from "../context.ts";
import { verifiedUrl } from "../adapters/postgres-subscriptions.ts";
import { runScheduledDigests } from "./engine.ts";
import { runWorker, ScheduleChanges } from "./worker.ts";

const app = createApp();
const stop = new AbortController();
process.once("SIGTERM", () => stop.abort());
process.once("SIGINT", () => stop.abort());

async function serve() {
  const connectionString = verifiedUrl(process.env.DIGEST_LISTEN_URL || app.config.databaseUrl);
  const endpoint = new URL(connectionString);
  if (endpoint.hostname.endsWith(".pooler.supabase.com") && endpoint.port === "6543") {
    throw new Error("Set DIGEST_LISTEN_URL to a direct or session-mode PostgreSQL connection for LISTEN");
  }
  let failures = 0;
  while (!stop.signal.aborted) {
    const lost = new AbortController();
    const changes = new ScheduleChanges();
    const listener = new pg.Client({ connectionString, connectionTimeoutMillis: 15_000, keepAlive: true });
    listener.on("error", () => lost.abort());
    listener.on("end", () => lost.abort());
    listener.on("notification", changes.wake);
    const started = Date.now();
    try {
      await listener.connect();
      await listener.query("LISTEN lib_update_schedule");
      // Subscribe before the startup read, including after a disconnect or DB restart.
      await runWorker(app.digestDeps, changes, AbortSignal.any([lost.signal, stop.signal]));
    } catch {
      if (!stop.signal.aborted) console.error("Digest worker could not read the schedule");
    } finally {
      await listener.end().catch(() => {});
    }
    if (stop.signal.aborted) break;
    if (Date.now() - started > 3_600_000) failures = 0;
    const minutes = [1, 5, 15, 60][Math.min(failures++, 3)]!;
    console.error(`Digest worker reconnecting in ${minutes} minute(s)`);
    await sleep(minutes * 60_000, undefined, { signal: stop.signal }).catch(() => {});
  }
}

try {
  if (process.argv.includes("--once")) {
    await runScheduledDigests(app.digestDeps);
    await app.syncTimer?.();
  } else {
    if (app.syncTimer) throw new Error("Run either the local scheduler or the Vercel timer");
    await serve();
  }
} finally {
  await app.store.close();
}
