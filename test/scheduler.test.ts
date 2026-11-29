import { expect, spyOn, test } from "bun:test";
import { MemorySubscriptionStore } from "../src/adapters/memory-subscriptions.ts";
import { defaultSchedule, dueInstant } from "../src/digest/time.ts";
import { syncHostedTimer } from "../src/digest/wake.ts";
import { runWorker, ScheduleChanges } from "../src/digest/worker.ts";
import { vercelTimer } from "../src/adapters/vercel-timer.ts";
import { Schedules, SchedulesApiError } from "@vercel/schedules";
import type { Schedule as VercelSchedule } from "@vercel/schedules";
import { fakeGithub, fakeNpm, noPackages } from "./helpers/fakes.ts";

const sub = { userId: 42, library: { source: "npm", id: "vite" }, level: "minor", displayName: "vite", lastNotifiedVersion: "1.0.0" } as const;

test("Vercel reuses the timer, updates only on changed expressions and disarms the last subscription", async () => {
  const store = new MemorySubscriptionStore();
  const calls: (string | null)[] = [];
  const timer = { async apply(_id: number, cron: string | null) { calls.push(cron); } };
  const now = () => new Date("2026-09-01T00:00Z");
  const sync = () => syncHostedTimer(store, timer, 42, "Asia/Tokyo", now);
  await sync();
  await store.upsert(sub);
  await store.saveSchedule(42, { ...defaultSchedule, time: "05:15", frequency: "weekdays", nextDay: "2026-09-02" });
  await Promise.all([sync(), sync()]);
  expect(calls).toEqual(["15 20 * * 0,1,2,3,4"]);
  const current = await store.getSchedule(42);
  // Same first occurrence, different frequency.
  await store.saveSchedule(42, { ...current, frequency: "Wednesday" });
  await sync();
  expect(calls.at(-1)).toBe("15 20 * * 2");
  await store.remove(42, sub.library);
  await sync();
  await sync();
  expect(calls).toEqual(["15 20 * * 0,1,2,3,4", "15 20 * * 2", null]);
});

test("a month of daily completions leaves the same Vercel timer installed", async () => {
  const store = new MemorySubscriptionStore();
  await store.upsert(sub);
  const writes: (string | null)[] = [];
  const timer = { async apply(_id: number, cron: string | null) { writes.push(cron); } };
  for (let i = 1; i <= 31; i++) {
    const day = `2026-10-${String(i).padStart(2, "0")}`;
    await store.saveSchedule(42, { ...await store.getSchedule(42), nextDay: day });
    await syncHostedTimer(store, timer, 42, "UTC", () => new Date(day + "T00:05Z"));
  }
  expect(writes).toEqual(["0 12 * * *"]);
});

test("a failed provider write can be repaired and an overdue jitter window is not postponed by edits", async () => {
  const store = new MemorySubscriptionStore();
  await store.upsert(sub);
  await store.saveSchedule(42, { ...defaultSchedule, nextDay: "2026-09-01" });
  let attempts = 0;
  const timer = { async apply() { if (++attempts === 1) throw new Error("provider unavailable"); } };
  let now = new Date("2026-09-02T14:00Z");
  const sync = () => syncHostedTimer(store, timer, 42, "UTC", () => now);
  await expect(sync()).rejects.toThrow("provider unavailable");
  await sync();
  expect((await store.getSchedule(42)).wakeCron).toBe("1 14 * * 3");
  now = new Date("2026-09-02T14:02Z");
  await sync();
  expect(attempts).toBe(2);
});

test("calendar deadlines resolve skipped minutes, repeated hours and fractional timezone offsets", () => {
  const now = new Date("2026-01-01T00:00Z");
  function instant(day: string, time: string, zone: string) {
    return new Date(dueInstant({ ...defaultSchedule, nextDay: day, time }, now, zone)).toISOString();
  }
  expect(instant("2026-03-29", "01:00", "Europe/London")).toBe("2026-03-29T01:00:00.000Z");
  expect(instant("2026-03-29", "01:45", "Europe/London")).toBe("2026-03-29T01:00:00.000Z");
  expect(instant("2026-10-25", "01:30", "Europe/London")).toBe("2026-10-25T00:30:00.000Z");
  expect(instant("2026-11-09", "00:15", "Asia/Kathmandu")).toBe("2026-11-08T18:30:00.000Z");
});

test("sleeping worker wakes on an edit and recovers an overdue subscription without periodic reads", async () => {
  const store = new MemorySubscriptionStore();
  const seen = spyOn(store, "listUserIds");
  const changes = new ScheduleChanges();
  const stop = new AbortController();
  const notifications: string[] = [];
  const now = new Date("2026-09-01T12:00Z");
  const running = runWorker({
    store, clock: { now: () => now }, timeZone: "UTC", github: fakeGithub({}), packages: noPackages,
    npm: fakeNpm({ vite: { latest: "1.1.0", versions: ["1.0.0", "1.1.0"] } }),
    telegram: { async sendMessage(_id, text) { notifications.push(text); } },
  }, changes, stop.signal);
  try {
    await Bun.sleep(5);
    expect(seen).toHaveBeenCalledTimes(1);
    await store.upsert(sub);
    await store.saveSchedule(42, { ...defaultSchedule, nextDay: "2026-09-02" });
    changes.wake();
    await Bun.sleep(5);
    expect(seen).toHaveBeenCalledTimes(2);
    expect(notifications).toBeEmpty();
    await store.saveSchedule(42, { ...defaultSchedule, nextDay: "2026-09-01" });
    changes.wake();
    await Bun.sleep(10);
    expect(notifications).toHaveLength(1);
    expect((await store.getSchedule(42)).nextDay).toBe("2026-09-02");
  } finally { stop.abort(); await running; }
});

test("the Vercel adapter creates once, disables and enables the same named schedule", async () => {
  const current = { state: "active", expression: { type: "cron", cron: "0 12 * * *" }, timezone: "UTC",
    target: { type: "queue", topic: "library-digest" } } as VercelSchedule;
  const get = spyOn(Schedules, "get").mockRejectedValueOnce(new SchedulesApiError(404, "absent", { code: "not_found" }))
    .mockResolvedValue(current);
  const create = spyOn(Schedules, "create").mockResolvedValueOnce({ ...current, target: { type: "queue", topic: "library-digest" } });
  const update = spyOn(Schedules, "update").mockResolvedValue(current);
  const disable = spyOn(Schedules, "disable").mockResolvedValue(current);
  const enable = spyOn(Schedules, "enable").mockResolvedValue(current);
  try {
    await vercelTimer.apply(42, "0 12 * * *");
    await vercelTimer.apply(42, null);
    current.state = "inactive";
    await vercelTimer.apply(42, "0 8 * * 1");
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]?.[0]).toMatchObject({ name: "library-digest-42", jitter: 15 });
    expect(update.mock.calls[0]?.[0].expression).toEqual({ type: "cron", cron: "0 8 * * 1" });
    expect(disable.mock.calls[0]?.[0]).toEqual(enable.mock.calls[0]?.[0]);
  } finally {
    for (const mock of [get, create, update, disable, enable]) mock.mockRestore();
  }
});
