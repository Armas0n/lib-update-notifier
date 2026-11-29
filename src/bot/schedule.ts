import { syncChatTimer } from "./sync-timer.ts";
import type { Bot } from "grammy";
import type { BotDeps } from "../bot.ts";
import { isFrequency, isTime, localTime, nextScheduledDay, schedulePreview, weekdays, type Schedule } from "../digest/time.ts";

function scheduleMenu(schedule: Schedule, deps: BotDeps) {
  const zone = deps.timeZone;
  const next = schedulePreview(schedule, localTime(deps.clock.now(), zone), zone);
  const frequency = weekdays.some(day => day === schedule.frequency) ? `every ${schedule.frequency}` : schedule.frequency;
  return {
    text: `Digest schedule: ${frequency} at ${schedule.time} (${zone}).${deps.syncTimer ? " Delivery may start up to 15 minutes later." : ""}\nNext digest: ${next}, if there are updates.\n\nChoose a frequency below. To change the time, send /schedule HH:MM, for example /schedule 18:30.`,
    reply_markup: { inline_keyboard: [[
      { text: "Daily", callback_data: "schedule|daily" },
      { text: "Weekdays", callback_data: "schedule|weekdays" },
      { text: "Weekly…", callback_data: "schedule|weekly" },
    ]] },
  };
}

export function registerSchedule(bot: Bot, deps: BotDeps) {
  async function change(userId: number, patch: Partial<Pick<Schedule, "time" | "frequency">>) {
    return deps.store.withUserLock(userId, async store => {
      const current = await store.getSchedule(userId);
      const schedule = { ...current, ...patch };
      if (current.nextDay && schedule.frequency === current.frequency && schedule.time === current.time) return current;
      schedule.retry = null;
      schedule.nextDay = nextScheduledDay(schedule, localTime(deps.clock.now(), deps.timeZone));
      await store.saveSchedule(userId, schedule);
      return schedule;
    });
  }
  bot.command("schedule", async ctx => {
    const time = ctx.match.trim();
    if (time && !isTime(time)) {
      await ctx.reply("Use a 24-hour time, for example /schedule 18:30.");
      return;
    }
    const schedule = time ? await change(ctx.from!.id, { time }) : await deps.store.getSchedule(ctx.from!.id);
    if (!await syncChatTimer(ctx, deps)) return;
    const { text, reply_markup } = scheduleMenu(schedule, deps);
    await ctx.reply(text, { reply_markup });
  });
  bot.callbackQuery(/^schedule\|(.+)$/, async ctx => {
    const value = ctx.match[1]!;
    await ctx.answerCallbackQuery();
    if (value === "weekly") {
      const buttons = [...weekdays.slice(1), weekdays[0]].map(day => ({ text: day, callback_data: "schedule|" + day }));
      await ctx.editMessageText("Which day should the weekly digest arrive?", {
        reply_markup: { inline_keyboard: [buttons.slice(0, 3), buttons.slice(3, 5), buttons.slice(5)] },
      });
    } else if (isFrequency(value)) {
      const updated = await change(ctx.from.id, { frequency: value });
      if (!await syncChatTimer(ctx, deps)) return;
      const { text, reply_markup } = scheduleMenu(updated, deps);
      if (ctx.callbackQuery.message?.text !== text) await ctx.editMessageText(text, { reply_markup });
    }
  });
}
