import { setTimeout as sleep } from "node:timers/promises";
import { dueInstant } from "./time.ts";
import { runScheduledDigests, type DigestDeps } from "./engine.ts";

/** Listeners rotate the signal on each committed edit. Capture it before reading the plan. */
export class ScheduleChanges {
  private event = new AbortController();

  get signal() { return this.event.signal; }
  wake = () => {
    const previous = this.event;
    this.event = new AbortController();
    previous.abort();
  };
}

async function earliestDeadline(deps: DigestDeps): Promise<number | null> {
  const now = deps.clock.now();
  let earliest: number | null = null;
  for (const userId of await deps.store.listUserIds()) {
    const schedule = await deps.store.getSchedule(userId);
    if (!schedule.nextDay) return now.getTime(); // Persist the initial slot before sleeping.
    const deadline = dueInstant(schedule, now, deps.timeZone);
    if (earliest === null || deadline < earliest) earliest = deadline;
  }
  return earliest;
}

async function waitForWake(ms: number | null, signal: AbortSignal) {
  if (signal.aborted) return;
  if (ms === null) {
    await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    return;
  }
  try { await sleep(Math.min(ms, 2_147_483_647), undefined, { signal }); }
  catch (error) { if (!signal.aborted) throw error; }
}

export async function runWorker(deps: DigestDeps, changes: ScheduleChanges, stop: AbortSignal) {
  while (!stop.aborted) {
    const signal = AbortSignal.any([stop, changes.signal]);
    const deadline = await earliestDeadline(deps);
    if (signal.aborted) continue;
    const delay = deadline === null ? null : deadline - deps.clock.now().getTime();
    if (delay !== null && delay <= 0) await runScheduledDigests(deps);
    else await waitForWake(delay, signal);
  }
}
