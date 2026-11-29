import { afterEach, expect, spyOn, test } from "bun:test";

import digest from "../api/digest.ts";
import * as context from "../src/context.ts";
import type { ApiResponse } from "../src/web/http.ts";

const previousSecret = process.env.CRON_SECRET;
afterEach(() => {
  if (previousSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = previousSecret;
});

test.each([{}, { force: "1" }])("digest requires the configured secret for %p", async (query) => {
  const createApp = spyOn(context, "createApp").mockImplementation(() => {
    throw new Error("Unexpected application initialization");
  });
  const res = {
    code: 0,
    setHeader() {},
    status(code: number) { this.code = code; return this; },
    end() {},
    json() { throw new Error("Unexpected digest report"); },
  } satisfies ApiResponse & { code: number };

  try {
    process.env.CRON_SECRET = "test-cron";
    for (const authorization of [undefined, "Bearer other"]) {
      await digest({ method: "GET", query, headers: { authorization }, body: undefined }, res);
      expect(res.code).toBe(401);
    }
    delete process.env.CRON_SECRET;
    await digest({ method: "GET", query, headers: {}, body: undefined }, res);
    expect(res.code).toBe(503);
    expect(createApp).not.toHaveBeenCalled();
  } finally {
    createApp.mockRestore();
  }
});
