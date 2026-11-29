import { createApp } from "../context.ts";
import { subscribe } from "../lib/subscribe.ts";
import { resolveLibrary } from "../lib/resolve.ts";
import { normalizeLibraryInput } from "../lib/normalize.ts";
import { isLevel } from "../domain/library.ts";

/**
 * CLI subscribe — same resolution path as the bot, useful for seeding before
 * the bot is deployed: `bun run subscribe react minor`
 */
const [rawInput, rawLevel] = process.argv.slice(2);
const input = normalizeLibraryInput(rawInput ?? "");
if (!input || !rawLevel || !isLevel(rawLevel)) {
  console.error("Usage: bun run subscribe <package link or identity> <major|minor|patch>");
  process.exit(1);
}

const app = createApp();
await app.store.migrate();

const resolved = await resolveLibrary(input, app.botDeps);
await subscribe(app.store, {
  userId: app.config.allowedTelegramId,
  library: resolved.library,
  displayName: resolved.displayName,
  level: rawLevel,
  lastNotifiedVersion: resolved.currentVersion,
}, app.botDeps.clock.now(), app.botDeps.timeZone);
await app.syncTimer?.();
await app.store.close();

console.log(
  `Subscribed ${resolved.displayName} at ${rawLevel} (baseline ${resolved.currentVersion})`,
);
