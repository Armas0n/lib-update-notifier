import { beforeEach, describe, expect, test } from "bun:test";
import type { Bot } from "grammy";

import { createBot } from "../src/bot.ts";
import { MemorySubscriptionStore } from "../src/adapters/memory-subscriptions.ts";
import type { Clock } from "../src/ports/clock.ts";
import type { PackageRegistry } from "../src/ports/package-registry.ts";
import type { NpmPackage } from "../src/ports/npm-registry.ts";
import { fakeGithub, fakeNpm, noPackages } from "./helpers/fakes.ts";

const TEST_BOT_INFO = {
  id: 1,
  is_bot: true,
  first_name: "TestBot",
  username: "lib_update_notifier_test_bot",
} as Bot["botInfo"];

const OWNER_ID = 42;
const STRANGER_ID = 999;
const CHAT_ID = 42;

const fakeClock: Clock = { now: () => new Date("2026-09-11T12:00:00Z") };

const REACT: NpmPackage = { versions: ["19.0.0", "19.1.0"], latest: "19.1.0" };

interface CapturedCall {
  method: string;
  payload: Record<string, unknown>;
}

function makeTestBot(overrides?: {
  syncTimer?: () => Promise<void>;
  packages?: PackageRegistry;
  npm?: ReturnType<typeof fakeNpm>;
  github?: ReturnType<typeof fakeGithub>;
}) {
  const calls: CapturedCall[] = [];
  const store = new MemorySubscriptionStore();
  const bot = createBot(
    "12345:fake-token",
    {
      syncTimer: overrides?.syncTimer,
      timeZone: "UTC",
      allowedTelegramId: OWNER_ID,
      clock: fakeClock,
      packages: overrides?.packages ?? noPackages,
      npm:
        overrides?.npm ??
        fakeNpm({ react: REACT, "no-such-package-xyz": null }),
      github:
        overrides?.github ??
        fakeGithub({
          packageJsonNames: { "facebook/react": "react" },
          versionSources: { "oven-sh/bun": ["bun-v1.2.0"] },
        }),
      store,
    },
    TEST_BOT_INFO,
  );
  bot.api.config.use((_prev, method, payload) => {
    calls.push({ method, payload: payload as Record<string, unknown> });
    return Promise.resolve({
      ok: true,
      result: {
        message_id: calls.length,
        chat: { id: CHAT_ID, type: "private" },
        date: 0,
        text: "",
      },
    }) as ReturnType<never>;
  });
  return { bot, calls, store };
}

let updateId = 1000;

function textUpdate(fromId: number, text: string) {
  updateId += 1;
  return {
    update_id: updateId,
    message: {
      message_id: updateId,
      from: { id: fromId, is_bot: false, first_name: "T" },
      chat: { id: fromId, type: "private" as const, first_name: "T" },
      date: 0,
      text,
      ...(text.startsWith("/")
        ? { entities: [{ offset: 0, length: text.split(" ")[0]!.length, type: "bot_command" as const }] }
        : {}),
    },
  };
}

function callbackUpdate(fromId: number, data: string) {
  updateId += 1;
  return {
    update_id: updateId,
    callback_query: {
      id: String(updateId),
      from: { id: fromId, is_bot: false, first_name: "T" },
      message: {
        message_id: updateId,
        from: { id: 1, is_bot: true, first_name: "TestBot" },
        chat: { id: fromId, type: "private" as const, first_name: "T" },
        date: 0,
        text: "picker",
      },
      chat_instance: "",
      data,
    },
  };
}

function sentMessages(calls: readonly CapturedCall[]) {
  return calls.filter((c) => c.method === "sendMessage");
}

let harness: ReturnType<typeof makeTestBot>;

beforeEach(() => {
  harness = makeTestBot();
});

describe("owner interactions", () => {
  test("/start replies with onboarding", async () => {
    await harness.bot.handleUpdate(textUpdate(OWNER_ID, "/start"));
    expect(harness.calls).toHaveLength(1);
    const [call] = harness.calls;
    expect(call!.method).toBe("sendMessage");
    expect(call!.payload.chat_id).toBe(OWNER_ID);
    expect(String(call!.payload.text)).toContain("Send me a GitHub repo link");
  });

  test("/help lists usage", async () => {
    await harness.bot.handleUpdate(textUpdate(OWNER_ID, "/help"));
    const [call] = harness.calls;
    expect(String(call!.payload.text)).toContain("/start");
  });

  test("non-library text gets a hint, not silence", async () => {
    await harness.bot.handleUpdate(textUpdate(OWNER_ID, "hello there"));
    expect(harness.calls).toHaveLength(1);
    expect(String(harness.calls[0]!.payload.text)).toContain("/help");
  });
});

describe("stranger interactions", () => {
  test("gets exactly one static refusal per message", async () => {
    await harness.bot.handleUpdate(textUpdate(STRANGER_ID, "/start"));
    expect(harness.calls).toHaveLength(1);
    expect(String(harness.calls[0]!.payload.text)).toContain("private bot");
  });

  test("refusal text is identical for any input", async () => {
    const refusals: string[] = [];
    for (const text of ["/start", "/help", "https://github.com/x/y", "spam spam"]) {
      const local = makeTestBot();
      await local.bot.handleUpdate(textUpdate(STRANGER_ID, text));
      refusals.push(String(local.calls[0]?.payload.text));
    }
    expect(new Set(refusals).size).toBe(1);
  });
});

describe("subscription management", () => {
  async function subscribe(data: string) {
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, data));
  }

  function keyboardOf(reply: { payload: Record<string, unknown> }) {
    return (
      reply.payload.reply_markup as { inline_keyboard: { text: string; callback_data: string }[][] }
    ).inline_keyboard;
  }

  function edits() {
    return harness.calls.filter((c) => c.method === "editMessageText");
  }

  test("/list with no subscriptions says so", async () => {
    await harness.bot.handleUpdate(textUpdate(OWNER_ID, "/list"));
    const [reply] = sentMessages(harness.calls);
    expect(String(reply!.payload.text)).toContain("No subscriptions");
    expect(reply!.payload.reply_markup).toBeUndefined();
  });

  test("/list shows name + level lines and compact name buttons, not action rows", async () => {
    await subscribe("sub|n|react|minor");
    await subscribe("sub|g|oven-sh/bun|major");
    await harness.bot.handleUpdate(textUpdate(OWNER_ID, "/list"));

    const reply = sentMessages(harness.calls).at(-1)!;
    const text = String(reply.payload.text);
    expect(text).toContain("react — minor");
    expect(text).toContain("oven-sh/bun — major");

    const keyboard = keyboardOf(reply);
    expect(keyboard).toHaveLength(1); // both names fit one 3-per-row chunk
    expect(keyboard[0]!.map((b) => b.callback_data)).toEqual(["lib|n|react", "lib|g|oven-sh/bun"]);
    expect(keyboard[0]![0]!.text).toBe("react");
  });

  test("many subs pack three name buttons per row", async () => {
    const npm = fakeNpm({
      react: REACT,
      a: { versions: ["1.0.0"], latest: "1.0.0" },
      b: { versions: ["1.0.0"], latest: "1.0.0" },
      c: { versions: ["1.0.0"], latest: "1.0.0" },
    });
    const local = makeTestBot({ npm });
    for (const name of ["a", "b", "c"]) {
      await local.bot.handleUpdate(callbackUpdate(OWNER_ID, `sub|n|${name}|patch`));
    }
    await local.bot.handleUpdate(textUpdate(OWNER_ID, "/list"));
    const keyboard = keyboardOf(sentMessages(local.calls).at(-1)!);
    expect(keyboard.map((row) => row.length)).toEqual([3]);
  });

  test("tapping a lib name opens the detail view with 4 actions + back", async () => {
    await subscribe("sub|n|react|minor");
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, "lib|n|react"));

    const edited = edits().at(-1)!;
    expect(String(edited.payload.text)).toContain("react — minor");
    const keyboard = keyboardOf(edited);
    expect(keyboard[0]!.map((b) => b.callback_data)).toEqual([
      "lvl|n|react|major",
      "lvl|n|react|minor",
      "lvl|n|react|patch",
      "del|n|react",
    ]);
    expect(keyboard[0]![1]!.text).toContain("\u2705"); // current level marked
    expect(keyboard[1]![0]!.callback_data).toBe("back");
  });

  test("level change from the detail view updates the threshold, keeps baseline, returns to list", async () => {
    await subscribe("sub|n|react|minor");
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, "lib|n|react"));
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, "lvl|n|react|major"));

    const subs = await harness.store.listForUser(OWNER_ID);
    expect(subs[0]!.level).toBe("major");
    expect(subs[0]!.lastNotifiedVersion).toBe("19.1.0"); // baseline untouched

    const edited = edits().at(-1)!;
    expect(String(edited.payload.text)).toContain("react — major"); // back on main list
    expect(keyboardOf(edited)[0]![0]!.callback_data).toBe("lib|n|react");
  });

  test("back button re-renders the main list", async () => {
    await subscribe("sub|n|react|minor");
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, "lib|n|react"));
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, "back"));

    const edited = edits().at(-1)!;
    expect(String(edited.payload.text)).toContain("Your subscriptions");
    expect(keyboardOf(edited)[0]![0]!.callback_data).toBe("lib|n|react");
  });

  test("remove from the detail view deletes and re-renders an empty list", async () => {
    await subscribe("sub|n|react|patch");
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, "lib|n|react"));
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, "del|n|react"));

    expect(await harness.store.listForUser(OWNER_ID)).toHaveLength(0);
    const edited = edits().at(-1)!;
    expect(String(edited.payload.text)).toContain("No subscriptions");
    expect(edited.payload.reply_markup).toBeUndefined();
  });

  test("stale lib button (sub removed elsewhere) says so and shows the list", async () => {
    await subscribe("sub|n|react|patch");
    await harness.store.remove(OWNER_ID, { source: "npm", id: "react" });
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, "lib|n|react"));

    const edited = edits().at(-1)!;
    expect(String(edited.payload.text)).toContain("No subscriptions");
  });

  test("re-sending a tracked link shows current state and reopens the picker", async () => {
    await subscribe("sub|n|react|minor");
    await harness.bot.handleUpdate(textUpdate(OWNER_ID, "react"));

    const picker = sentMessages(harness.calls).at(-1)!;
    expect(String(picker.payload.text)).toContain("Already tracking");
    expect(String(picker.payload.text)).toContain("minor");
    expect(keyboardOf(picker)[0]![0]!.callback_data).toBe("sub|n|react|major");
  });

  test("picking a new level from the reopened picker updates in place", async () => {
    await subscribe("sub|n|react|minor");
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, "sub|n|react|patch"));

    const subs = await harness.store.listForUser(OWNER_ID);
    expect(subs).toHaveLength(1);
    expect(subs[0]!.level).toBe("patch");
  });
});

describe("subscribe flow", () => {
  test("npm link replies with current version and level picker", async () => {
    await harness.bot.handleUpdate(textUpdate(OWNER_ID, "https://www.npmjs.com/package/react"));

    const messages = sentMessages(harness.calls);
    expect(messages).toHaveLength(1);
    const [picker] = messages;
    expect(String(picker!.payload.text)).toContain("react");
    expect(String(picker!.payload.text)).toContain("19.1.0");
    const keyboard = (
      picker!.payload.reply_markup as { inline_keyboard: { text: string; callback_data: string }[][] }
    ).inline_keyboard;
    expect(keyboard).toHaveLength(3);
    expect(keyboard.map((row) => row[0]!.callback_data)).toEqual([
      "sub|n|react|major",
      "sub|n|react|minor",
      "sub|n|react|patch",
    ]);
  });

  test("github link resolves through npm when the repo publishes there", async () => {
    await harness.bot.handleUpdate(textUpdate(OWNER_ID, "https://github.com/facebook/react"));
    const [picker] = sentMessages(harness.calls);
    expect(String(picker!.payload.text)).toContain("19.1.0");
    expect(
      (
        picker!.payload.reply_markup as { inline_keyboard: { text: string; callback_data: string }[][] }
      ).inline_keyboard[0]![0]!.callback_data,
    ).toBe("sub|n|react|major");
  });

  test("unknown library gets a not-found reply, no picker", async () => {
    await harness.bot.handleUpdate(textUpdate(OWNER_ID, "no-such-package-xyz"));
    const [reply] = sentMessages(harness.calls);
    expect(String(reply!.payload.text)).toContain("couldn't find");
    expect(reply!.payload.reply_markup).toBeUndefined();
  });

  test("tapping a level persists the subscription with the version as baseline", async () => {
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, "sub|n|react|minor"));

    const subs = await harness.store.listForUser(OWNER_ID);
    expect(subs).toHaveLength(1);
    expect(subs[0]).toEqual({
      userId: OWNER_ID,
      library: { source: "npm", id: "react" },
      displayName: "react",
      level: "minor",
      mutedUntil: null,
      lastNotifiedVersion: "19.1.0",
    });

    const edited = harness.calls.find((c) => c.method === "editMessageText");
    expect(edited).toBeDefined();
    expect(String(edited!.payload.text)).toContain("Tracking react");
    expect(String(edited!.payload.text)).toContain("minor and major releases, for example 19.2.0 or 20.0.0");
    expect(String(edited!.payload.text)).toContain("2026-09-11 at 12:00 (UTC)");
    expect(String(edited!.payload.text)).toContain("private Telegram chat");
  });

  test("github-only library persists with github source", async () => {
    await harness.bot.handleUpdate(textUpdate(OWNER_ID, "https://github.com/oven-sh/bun"));
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, "sub|g|oven-sh/bun|major"));

    const subs = await harness.store.listForUser(OWNER_ID);
    expect(subs[0]!.library).toEqual({ source: "github", id: "oven-sh/bun" });
    expect(subs[0]!.lastNotifiedVersion).toBe("bun-v1.2.0");
  });

  test("tapping a level twice updates rather than duplicates", async () => {
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, "sub|n|react|major"));
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, "sub|n|react|patch"));

    const subs = await harness.store.listForUser(OWNER_ID);
    expect(subs).toHaveLength(1);
    expect(subs[0]!.level).toBe("patch");
  });

  test("stranger tapping a callback gets no subscription", async () => {
    await harness.bot.handleUpdate(callbackUpdate(STRANGER_ID, "sub|n|react|major"));
    expect(await harness.store.listAll()).toHaveLength(0);
  });
});

test("long Maven coordinates can be subscribed, edited and removed through Telegram buttons", async () => {
  const input = "maven:org.springframework.boot:spring-boot-starter-oauth2-authorization-server";
  const { bot, calls, store } = makeTestBot({
    packages: { ...noPackages, async listVersions() { return ["1.2.0"]; } },
  });
  function lastMessage() {
    return calls.filter((call) => ["sendMessage", "editMessageText"].includes(call.method)).at(-1)!.payload;
  }
  async function tap(row: number, column: number) {
    const message = lastMessage();
    const { inline_keyboard } = message.reply_markup as { inline_keyboard: { callback_data: string }[][] };
    const data = inline_keyboard[row]![column]!.callback_data;
    expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
    const update = callbackUpdate(OWNER_ID, data);
    update.callback_query.message.text = String(message.text);
    await bot.handleUpdate(update);
  }
  await bot.handleUpdate(textUpdate(OWNER_ID, input));
  await tap(0, 0);
  expect((await store.listAll())[0]?.displayName).toBe(input);
  await bot.handleUpdate(textUpdate(OWNER_ID, "/list"));
  await tap(0, 0);
  await tap(0, 1);
  expect((await store.listAll())[0]?.level).toBe("minor");
  await tap(0, 0);
  await tap(0, 3);
  expect(await store.listAll()).toEqual([]);
});

describe("personal digest settings", () => {
  test("a time command and weekday buttons update one schedule, used in confirmations", async () => {
    await harness.bot.handleUpdate(textUpdate(OWNER_ID, "/schedule 08:47"));
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, "schedule|weekly"));
    expect(harness.calls.at(-1)?.payload.text).toContain("Which day");
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, "schedule|Monday"));
    await harness.bot.handleUpdate(textUpdate(OWNER_ID, "/schedule 28:15"));
    expect(harness.calls.at(-1)?.payload.text).toContain("24-hour");
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, "sub|n|react|minor"));
    expect(harness.calls.at(-1)?.payload.text).toContain("2026-09-14 at 08:47 (UTC)");
    expect(await harness.store.getSchedule(OWNER_ID)).toMatchObject({ frequency: "Monday", time: "08:47" });
  });

  test("digest buttons only manage that message's libraries and survive unsubscribe", async () => {
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, "sub|n|react|patch"));
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, "sub|g|oven-sh/bun|major"));
    const library = { source: "npm", id: "react" } as const;
    const id = await harness.store.saveDigestView(OWNER_ID, [library]);
    const key = "digest|" + id;
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, key));
    expect(harness.calls.at(-1)?.method).toBe("sendMessage");
    const menu = harness.calls.at(-1)?.payload.reply_markup;
    expect(menu).toEqual({ inline_keyboard: [[{ text: "react", callback_data: key + "|0" }]] });
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, key + "|0|minor"));
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, key + "|0|mute"));
    expect((await harness.store.listForUser(OWNER_ID))[0]).toMatchObject({
      level: "minor", lastNotifiedVersion: "19.1.0", mutedUntil: new Date("2026-09-18T12:00:00Z"),
    });
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, key + "|0|resume"));
    expect((await harness.store.listForUser(OWNER_ID))[0]?.mutedUntil).toBeNull();
    await harness.store.remove(OWNER_ID, library);
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, key + "|list"));
    expect(harness.calls.at(-1)?.payload.text).toContain("no longer track");
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, key + "|0|mute"));
    expect(await harness.store.listForUser(OWNER_ID)).toHaveLength(1);
    const foreign = await harness.store.saveDigestView(STRANGER_ID, [library]);
    await harness.bot.handleUpdate(callbackUpdate(OWNER_ID, "digest|" + foreign));
    expect(harness.calls.at(-1)?.payload.text).toContain("expired");
  });
});

test("a hosted timer failure preserves the edit and /schedule repairs it without replaying the subscription", async () => {
  let attempts = 0;
  const local = makeTestBot({ async syncTimer() { if (++attempts === 1) throw new Error("service unavailable"); } });
  await local.bot.handleUpdate(callbackUpdate(OWNER_ID, "sub|n|react|minor"));
  expect((await local.store.listForUser(OWNER_ID))).toHaveLength(1);
  expect(local.calls.at(-1)?.payload.text).toContain("Open /schedule to retry");
  await local.bot.handleUpdate(textUpdate(OWNER_ID, "/schedule"));
  expect(local.calls.at(-1)?.payload.text).toContain("15 minutes");
  expect(attempts).toBe(2);
});
