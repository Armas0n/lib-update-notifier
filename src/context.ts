import { syncHostedTimer } from "./digest/wake.ts";
import type { BotDeps } from "./bot.ts";
import { loadConfig, type Config } from "./config.ts";
import { createGitHubApi } from "./adapters/github-api.ts";
import { createPackageRegistry } from "./adapters/package-registry.ts";
import { createNpmRegistry } from "./adapters/npm-registry.ts";
import { createPostgresStore } from "./adapters/postgres-subscriptions.ts";
import { createTelegramSender } from "./adapters/telegram-http.ts";
import type { DigestDeps } from "./digest/engine.ts";
import { systemClock } from "./ports/clock.ts";

/**
 * One place that wires real adapters around a shared Postgres store, so the
 * polling entrypoint, the digest CLI, and the Vercel functions all build the
 * same app. The store is created lazily per process (warm serverless
 * invocations reuse it).
 */
export function createApp(config: Config = loadConfig()) {
  const store = createPostgresStore(config.databaseUrl);
  const packages = createPackageRegistry();
  const npm = createNpmRegistry();
  const github = createGitHubApi(config.githubToken);

  const syncTimer = process.env.DIGEST_SCHEDULER === "vercel" ? async (repair = false) => {
    const { vercelTimer } = await import("./adapters/vercel-timer.ts");
    await syncHostedTimer(store, vercelTimer, config.allowedTelegramId, config.digestTz, systemClock.now, repair);
  } : undefined;

  const botDeps: BotDeps = {
    syncTimer,
    timeZone: config.digestTz,
    allowedTelegramId: config.allowedTelegramId,
    clock: systemClock,
    packages,
    npm,
    github,
    store,
  };

  const digestDeps: DigestDeps = {
    store,
    packages,
    npm,
    github,
    telegram: createTelegramSender(config.botToken),
    clock: systemClock,
    timeZone: config.digestTz,
  };

  return { config, store, npm, github, botDeps, digestDeps, syncTimer };
}
