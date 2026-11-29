import { beforeEach, describe, expect, test } from "bun:test";

import { runScheduledDigests, runDigest } from "../src/digest/engine.ts";
import { handleDigestRequest } from "../src/web/digest.ts";
import { MemorySubscriptionStore } from "../src/adapters/memory-subscriptions.ts";
import type { Clock } from "../src/ports/clock.ts";
import type { NpmPackage, NpmRegistry } from "../src/ports/npm-registry.ts";
import type { TelegramSender } from "../src/ports/telegram.ts";
import { fakeGithub, fakeNpm, noPackages } from "./helpers/fakes.ts";

const USER = 42;
const TZ = "Europe/London";

function mutableClock(start: string): Clock & { set(iso: string): void } {
  let now = new Date(start);
  return { now: () => now, set: (iso) => (now = new Date(iso)) };
}

function fakeTelegram() {
  const sent: { chatId: number; text: string }[] = [];
  const sender: TelegramSender = {
    async sendMessage(chatId, text) {
      sent.push({ chatId, text });
    },
  };
  return { sender, sent };
}

function makeHarness(opts: {
  npmPackages?: Record<string, NpmPackage | null>;
  githubSources?: Record<string, string[] | null>;
  now?: string;
}) {
  const store = new MemorySubscriptionStore();
  const telegram = fakeTelegram();
  const clock = mutableClock(opts.now ?? "2026-09-13T11:00:00Z"); // 12:00 London
  const deps = {
    store,
    packages: noPackages,
    npm: opts.npmPackages
      ? fakeNpm(opts.npmPackages)
      : fakeNpm({
          react: { versions: ["19.1.0", "19.2.0"], latest: "19.2.0" },
          stale: { versions: ["1.0.0", "1.0.1"], latest: "1.0.1" },
          ghost: null,
        }),
    github: fakeGithub({ versionSources: opts.githubSources ?? {} }),
    telegram: telegram.sender,
    clock,
    timeZone: TZ,
  };
  return { deps, store, sent: telegram.sent, clock };
}

async function seedSub(
  store: MemorySubscriptionStore,
  sub: {
    id: string;
    source?: "npm" | "github";
    level?: "major" | "minor" | "patch";
    baseline: string;
  },
) {
  await store.upsert({
    userId: USER,
    library: { source: sub.source ?? "npm", id: sub.id },
    displayName: sub.id,
    level: sub.level ?? "patch",
    lastNotifiedVersion: sub.baseline,
  });
}

let h: ReturnType<typeof makeHarness>;

beforeEach(() => {
  h = makeHarness({});
});

describe("runDigest", () => {
  test("matching release produces one digest line with jump, level and link", async () => {
    await seedSub(h.store, { id: "react", level: "minor", baseline: "19.1.0" });

    const report = await runDigest(h.deps);

    expect(report).toEqual({ usersChecked: 1, messagesSent: 1, matched: 1, problems: 0 });
    expect(h.sent).toHaveLength(1);
    const message = h.sent[0]!;
    expect(message.chatId).toBe(USER);
    expect(message.text).toContain("Library digest");
    expect(message.text).toContain("react 19.1.0 → 19.2.0 (minor)");
    expect(message.text).toContain('href="https://www.npmjs.com/package/react/v/19.2.0"');

    const updated = (await h.store.listAll())[0]!;
    expect(updated.lastNotifiedVersion).toBe("19.2.0");
  });

  test("below-threshold window sends nothing but advances the baseline", async () => {
    await seedSub(h.store, { id: "stale", level: "major", baseline: "1.0.0" }); // 1.0.1 is a patch

    const report = await runDigest(h.deps);

    expect(report.messagesSent).toBe(0);
    expect(h.sent).toHaveLength(0);
    expect((await h.store.listAll())[0]!.lastNotifiedVersion).toBe("1.0.1");
  });

  test("nothing new at all: silence and untouched baseline", async () => {
    await seedSub(h.store, { id: "stale", level: "patch", baseline: "1.0.1" });

    await runDigest(h.deps);

    expect(h.sent).toHaveLength(0);
    expect((await h.store.listAll())[0]!.lastNotifiedVersion).toBe("1.0.1");
  });

  test("vanished npm package lands in the persistent problems section", async () => {
    await seedSub(h.store, { id: "ghost", baseline: "0.1.0" });

    const report = await runDigest(h.deps);

    expect(report.problems).toBe(1);
    expect(h.sent[0]!.text).toContain("⚠️ <b>Problems</b>");
    expect(h.sent[0]!.text).toContain("ghost — not found");
    expect((await h.store.listAll())[0]!.lastNotifiedVersion).toBe("0.1.0"); // unchanged
  });

  test("deleted github repo lands in problems", async () => {
    const local = makeHarness({ githubSources: {} }); // no entry = repo gone
    await seedSub(local.store, { id: "some/ghost", source: "github", baseline: "v1.0.0" });

    await runDigest(local.deps);

    expect(local.sent[0]!.text).toContain("some/ghost — not found");
  });

  test("github tags release links to the tag page", async () => {
    const local = makeHarness({
      githubSources: { "oven-sh/bun": ["bun-v1.2.0", "bun-v1.3.0"] },
    });
    await seedSub(local.store, {
      id: "oven-sh/bun",
      source: "github",
      level: "minor",
      baseline: "bun-v1.2.0",
    });

    await runDigest(local.deps);

    expect(local.sent[0]!.text).toContain(
      'href="https://github.com/oven-sh/bun/releases/tag/bun-v1.3.0"',
    );
    expect(local.sent[0]!.text).toContain("bun-v1.2.0 → bun-v1.3.0 (minor)");
  });

  test("network failure is skipped silently — no message, no problem, no advance", async () => {
    const failing: NpmRegistry = {
      async getPackage() {
        throw new Error("ECONNRESET");
      },
    };
    await seedSub(h.store, { id: "react", baseline: "19.1.0" });
    h.deps.npm = failing;

    const report = await runDigest(h.deps);

    expect(report).toEqual({ usersChecked: 1, messagesSent: 0, matched: 0, problems: 0 });
    expect(h.sent).toHaveLength(0);
    expect((await h.store.listAll())[0]!.lastNotifiedVersion).toBe("19.1.0");
  });

  test("matching + problem subs share one message", async () => {
    await seedSub(h.store, { id: "react", level: "patch", baseline: "19.1.0" });
    await seedSub(h.store, { id: "ghost", baseline: "0.1.0" });

    const report = await runDigest(h.deps);

    expect(report.messagesSent).toBe(1);
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]!.text).toContain("react 19.1.0 → 19.2.0 (minor)");
    expect(h.sent[0]!.text).toContain("ghost — not found");
  });

  test("a failed Telegram send keeps the baseline so nothing is lost", async () => {
    await seedSub(h.store, { id: "react", level: "minor", baseline: "19.1.0" });
    h.deps.telegram = {
      async sendMessage() {
        throw new Error("429 Too Many Requests");
      },
    };

    const report = await runDigest(h.deps);

    expect(report.messagesSent).toBe(0);
    expect((await h.store.listAll())[0]!.lastNotifiedVersion).toBe("19.1.0");
  });

  test("a failed send for one user doesn't block another user", async () => {
    await seedSub(h.store, { id: "react", level: "minor", baseline: "19.1.0" });
    await h.store.upsert({
      userId: 7,
      library: { source: "npm", id: "stale" },
      displayName: "stale",
      level: "patch",
      lastNotifiedVersion: "1.0.0",
    });
    const seen: number[] = [];
    h.deps.telegram = {
      async sendMessage(chatId) {
        seen.push(chatId);
        if (chatId === USER) throw new Error("boom");
      },
    };

    const report = await runDigest(h.deps);

    expect(seen.sort((a, b) => a - b)).toEqual([7, USER]);
    expect(report.messagesSent).toBe(1);
    expect((await h.store.listAll()).find((s) => s.userId === 7)!.lastNotifiedVersion).toBe("1.0.1");
    expect((await h.store.listAll()).find((s) => s.userId === USER)!.lastNotifiedVersion).toBe("19.1.0");
  });
});

describe("runScheduledDigests", () => {
  test("runs at noon local time and records the day", async () => {
    await seedSub(h.store, { id: "react", level: "minor", baseline: "19.1.0" });

    const report = await runScheduledDigests(h.deps);

    expect(report.messagesSent).toBe(1);
    expect((await h.store.getSchedule(USER)).lastDay).toBe("2026-09-13");
  });

  test("a second hit in the same window is a no-op (idempotent for cron)", async () => {
    await seedSub(h.store, { id: "react", level: "minor", baseline: "19.1.0" });
    await runScheduledDigests(h.deps);
    // Window advances, a new release appears, but the day is already done.
    h.clock.set("2026-09-13T11:30:00Z");

    const report = await runScheduledDigests(h.deps);

    expect(report.messagesSent).toBe(0);
    expect(h.sent).toHaveLength(1); // only the first run sent
  });

  test("next day at noon runs again", async () => {
    await seedSub(h.store, { id: "react", level: "minor", baseline: "19.1.0" });
    await runScheduledDigests(h.deps);
    h.clock.set("2026-09-14T11:00:00Z"); // next day, noon London

    const report = await runScheduledDigests(h.deps);

    expect(report.messagesSent).toBe(0); // nothing new
    expect((await h.store.getSchedule(USER)).lastDay).toBe("2026-09-14");
  });

  test("before the scheduled minute: nothing happens", async () => {
    h.clock.set("2026-09-13T09:00:00Z"); // 10:00 London
    await seedSub(h.store, { id: "react", level: "minor", baseline: "19.1.0" });

    const report = await runScheduledDigests(h.deps);

    expect(report.messagesSent).toBe(0);
    expect(h.sent).toHaveLength(0);
    expect((await h.store.getSchedule(USER)).lastDay).toBeNull();
  });

  test("DST: winter noon London is 12:00 UTC", async () => {
    h.clock.set("2026-11-08T12:00:00Z");
    await seedSub(h.store, { id: "react", level: "minor", baseline: "19.1.0" });

    const report = await runScheduledDigests(h.deps);

    expect(report.usersChecked).toBe(1);
    expect((await h.store.getSchedule(USER)).lastDay).toBe("2026-11-08");
  });
});

describe("handleDigestRequest", () => {
  test("gated path runs the daily logic and reports not forced", async () => {
    await seedSub(h.store, { id: "react", level: "minor", baseline: "19.1.0" }); // 12:00 London

    const { status, body } = await handleDigestRequest(h.deps);

    expect(status).toBe(200);
    expect(body.forced).toBe(false);
    expect(body.messagesSent).toBe(1);
  });

  test("outside the window the gated path no-ops", async () => {
    h.clock.set("2026-09-13T09:00:00Z");
    await seedSub(h.store, { id: "react", level: "minor", baseline: "19.1.0" });

    const { body } = await handleDigestRequest(h.deps);

    expect(body.messagesSent).toBe(0);
    expect(h.sent).toHaveLength(0);
  });

  test("forced path ignores the window entirely", async () => {
    h.clock.set("2026-09-13T09:00:00Z"); // 10:00 London, outside window
    await seedSub(h.store, { id: "react", level: "minor", baseline: "19.1.0" });

    const { body } = await handleDigestRequest(h.deps, { force: true });

    expect(body.forced).toBe(true);
    expect(body.messagesSent).toBe(1);
    expect((await h.store.getSchedule(USER)).lastDay).toBeNull(); // force doesn't consume the day
  });
});

describe("durable scheduling", () => {
  test("a missed weekly slot is delivered once on restart, including overlapping ticks", async () => {
    await seedSub(h.store, { id: "react", baseline: "19.1.0" });
    await h.store.saveSchedule(USER, { frequency: "Friday", time: "09:15", lastDay: null, nextDay: "2026-09-04" });
    await Promise.all([runScheduledDigests(h.deps), runScheduledDigests(h.deps)]);
    expect(h.sent).toHaveLength(1);
    expect(await h.store.getSchedule(USER)).toMatchObject({ nextDay: "2026-09-18", lastDay: "2026-09-13" });
  });

  test("an unavailable registry can recover on the same scheduled day", async () => {
    await seedSub(h.store, { id: "react", baseline: "19.1.0" });
    const npm = h.deps.npm;
    h.deps.npm = { async getPackage() { throw new Error("timeout"); } };
    await runScheduledDigests(h.deps);
    expect((await h.store.getSchedule(USER)).lastDay).toBeNull();
    h.deps.npm = npm;
    h.clock.set("2026-09-13T11:15:00Z");
    await runScheduledDigests(h.deps);
    expect(h.sent).toHaveLength(1);
  });

  test("a failed send waits for backoff even if another trigger arrives early", async () => {
    await seedSub(h.store, { id: "react", baseline: "19.1.0" });
    await h.store.saveSchedule(USER, { frequency: "daily", time: "12:01", lastDay: null, nextDay: "2026-09-13" });
    await runScheduledDigests(h.deps);
    expect(h.sent).toHaveLength(0);
    h.clock.set("2026-09-13T11:01:00Z");
    const telegram = h.deps.telegram;
    h.deps.telegram = { async sendMessage() { throw new Error("unavailable"); } };
    await runScheduledDigests(h.deps);
    expect((await h.store.getSchedule(USER)).lastDay).toBeNull();
    h.deps.telegram = telegram;
    h.clock.set("2026-09-13T11:02:00Z");
    await runScheduledDigests(h.deps);
    expect(h.sent).toHaveLength(0);
    h.clock.set("2026-09-13T11:16:00Z");
    await runScheduledDigests(h.deps);
    expect(h.sent).toHaveLength(1);
  });

  test("spring clock gap runs on first available minute and autumn repeated hour runs once", async () => {
    for (const [day, ticks] of [
      ["2026-03-29", ["2026-03-29T00:59Z", "2026-03-29T01:00Z"]],
      ["2026-10-25", ["2026-10-25T00:29Z", "2026-10-25T00:30Z", "2026-10-25T01:30Z"]],
    ] as const) {
      const local = makeHarness({});
      await seedSub(local.store, { id: "ghost", baseline: "1.0.0" });
      await local.store.saveSchedule(USER, { frequency: "daily", time: "01:30", lastDay: null, nextDay: day });
      for (const [i, tick] of ticks.entries()) {
        local.clock.set(tick);
        await runScheduledDigests(local.deps);
        expect(local.sent).toHaveLength(i === 0 ? 0 : 1);
      }
    }
  });

  test("the digest menu covers matches and problems, excludes quiet and muted libraries", async () => {
    for (const [id, baseline] of [["react", "19.1.0"], ["ghost", "1.0.0"], ["stale", "1.0.1"]] as const) {
      await seedSub(h.store, { id, baseline });
    }
    const react = { source: "npm", id: "react" } as const;
    const ghost = { source: "npm", id: "ghost" } as const;
    await h.store.setMute(USER, react, new Date("2026-09-20T11:00Z"));
    const views: unknown[] = [];
    h.deps.telegram = { async sendMessage(chatId, _text, keyboard) {
      const data = keyboard![0]![0]!.callback_data;
      expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
      views.push(await h.store.getDigestView(chatId, data.split("|")[1]!));
    } };
    await runScheduledDigests(h.deps);
    h.clock.set("2026-09-20T11:00Z");
    await runScheduledDigests(h.deps);
    expect(views).toEqual([[ghost], [react, ghost]]);
    expect((await h.store.listForUser(USER))[0]?.lastNotifiedVersion).toBe("19.2.0");
  });
});

test("three failed attempts consume one slot and preserve the baseline, including after duplicate triggers", async () => {
  await seedSub(h.store, { id: "react", baseline: "19.1.0" });
  let sends = 0;
  h.deps.telegram = { async sendMessage() { sends++; throw new Error("offline"); } };
  const run = () => runScheduledDigests(h.deps);
  await run();
  expect((await h.store.getSchedule(USER)).retry?.at).toBe("2026-09-13T11:15:00.000Z");
  h.clock.set("2026-09-13T11:15Z");
  await Promise.all([run(), run()]);
  expect((await h.store.getSchedule(USER)).retry?.at).toBe("2026-09-13T12:15:00.000Z");
  h.clock.set("2026-09-13T12:15Z");
  await Promise.all([run(), run()]);
  expect(sends).toBe(3);
  expect(await h.store.getSchedule(USER)).toMatchObject({ nextDay: "2026-09-14", retry: null });
  expect((await h.store.listForUser(USER))[0]?.lastNotifiedVersion).toBe("19.1.0");
});

test("jitter crossing midnight keeps the next evening's slot", async () => {
  await seedSub(h.store, { id: "react", baseline: "19.1.0" });
  await h.store.saveSchedule(USER, { frequency: "daily", time: "23:55", nextDay: "2026-09-13", lastDay: null });
  h.clock.set("2026-09-13T23:05Z"); // 00:05 on the 14th in London
  await runScheduledDigests(h.deps);
  expect(h.sent).toHaveLength(1);
  expect((await h.store.getSchedule(USER)).nextDay).toBe("2026-09-14");
});
