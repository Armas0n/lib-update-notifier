import type { LockingStore } from "../ports/subscriptions.ts";
import { dueInstant, localTime, pendingDay, type Schedule } from "./time.ts";

export interface HostedTimer {
  apply(userId: number, cron: string | null): Promise<void>;
}

/** Reuse one named timer. Its next occurrence is the stored deadline, including DST and retries. */
function wakeCron(schedule: Schedule, deadline: number, now: Date, zone: string): string {
  // An overdue slot needs a future minute while the provider installs the timer.
  const wake = new Date(Math.ceil(Math.max(deadline, now.getTime() + 1) / 60_000) * 60_000);
  const utcDay = wake.getUTCDay();
  let days = [utcDay];
  if (!schedule.retry && deadline > now.getTime()) {
    if (schedule.frequency === "daily") days = [0, 1, 2, 3, 4, 5, 6];
    if (schedule.frequency === "weekdays") {
      const { day } = localTime(wake, zone);
      const offset = utcDay - new Date(day + "T00:00:00Z").getUTCDay();
      days = [1, 2, 3, 4, 5].map(d => (d + offset + 7) % 7).sort();
    }
    // A time edit after today's delivery can place an otherwise valid occurrence before the intended date.
    for (let t = wake.getTime() - 86400000; t > now.getTime(); t -= 86400000) {
      const earlierDay = new Date(t).getUTCDay();
      if (earlierDay === utcDay) {
        // The same weekday is still ahead today, but this user consumed today's slot already.
        return `${wake.getUTCMinutes()} ${wake.getUTCHours()} ${wake.getUTCDate()} ${wake.getUTCMonth() + 1} *`;
      }
      if (days.includes(earlierDay)) days = [utcDay];
    }
  }
  const field = days.length === 7 ? "*" : days.join(",");
  return `${wake.getUTCMinutes()} ${wake.getUTCHours()} * * ${field}`;
}

export async function syncHostedTimer(store: LockingStore, timer: HostedTimer, userId: number, zone: string,
  now: () => Date, repair = false) {
  // Re-read after taking the same lock as delivery and edits. Older requests cannot reinstall an old time.
  const failure = await store.withUserLock(userId, async tx => {
    const active = (await tx.listForUser(userId)).length > 0;
    const schedule = await tx.getSchedule(userId);
    const time = now();
    if (active && !schedule.nextDay) {
      schedule.nextDay = pendingDay(schedule, localTime(time, zone).day);
      await tx.saveSchedule(userId, schedule);
    }
    const deadline = active ? dueInstant(schedule, time, zone) : null;
    const sameDeadline = deadline === (schedule.armedFor ?? null);
    // A run already in the provider's jitter window can still be on its way.
    if (!repair && sameDeadline && deadline !== null && deadline <= time.getTime()) return;
    const cron = deadline === null ? null : wakeCron(schedule, deadline, time, zone);
    if (!repair && sameDeadline && cron === (schedule.wakeCron ?? null)) return;
    if (repair || cron !== (schedule.wakeCron ?? null)) {
      try {
        await timer.apply(userId, cron);
      } catch (error) {
        // The provider might have accepted a write before the connection failed.
        // Commit the unknown state so even a subsequent revert reconciles it.
        await tx.setWakeCron(userId, "unknown", null);
        return { error };
      }
    }
    await tx.setWakeCron(userId, cron, deadline);
  });
  if (failure) throw failure.error;
}
