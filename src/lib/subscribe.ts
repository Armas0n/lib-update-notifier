import type { LockingStore, Subscription } from "../ports/subscriptions.ts";
import { localTime, nextScheduledDay, pendingDay } from "../digest/time.ts";

/** The picker and CLI both start tracking from the resolved version and arm the first check. */
export function subscribe(store: LockingStore, sub: Subscription, now: Date, zone: string) {
  return store.withUserLock(sub.userId, async tx => {
    await tx.upsert(sub);
    await tx.setMute(sub.userId, sub.library, null);
    const schedule = await tx.getSchedule(sub.userId);
    if (!schedule.nextDay) {
      const local = localTime(now, zone);
      schedule.nextDay = schedule.lastDay ? pendingDay(schedule, local.day) : nextScheduledDay(schedule, local);
      await tx.saveSchedule(sub.userId, schedule);
    }
    return schedule;
  });
}
