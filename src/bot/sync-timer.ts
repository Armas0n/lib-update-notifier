import type { Context } from "grammy";
import type { BotDeps } from "../bot.ts";

/** The edit is already committed. Allow an explicit repair without replaying the Telegram update. */
export async function syncChatTimer(ctx: Context, deps: BotDeps): Promise<boolean> {
  try {
    await deps.syncTimer?.();
    return true;
  } catch {
    console.error("Hosted digest timer synchronization failed");
    await ctx.reply("Your settings are saved. I couldn't synchronize the delivery timer. Open /schedule to retry.");
    return false;
  }
}
