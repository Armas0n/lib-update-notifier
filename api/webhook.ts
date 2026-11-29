import { setApiHeaders, type ApiRequest, type ApiResponse } from "../src/web/http.ts";
import type { Bot } from "grammy";

import { createBot } from "../src/bot.ts";
import { createApp } from "../src/context.ts";
import { handleTelegramWebhook } from "../src/web/webhook.ts";

const secret = process.env.WEBHOOK_SECRET;
if (!secret) {
  throw new Error("Missing required env var WEBHOOK_SECRET. Set it in Vercel project settings.");
}

const app = createApp();

const bot = createBot(app.config.botToken, app.botDeps);

async function getBot(): Promise<Bot> {
  // grammY shares concurrent initialization and can retry after a network failure.
  await bot.init();
  return bot;
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  setApiHeaders(res);
  await handleTelegramWebhook(
    { method: req.method, headers: req.headers, body: req.body },
    res,
    { secret: secret!, getBot }, // presence checked at module load
  );
}
