import { handleCallback } from "@vercel/queue";
import type { ScheduleQueueMessage } from "@vercel/schedules";
import { timerName } from "../src/adapters/vercel-timer.ts";
import { createApp } from "../src/context.ts";
import { runScheduledDigests } from "../src/digest/engine.ts";

let app: ReturnType<typeof createApp> | undefined;

export const POST = handleCallback<ScheduleQueueMessage>(async message => {
  app ??= createApp();
  if (!app.syncTimer || message.name !== timerName(app.config.allowedTelegramId) || message.namespace !== "default") return;
  await runScheduledDigests(app.digestDeps, [app.config.allowedTelegramId]);
  await app.syncTimer();
});
