import { describe, expect, it } from "vite-plus/test";

import {
  formatLocalDateKeyFromMillis,
  formatWorklogHours,
  isSameLocalDate,
  isWorklogDueAtMillis,
  planDailyWorklogs,
} from "./fineJiraWorklogPlanner.ts";

describe("fineJiraWorklogPlanner", () => {
  it("allocates full 8h to a single active task when nothing logged today", () => {
    const plan = planDailyWorklogs({
      targetDailyHours: 8,
      granularityMinutes: 30,
      loggedBeforeSeconds: 0,
      candidates: [
        {
          issueKey: "FEAT-101",
          summary: "Daily workflow module",
          weight: 3,
          comment: "Implemented feature",
          alreadyLoggedToday: false,
        },
      ],
    });
    expect(plan.allocatedSeconds).toBe(8 * 3600);
    expect(plan.items).toHaveLength(1);
    expect(plan.items[0]?.timeSpentSeconds).toBe(8 * 3600);
  });

  it("splits remaining daily budget proportionally in 0.5h slots to total ~8h", () => {
    const plan = planDailyWorklogs({
      targetDailyHours: 8,
      granularityMinutes: 30,
      loggedBeforeSeconds: 2 * 3600,
      candidates: [
        {
          issueKey: "FEAT-101",
          summary: "Feature A",
          weight: 3,
          comment: "Work A",
          alreadyLoggedToday: false,
        },
        {
          issueKey: "FEAT-102",
          summary: "Feature B",
          weight: 1,
          comment: "Work B",
          alreadyLoggedToday: false,
        },
        {
          issueKey: "FEAT-103",
          summary: "Already logged",
          weight: 5,
          comment: "Done",
          alreadyLoggedToday: true,
        },
      ],
    });
    expect(plan.allocatedSeconds).toBe(6 * 3600);
    expect(plan.items.map((i) => [i.issueKey, i.timeSpentSeconds / 3600])).toEqual([
      ["FEAT-101", 4.5],
      ["FEAT-102", 1.5],
    ]);
  });

  it("returns empty plan when daily 8h target is already reached", () => {
    const plan = planDailyWorklogs({
      targetDailyHours: 8,
      granularityMinutes: 30,
      loggedBeforeSeconds: 8 * 3600,
      candidates: [
        {
          issueKey: "FEAT-101",
          summary: "Feature A",
          weight: 2,
          comment: "Work A",
          alreadyLoggedToday: false,
        },
      ],
    });
    expect(plan.allocatedSeconds).toBe(0);
    expect(plan.items).toEqual([]);
  });

  it("checks 17:30 workday schedule and deduplicates per local date", () => {
    const config = {
      enabled: true,
      accountId: "fineres-work",
      hour: 17,
      minute: 30,
      workdaysOnly: true,
      targetDailyHours: 8,
      granularityMinutes: 30,
    };
    const tuesday1729 = Date.parse("2026-12-08T17:29:00");
    const tuesday1730 = Date.parse("2026-12-08T17:30:00");
    const saturday1800 = Date.parse("2026-12-12T18:00:00");

    expect(isWorklogDueAtMillis(tuesday1729, config, null)).toBe(false);
    expect(isWorklogDueAtMillis(tuesday1730, config, null)).toBe(true);
    expect(
      isWorklogDueAtMillis(tuesday1730, config, formatLocalDateKeyFromMillis(tuesday1730)),
    ).toBe(false);
    expect(isWorklogDueAtMillis(saturday1800, config, null)).toBe(false);
    expect(isWorklogDueAtMillis(saturday1800, { ...config, workdaysOnly: false }, null)).toBe(true);
    expect(isWorklogDueAtMillis(tuesday1730, { ...config, enabled: false }, null)).toBe(false);
  });

  it("parses Jira Server +0800 timestamps and formats hours cleanly", () => {
    const dateKey = formatLocalDateKeyFromMillis(Date.parse("2026-12-08T17:30:00"));
    expect(isSameLocalDate("2026-12-08T17:30:00.000+0800", dateKey)).toBe(true);
    expect(isSameLocalDate("2026-12-07T17:30:00.000+0800", dateKey)).toBe(false);
    expect(formatWorklogHours(8 * 3600)).toBe("8h");
    expect(formatWorklogHours(4.5 * 3600)).toBe("4.5h");
  });
});
