import { setApiHeaders, type ApiRequest, type ApiResponse } from "../src/web/http.ts";

import { callBotApi } from "../src/adapters/telegram-http.ts";
import { loadConfig } from "../src/config.ts";

/**
 * Admin: registers the Telegram webhook against this deployment's own
 * origin. Guarded by CRON_SECRET as a Bearer token. Exists because the
 * owner's local network can't reach api.telegram.org, so registration
 * happens from the deployment side:
 *
 *   curl -X POST -H "Authorization: Bearer $CRON_SECRET" \
 *     https://<project>.vercel.app/api/setup
 */
export default async function handler(req: ApiRequest, res: ApiResponse) {
  setApiHeaders(res);
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).end();
    return;
  }
  const cronSecret = process.env.CRON_SECRET;
  const webhookSecret = process.env.WEBHOOK_SECRET;
  if (!cronSecret || !webhookSecret) {
    res.status(503).end();
    return;
  }
  if (req.headers.authorization !== `Bearer ${cronSecret}`) {
    res.status(401).end();
    return;
  }

  const host = process.env.VERCEL_ENV === "production"
    ? process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL
    : process.env.VERCEL_URL;
  if (!host || !/^[a-z0-9.-]+$/i.test(host)) {
    res.status(503).end();
    return;
  }
  const baseUrl = `https://${host}`;
  const config = loadConfig();
  const { botToken } = config;
  if (process.env.DIGEST_SCHEDULER === "vercel") {
    const { createApp } = await import("../src/context.ts");
    const app = createApp(config);
    try { await app.syncTimer?.(true); }
    finally { await app.store.close(); }
  }

  await callBotApi(botToken, "setWebhook", {
    url: `${baseUrl}/api/webhook`,
    secret_token: webhookSecret,
    allowed_updates: ["message", "callback_query"],
    drop_pending_updates: true,
  });
  const info = await callBotApi(botToken, "getWebhookInfo");

  res.status(200).json({ registered: `${baseUrl}/api/webhook`, webhookInfo: info.result });
}
