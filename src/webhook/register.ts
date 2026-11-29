import { loadConfig } from "../config.ts";
import { callBotApi } from "../adapters/telegram-http.ts";

/**
 * Manage the Telegram webhook for a deployment.
 *
 *   bun run webhook:register https://<project>.vercel.app
 *   bun run webhook:info
 *   bun run webhook:delete
 *
 * Registration uses Telegram's secret_token mechanism: Telegram then sends
 * X-Telegram-Bot-Api-Secret-Token with every update, which api/webhook
 * verifies. WEBHOOK_SECRET must be set to the same value in Vercel.
 */
const [command, rawUrl] = process.argv.slice(2);

const config = loadConfig();
const secret = process.env.WEBHOOK_SECRET;
if ((command === "register" || command === "delete") && !secret) {
  console.error("Missing WEBHOOK_SECRET env var (must match the Vercel env var).");
  process.exit(1);
}

async function call(method: string, payload?: Record<string, unknown>) {
  return callBotApi(config.botToken, method, payload);
}

if (command === "register") {
  const url = rawUrl?.replace(/\/+$/, "");
  if (!url || !/^https:\/\//.test(url)) {
    console.error("Usage: bun run webhook:register https://<project>.vercel.app");
    process.exit(1);
  }
  await call("setWebhook", {
    url: `${url}/api/webhook`,
    secret_token: secret,
    allowed_updates: ["message", "callback_query"],
    drop_pending_updates: true,
  });
  console.log(`Webhook registered: ${url}/api/webhook`);
  console.log(JSON.stringify(await call("getWebhookInfo"), null, 2));
} else if (command === "info") {
  console.log(JSON.stringify(await call("getWebhookInfo"), null, 2));
} else if (command === "delete") {
  await call("deleteWebhook", { drop_pending_updates: false });
  console.log("Webhook deleted (bot will receive no updates until re-registered)");
} else {
  console.error("Commands: register <https-url> | info | delete");
  process.exit(1);
}
