import { afterEach, describe, expect, test } from "bun:test";

import { loadConfig } from "../src/config.ts";

const KEYS = ["BOT_TOKEN", "ALLOWED_TELEGRAM_ID", "DATABASE_URL", "DIGEST_TZ", "GITHUB_TOKEN"] as const;

function setEnv(values: Partial<Record<(typeof KEYS)[number], string>>) {
  for (const key of KEYS) {
    if (values[key] === undefined) delete process.env[key];
    else process.env[key] = values[key]!;
  }
}

afterEach(() => setEnv({}));

describe("loadConfig", () => {
  test("loads values when all env vars are present", () => {
    setEnv({
      BOT_TOKEN: "123:abc",
      ALLOWED_TELEGRAM_ID: "42",
      DATABASE_URL: "postgres://x",
      DIGEST_TZ: "Europe/Moscow",
    });
    expect(loadConfig()).toEqual({
      botToken: "123:abc",
      allowedTelegramId: 42,
      databaseUrl: "postgres://x",
      digestTz: "Europe/Moscow",
      githubToken: undefined,
    });
  });

  test("digest timezone defaults to UTC", () => {
    setEnv({ BOT_TOKEN: "123:abc", ALLOWED_TELEGRAM_ID: "42", DATABASE_URL: "postgres://x" });
    expect(loadConfig().digestTz).toBe("UTC");
  });

  test("fails fast naming the missing var", () => {
    setEnv({ BOT_TOKEN: "123:abc" });
    expect(() => loadConfig()).toThrow("ALLOWED_TELEGRAM_ID");
  });

  test("rejects a non-numeric Telegram ID", () => {
    setEnv({ BOT_TOKEN: "123:abc", ALLOWED_TELEGRAM_ID: "not-a-number" });
    expect(() => loadConfig()).toThrow("ALLOWED_TELEGRAM_ID");
  });
});
