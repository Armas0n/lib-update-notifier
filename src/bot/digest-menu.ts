import type { Bot } from "grammy";
import type { BotDeps } from "../bot.ts";
import { isLevel, LEVELS, sameLibrary } from "../domain/library.ts";
import { localTime } from "../digest/time.ts";
import type { Keyboard } from "../ports/telegram.ts";

export function registerDigestMenu(bot: Bot, deps: BotDeps) {
  bot.callbackQuery(/^digest\|([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:\|(list|\d+))?(?:\|(major|minor|patch|mute|resume))?$/, async ctx => {
    const [, id, item, action] = ctx.match;
    const userId = ctx.from.id;
    const libraries = await deps.store.getDigestView(userId, id!);
    if (!libraries) {
      await ctx.answerCallbackQuery({ text: "This digest menu has expired. Use /list." });
      return;
    }
    const prefix = "digest|" + id;
    const subs = await deps.store.listForUser(userId);
    const now = deps.clock.now();
    if (!item || item === "list") {
      const keyboard: Keyboard = [];
      libraries.forEach((library, i) => {
        const sub = subs.find(s => sameLibrary(s.library, library));
        if (sub) keyboard.push([{ text: sub.displayName, callback_data: `${prefix}|${i}` }]);
      });
      const text = keyboard.length ? "Manage a subscription from this digest:" : "You no longer track any libraries from this digest.";
      await ctx.answerCallbackQuery();
      const options = { reply_markup: { inline_keyboard: keyboard } };
      if (item) await ctx.editMessageText(text, options);
      else await ctx.reply(text, options);
      return;
    }
    const library = libraries[Number(item)];
    const sub = library && subs.find(s => sameLibrary(s.library, library));
    if (!sub) {
      await ctx.answerCallbackQuery({ text: "This subscription is no longer available." });
      return;
    }
    const key = prefix + "|" + item + "|";
    if (action && isLevel(action)) {
      await deps.store.setLevel(userId, sub.library, action);
      sub.level = action;
    }
    if (action === "mute" || action === "resume") {
      sub.mutedUntil = action === "mute" ? new Date(now.getTime() + 7 * 86400000) : null;
      await deps.store.setMute(userId, sub.library, sub.mutedUntil);
    }
    const muted = sub.mutedUntil && sub.mutedUntil > now;
    const until = muted && localTime(sub.mutedUntil!, deps.timeZone);
    const text = [
      `${sub.displayName} — ${sub.level}`,
      until ? `Muted until ${until.day} ${until.time} (${deps.timeZone}).` : "Notifications active.",
      "Pick the minimum release level or change notifications.",
    ].join("\n");
    const keyboard = [
      LEVELS.map(level => ({ text: (sub.level === level ? "✓ " : "") + level, callback_data: key + level })),
      [{ text: muted ? "Resume notifications" : "Mute for 7 days", callback_data: key + (muted ? "resume" : "mute") }],
      [{ text: "Back to this digest", callback_data: prefix + "|list" }],
    ];
    await ctx.answerCallbackQuery();
    if (ctx.callbackQuery.message?.text !== text) await ctx.editMessageText(text, { reply_markup: { inline_keyboard: keyboard } });
  });
}
