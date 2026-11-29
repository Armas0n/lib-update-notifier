import { describe, expect, test } from "bun:test";
import type { Bot } from "grammy";

import { handleTelegramWebhook } from "../src/web/webhook.ts";
import { createBot } from "../src/bot.ts";
import { MemorySubscriptionStore } from "../src/adapters/memory-subscriptions.ts";
import type { Clock } from "../src/ports/clock.ts";
import { fakeGithub, fakeNpm, noPackages } from "./helpers/fakes.ts";

const TEST_BOT_INFO = {
  id: 1,
  is_bot: true,
  first_name: "TestBot",
  username: "lib_update_notifier_test_bot",
} as Bot["botInfo"];

const SECRET = "s3cret";
const OWNER_ID = 42;

function makeDeps() {
  const apiCalls: { method: string; payload: Record<string, unknown> }[] = [];
  const bot = createBot(
    "12345:fake-token",
    {
      timeZone: "UTC",
      allowedTelegramId: OWNER_ID,
      clock: { now: () => new Date("2026-09-13T11:00:00Z") } satisfies Clock,
      packages: noPackages,
      npm: fakeNpm({ react: { versions: ["19.1.0"], latest: "19.1.0" } }),
      github: fakeGithub({}),
      store: new MemorySubscriptionStore(),
    },
    TEST_BOT_INFO,
  );
  bot.api.config.use((_prev, method, payload) => {
    apiCalls.push({ method, payload: payload as Record<string, unknown> });
    return Promise.resolve({
      ok: true,
      result: { message_id: 1, chat: { id: OWNER_ID, type: "private" }, date: 0, text: "" },
    }) as ReturnType<never>;
  });
  return { deps: { secret: SECRET, getBot: async () => bot }, apiCalls };
}

function makeRes() {
  const state = { status: 0 };
  const res = {
    status(code: number) {
      state.status = code;
      return res;
    },
    send() {
      return res;
    },
    end() {
      return res;
    },
    json() {
      return res;
    },
  };
  return { res, state };
}

function updatePayload(text = "hello") {
  return {
    update_id: 1,
    message: {
      message_id: 1,
      from: { id: OWNER_ID, is_bot: false, first_name: "T" },
      chat: { id: OWNER_ID, type: "private" as const, first_name: "T" },
      date: 0,
      text,
      ...(text.startsWith("/")
        ? { entities: [{ offset: 0, length: text.length, type: "bot_command" as const }] }
        : {}),
    },
  };
}

describe("handleTelegramWebhook", () => {
  test("rejects non-POST", async () => {
    const { deps } = makeDeps();
    const { res, state } = makeRes();
    await handleTelegramWebhook({ method: "GET", headers: {}, body: {} }, res, deps);
    expect(state.status).toBe(405);
  });

  test("rejects a missing or wrong secret token", async () => {
    const { deps } = makeDeps();
    const noHeader = makeRes();
    await handleTelegramWebhook({ method: "POST", headers: {}, body: updatePayload() }, noHeader.res, deps);
    expect(noHeader.state.status).toBe(401);

    const wrongHeader = makeRes();
    await handleTelegramWebhook(
      { method: "POST", headers: { "x-telegram-bot-api-secret-token": "nope" }, body: updatePayload() },
      wrongHeader.res,
      deps,
    );
    expect(wrongHeader.state.status).toBe(401);
  });

  test("signed update is processed: owner's message reaches the Bot API", async () => {
    const { deps, apiCalls } = makeDeps();
    const { res, state } = makeRes();
    await handleTelegramWebhook(
      { method: "POST", headers: { "x-telegram-bot-api-secret-token": SECRET }, body: updatePayload() },
      res,
      deps,
    );
    expect(state.status).toBe(200);
    expect(apiCalls.map((c) => c.method)).toContain("sendMessage");
  });

  test("stranger's signed update gets the refusal and nothing more", async () => {
    const { deps, apiCalls } = makeDeps();
    const { state } = makeRes();
    const stranger = updatePayload();
    stranger.message.from!.id = 999;
    stranger.message.chat.id = 999;
    await handleTelegramWebhook(
      { method: "POST", headers: { "x-telegram-bot-api-secret-token": SECRET }, body: stranger },
      makeRes().res,
      deps,
    );
    expect(state.status).toBe(0); // handler wrote to its own res double
    expect(apiCalls).toHaveLength(1);
    expect(String(apiCalls[0]!.payload.text)).toContain("private bot");
  });

  test("a body that isn't an update is dropped with 200 (no handler matches)", async () => {
    const { deps, apiCalls } = makeDeps();
    const { res, state } = makeRes();
    await handleTelegramWebhook(
      { method: "POST", headers: { "x-telegram-bot-api-secret-token": SECRET }, body: { nonsense: true } },
      res,
      deps,
    );
    expect(state.status).toBe(200);
    expect(apiCalls).toHaveLength(0);
  });
});
