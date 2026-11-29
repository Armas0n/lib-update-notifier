import { Temporal } from "@js-temporal/polyfill";

export const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export type Frequency = "daily" | "weekdays" | typeof weekdays[number];
export interface Schedule {
  frequency: Frequency;
  time: string;
  nextDay: string | null;
  lastDay: string | null;
  retry?: { at: string; attempt: number } | null;
  wakeCron?: string | null;
  armedFor?: number | null;
}
export const defaultSchedule: Schedule = { frequency: "daily", time: "12:00", nextDay: null, lastDay: null };

export function isFrequency(value: string): value is Frequency {
  return value === "daily" || value === "weekdays" || weekdays.some(day => day === value);
}

export function isTime(value: string): boolean {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function localTime(now: Date, timeZone: string) {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map(p => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

// Iterate local calendar dates using UTC arithmetic, independent of the host timezone or DST.
function matchingDay(day: string, frequency: Frequency, includeToday: boolean): string {
  const date = new Date(day + "T00:00:00Z");
  if (!includeToday) date.setUTCDate(date.getUTCDate() + 1);
  while (true) {
    const weekday = date.getUTCDay();
    if (frequency === "daily" || weekdays[weekday] === frequency ||
        (frequency === "weekdays" && weekday >= 1 && weekday <= 5)) {
      return date.toISOString().slice(0, 10);
    }
    date.setUTCDate(date.getUTCDate() + 1);
  }
}

export function nextScheduledDay(schedule: Schedule, local: ReturnType<typeof localTime>): string {
  return matchingDay(local.day, schedule.frequency, local.time <= schedule.time && schedule.lastDay !== local.day);
}

/** Existing installs resume from their last completed day. A brand-new legacy row starts today. */
export function pendingDay(schedule: Schedule, today: string): string {
  return schedule.nextDay ?? matchingDay(schedule.lastDay ?? today, schedule.frequency, !schedule.lastDay);
}

export function schedulePreview(schedule: Schedule, local: ReturnType<typeof localTime>, zone: string): string {
  if (schedule.retry) {
    const retry = localTime(new Date(schedule.retry.at), zone);
    return `retry on ${retry.day} at ${retry.time} (${zone})`;
  }
  const day = schedule.nextDay ?? (schedule.lastDay ? pendingDay(schedule, local.day) : nextScheduledDay(schedule, local));
  if (day < local.day || (day === local.day && schedule.time < local.time)) return "due now";
  return `${day} at ${schedule.time} (${zone})`;
}

/** Absolute deadline shared by sleeping workers, hosted timers and the delivery gate. */
export function dueInstant(schedule: Schedule, now: Date, zone: string): number {
  if (schedule.retry) return Date.parse(schedule.retry.at);
  const day = pendingDay(schedule, localTime(now, zone).day);
  const wall = Temporal.PlainDateTime.from(day + "T" + schedule.time);
  const instant = wall.toZonedDateTime(zone, { disambiguation: "compatible" });
  if (!instant.toPlainDateTime().equals(wall)) {
    // A spring gap starts delivery at the first real minute following the jump.
    return instant.add({ nanoseconds: 1 }).getTimeZoneTransition("previous")!.epochMilliseconds;
  }
  return instant.epochMilliseconds;
}
