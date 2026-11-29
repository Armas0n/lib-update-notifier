import type { PackageRegistry } from "./ports/package-registry.ts";
import { Bot, type Context, MiddlewareFn } from "grammy";

import type { Clock } from "./ports/clock.ts";
import type { GitHubApi } from "./ports/github-api.ts";
import type { NpmRegistry } from "./ports/npm-registry.ts";
import { registerDigestMenu } from "./bot/digest-menu.ts";
import { registerSchedule } from "./bot/schedule.ts";
import { releaseExamples } from "./bot/confirmation.ts";
import { syncChatTimer } from "./bot/sync-timer.ts";
import { subscribe } from "./lib/subscribe.ts";
import { localTime, schedulePreview } from "./digest/time.ts";
import type { LockingStore, SubscriptionStore } from "./ports/subscriptions.ts";
import { BACK_CALLBACK, decodeAction, encodeAction } from "./lib/callback.ts";
import { normalizeLibraryInput } from "./lib/normalize.ts";
import { LibraryNotFoundError, resolveLibrary } from "./lib/resolve.ts";
import {
  LEVELS,
  sameLibrary,
  type Level,
  type LibraryId,
} from "./domain/library.ts";

const START_MESSAGE = [
  "👋 I track library releases for you.",
  "",
  "Send me a GitHub repo link, a package link (npm, PyPI, pkg.go.dev, crates.io, Maven Central), or a bare npm name, and I'll ask which release levels to notify you about (major / minor / patch).",
  "",
  "By default I send matching releases daily at 12:00. Choose your time and frequency with /schedule.",
  "",
  "See /help for details.",
].join("\n");

const HELP_MESSAGE = [
  "Commands:",
  "/start — what this bot does",
  "/list — your tracked libraries",
  "/schedule — digest time and frequency",
  "",
  "Send a package link or one of these examples:",
  "react (npm), pypi:requests, go:golang.org/x/text, cargo:serde, maven:org.junit.jupiter:junit-jupiter",
  "Go packages track their containing module. Include /v2 or later when applicable.",
].join("\n");

const REFUSAL_MESSAGE = "🤷 This is a private bot.";

export interface BotDeps {
  syncTimer?: () => Promise<void>;
  allowedTelegramId: number;
  clock: Clock;
  npm: NpmRegistry;
  packages: PackageRegistry;
  github: GitHubApi;
  store: LockingStore;
  timeZone: string;
}

const DOT_BUTTON_TEXT: Record<Level, string> = {
  major: "🔴",
  minor: "🟡",
  patch: "🟢",
};

const PICKER_BUTTON_TEXT: Record<Level, string> = {
  major: "🔴 Major",
  minor: "🟡 Minor",
  patch: "🟢 Patch (all)",
};

interface ListMessage {
  text: string;
  keyboard: { text: string; callback_data: string }[][];
}

const BUTTON_NAME_LIMIT = 24;

/** Main /list view: text list + compact name buttons, three per row. */
async function renderList(store: SubscriptionStore, userId: number): Promise<ListMessage> {
  const subs = await store.listForUser(userId);
  if (subs.length === 0) {
    return { text: "No subscriptions yet — send me a library link!", keyboard: [] };
  }
  const lines = ["Your subscriptions:", ...subs.map((s) => `📦 ${s.displayName} — ${s.level}`)];
  const nameButtons = subs.map((sub) => ({
    text:
      sub.displayName.length > BUTTON_NAME_LIMIT
        ? `${sub.displayName.slice(0, BUTTON_NAME_LIMIT - 1)}…`
        : sub.displayName,
    callback_data: encodeAction("lib", sub.library),
  }));
  const keyboard: ListMessage["keyboard"] = [];
  for (let i = 0; i < nameButtons.length; i += 3) keyboard.push(nameButtons.slice(i, i + 3));
  return {
    text: [...lines, "", "Tap a library to manage it."].join("\n"),
    keyboard,
  };
}

/** Per-library detail view: level dots, delete, and a way back. */
async function renderLibDetail(
  store: SubscriptionStore,
  userId: number,
  library: LibraryId,
): Promise<ListMessage | null> {
  const sub = (await store.listForUser(userId)).find((s) => sameLibrary(s.library, library));
  if (!sub) return null;
  const actionRow = [
    ...LEVELS.map((level) => ({
      text: sub.level === level ? `${DOT_BUTTON_TEXT[level]}✅` : DOT_BUTTON_TEXT[level],
      callback_data: encodeAction("lvl", sub.library, level),
    })),
    { text: "🗑", callback_data: encodeAction("del", sub.library) },
  ];
  return {
    text: [`📦 ${sub.displayName} — ${sub.level}`, "", "Pick a level or remove:"].join("\n"),
    keyboard: [actionRow, [{ text: "⬅️ Back", callback_data: BACK_CALLBACK }]],
  };
}

async function replyWithList(ctx: Context, store: SubscriptionStore, userId: number, edit: boolean) {
  const list = await renderList(store, userId);
  const reply_markup = list.keyboard.length ? { inline_keyboard: list.keyboard } : undefined;
  if (edit) await ctx.editMessageText(list.text, { reply_markup });
  else await ctx.reply(list.text, { reply_markup });
}

export function createBot(token: string, deps: BotDeps, botInfo?: Bot["botInfo"]): Bot {
  const bot = new Bot(token, botInfo ? { botInfo } : undefined);
  const resolve = (library: LibraryId) => resolveLibrary(library, deps);

  const allowlist: MiddlewareFn = async (ctx, next) => {
    if (ctx.from?.id !== deps.allowedTelegramId) {
      // Updates without a chat to reply to (and strangers) are dropped;
      // strangers with a chat get exactly one static refusal.
      if (ctx.chat) await ctx.reply(REFUSAL_MESSAGE);
      return;
    }
    return next();
  };

  bot.use(allowlist);
  registerSchedule(bot, deps);
  registerDigestMenu(bot, deps);

  bot.command("start", (ctx) => ctx.reply(START_MESSAGE));
  bot.command("help", (ctx) => ctx.reply(HELP_MESSAGE));

  bot.command("list", async (ctx) => {
    if (!ctx.from) return; // allowlist already guarantees from exists
    await replyWithList(ctx, deps.store, ctx.from.id, false);
  });

  bot.on("message:text", async (ctx, next) => {
    const input = normalizeLibraryInput(ctx.message.text);
    if (!input) return next(); // non-library text falls through to the hint below
    await ctx.replyWithChatAction("typing");
    let resolved;
    try {
      resolved = await resolve(input);
    } catch (err) {
      if (err instanceof LibraryNotFoundError) {
        await ctx.reply(`❌ I couldn't find a library called "${input.id}". Check the link?`);
      } else {
        await ctx.reply("⚠️ Couldn't reach the registry just now. Try again in a moment.");
      }
      return;
    }
    const existing = (await deps.store.listForUser(ctx.from.id)).find((sub) =>
      sameLibrary(sub.library, resolved.library),
    );
    const header = existing
      ? [`📦 ${resolved.displayName}`, `Already tracking at ${existing.level} — pick a new level:`]
      : [
          `📦 ${resolved.displayName}`,
          `Current version: ${resolved.currentVersion}`,
          "",
          "Which releases should I notify you about?",
        ];
    await ctx.reply(header.join("\n"), {
      reply_markup: {
        inline_keyboard: LEVELS.map((level) => [
          { text: PICKER_BUTTON_TEXT[level], callback_data: encodeAction("sub", resolved!.library, level) },
        ]),
      },
    });
  });

  bot.on("message", (ctx) =>
    ctx.reply("I don't understand that yet. Send me a library link, or /help."),
  );

  bot.on("callback_query:data", async (ctx) => {
    const message = ctx.callbackQuery.message;
    const text = message && "text" in message ? message.text ?? "" : "";
    const parsed = await decodeAction(ctx.callbackQuery.data, text, deps.store, ctx.from.id);
    if (!parsed) {
      await ctx.answerCallbackQuery();
      return;
    }
    const userId = ctx.from.id;

    if (parsed.action === "back") {
      await ctx.answerCallbackQuery();
      await replyWithList(ctx, deps.store, userId, true);
      return;
    }

    if (parsed.action === "lib") {
      const detail = await renderLibDetail(deps.store, userId, parsed.library);
      if (!detail) {
        await ctx.answerCallbackQuery({ text: "Not tracking that anymore" });
        await replyWithList(ctx, deps.store, userId, true);
        return;
      }
      await ctx.answerCallbackQuery();
      await ctx.editMessageText(detail.text, {
        reply_markup: { inline_keyboard: detail.keyboard },
      });
      return;
    }

    if (parsed.action === "lvl") {
      const current = (await deps.store.listForUser(userId)).find((sub) =>
        sameLibrary(sub.library, parsed.library),
      );
      if (current) {
        // Level tweaks keep the existing baseline; only the threshold
        // changes. (Re-subscribing via the picker resets it.)
        await deps.store.setLevel(userId, current.library, parsed.level);
        await ctx.answerCallbackQuery({ text: `${current.displayName} → ${parsed.level}` });
      } else {
        await ctx.answerCallbackQuery({ text: "Not tracking that anymore" });
      }
      await replyWithList(ctx, deps.store, userId, true);
      return;
    }

    if (parsed.action === "del") {
      await deps.store.withUserLock(userId, tx => tx.remove(userId, parsed.library));
      await ctx.answerCallbackQuery({ text: "Removed" });
      await syncChatTimer(ctx, deps);
      await replyWithList(ctx, deps.store, userId, true);
      return;
    }

    // Subscribe (or re-subscribe with a new level) from a picker message.
    // Re-resolve so the baseline is fresh and we get a display name without
    // trying to squeeze it into the 64-byte callback_data limit.
    let resolved;
    try {
      resolved = await resolve(parsed.library);
    } catch (err) {
      const text = err instanceof LibraryNotFoundError ? "That library disappeared" : "Couldn't reach the registry";
      await ctx.answerCallbackQuery({ text, show_alert: true });
      return;
    }
    await ctx.answerCallbackQuery();
    const now = deps.clock.now();
    const schedule = await subscribe(deps.store, {
      userId, library: resolved.library, displayName: resolved.displayName,
      level: parsed.level, lastNotifiedVersion: resolved.currentVersion,
    }, now, deps.timeZone);
    if (!await syncChatTimer(ctx, deps)) return;
    const local = localTime(now, deps.timeZone);
    await ctx.editMessageText([
      `✅ Tracking ${resolved.displayName} from ${resolved.currentVersion}.`,
      releaseExamples(resolved.library, resolved.currentVersion, parsed.level),
      `Next digest: ${schedulePreview(schedule, local, deps.timeZone)}, in your private Telegram chat if there are updates.`,
      deps.syncTimer ? "Delivery may start up to 15 minutes later. Change it with /schedule." : "Change delivery with /schedule.",
    ].join("\n"));
  });

  return bot;
}
