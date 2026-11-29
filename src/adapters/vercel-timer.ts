import { Schedules, SchedulesApiError } from "@vercel/schedules";
import type { HostedTimer } from "../digest/wake.ts";

export const digestTopic = "library-digest";
export function timerName(userId: number) { return `library-digest-${userId}`; }

export const vercelTimer: HostedTimer = {
  async apply(userId, cron) {
    const id = { name: timerName(userId) };
    let current;
    try {
      current = await Schedules.get(id);
    } catch (error) {
      if (!(error instanceof SchedulesApiError && error.code === "not_found")) throw error;
    }
    if (!cron) {
      if (current?.state === "active") await Schedules.disable(id);
      return;
    }
    const timing = { expression: { type: "cron" as const, cron }, timezone: "UTC", jitter: 15 };
    const target = { topic: digestTopic };
    if (!current) {
      await Schedules.create({ ...id, ...timing, target });
      return;
    }
    if (current.expression.type !== "cron" || current.expression.cron !== cron ||
        current.timezone !== "UTC" || current.target.type !== "queue" || current.target.topic !== digestTopic) {
      await Schedules.update({ ...id, ...timing, target });
    }
    if (current.state === "inactive") await Schedules.enable(id);
  },
};
