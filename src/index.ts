import { createBot } from "./bot.ts";
import { createApp } from "./context.ts";

const app = createApp();
await app.store.migrate();

const bot = createBot(app.config.botToken, app.botDeps);
bot.catch(() => console.error("Telegram update failed"));
bot.start().then(() => console.log("Bot stopped")).catch(() => {
  console.error("Telegram polling failed");
  process.exitCode = 1;
});
console.log("Bot running in polling mode");
