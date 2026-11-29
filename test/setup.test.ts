import { afterEach, expect, spyOn, test } from "bun:test";

import setup from "../api/setup.ts";
import type { ApiResponse } from "../src/web/http.ts";

const settings = {
  BOT_TOKEN: "test:token",
  DATABASE_URL: "postgres://localhost/test",
  ALLOWED_TELEGRAM_ID: "42",
  WEBHOOK_SECRET: "test-webhook",
  CRON_SECRET: "test-cron",
  VERCEL_ENV: "production",
  VERCEL_PROJECT_PRODUCTION_URL: "deployment.example",
};
const previous = new Map(Object.keys(settings).map((key) => [key, process.env[key]]));

afterEach(() => {
  for (const [key, value] of previous) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function response() {
  const res = {
    code: 0,
    setHeader() {},
    status(code: number) { this.code = code; return this; },
    end() {},
    json() {},
  } satisfies ApiResponse & { code: number };
  return res;
}

test("setup registers the configured deployment over HTTPS", async () => {
  Object.assign(process.env, settings);
  const fetcher = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ ok: true }))
    .mockResolvedValueOnce(Response.json({ ok: true, result: {} }));
  try {
    const res = response();
    await setup({
      method: "POST", body: {}, query: {},
      headers: { authorization: "Bearer test-cron", host: "alias.example" },
    }, res);
    expect(res.code).toBe(200);
    const payload = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
    expect(payload.url).toBe("https://deployment.example/api/webhook");
  } finally {
    fetcher.mockRestore();
  }
});

test("setup accepts only POST", async () => {
  const res = response();
  await setup({ method: "GET", body: {}, query: {}, headers: {} }, res);
  expect(res.code).toBe(405);
});
