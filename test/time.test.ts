import { describe, expect, test } from "bun:test";
import { defaultSchedule, localTime, nextScheduledDay, pendingDay, schedulePreview } from "../src/digest/time.ts";

describe("digest calendar", () => {
  test("reads minutes across midnight in the configured timezone", () => {
    expect(localTime(new Date("2026-09-13T23:30:00Z"), "Europe/London")).toEqual({ day: "2026-09-14", time: "00:30" });
  });

  test("reads the same wall clock in summer and winter", () => {
    for (const iso of ["2026-09-13T11:00:00Z", "2026-11-08T12:00:00Z"]) {
      expect(localTime(new Date(iso), "Europe/London").time).toBe("12:00");
    }
  });

  test("selects the next weekday or weekly date at the chosen minute", () => {
    const friday = { day: "2026-09-11", time: "12:01" };
    expect(nextScheduledDay({ ...defaultSchedule, frequency: "weekdays" }, friday)).toBe("2026-09-14");
    expect(nextScheduledDay({ ...defaultSchedule, frequency: "Friday" }, friday)).toBe("2026-09-18");
    expect(nextScheduledDay({ ...defaultSchedule, frequency: "Friday", time: "12:01" }, friday)).toBe(friday.day);
    expect(nextScheduledDay({ ...defaultSchedule, lastDay: friday.day, time: "15:00" }, friday)).toBe("2026-09-12");
  });

  test("preserves a missed slot across a restart and shows it as due", () => {
    const schedule = { ...defaultSchedule, lastDay: "2026-09-01" };
    expect(pendingDay(schedule, "2026-09-14")).toBe("2026-09-02");
    expect(schedulePreview({ ...schedule, nextDay: "2026-09-02" }, { day: "2026-09-14", time: "11:00" }, "UTC")).toBe("due now");
  });
});
