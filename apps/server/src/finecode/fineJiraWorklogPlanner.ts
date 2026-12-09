import type { FineJiraWorklogConfig } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

export interface DailyWorklogCandidate {
  readonly issueKey: string;
  readonly summary: string;
  readonly weight: number;
  readonly comment: string;
  readonly alreadyLoggedToday: boolean;
}

export interface PlannedDailyWorklogItem {
  readonly issueKey: string;
  readonly summary: string;
  readonly timeSpentSeconds: number;
  readonly comment: string;
}

export interface PlannedDailyWorklogResult {
  readonly remainingBeforeCapSeconds: number;
  readonly allocatedSeconds: number;
  readonly items: ReadonlyArray<PlannedDailyWorklogItem>;
}

const localZone = DateTime.zoneMakeLocal();

function toLocalParts(epochMs: number) {
  return DateTime.toParts(DateTime.setZone(DateTime.makeUnsafe(epochMs), localZone));
}

export function formatLocalDateKeyFromMillis(epochMs: number): string {
  const parts = toLocalParts(epochMs);
  const y = parts.year;
  const m = String(parts.month).padStart(2, "0");
  const d = String(parts.day).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function isLocalWorkdayAtMillis(epochMs: number): boolean {
  const { weekDay } = toLocalParts(epochMs);
  // DateTime parts weekDay: 0 = Sunday, 1 = Monday ... 5 = Friday, 6 = Saturday.
  return weekDay >= 1 && weekDay <= 5;
}

export function isWorklogDueAtMillis(
  epochMs: number,
  config: FineJiraWorklogConfig,
  lastRunDate: string | null,
): boolean {
  if (!config.enabled) return false;
  if (config.workdaysOnly && !isLocalWorkdayAtMillis(epochMs)) return false;
  const todayKey = formatLocalDateKeyFromMillis(epochMs);
  if (lastRunDate === todayKey) return false;
  const parts = toLocalParts(epochMs);
  const currentMinutes = parts.hour * 60 + parts.minute;
  const targetMinutes = config.hour * 60 + config.minute;
  return currentMinutes >= targetMinutes;
}

export function isSameLocalDate(timestamp: string, dateKey: string): boolean {
  const normalized = timestamp.trim().replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  const parsed = Date.parse(normalized);
  if (!Number.isFinite(parsed)) {
    return timestamp.trim().slice(0, 10) === dateKey;
  }
  return formatLocalDateKeyFromMillis(parsed) === dateKey;
}

export function formatWorklogHours(seconds: number): string {
  const hours = Math.round((seconds / 3600) * 10) / 10;
  return Number.isInteger(hours) ? `${hours}h` : `${hours.toFixed(1)}h`;
}

export function planDailyWorklogs(input: {
  readonly targetDailyHours: number;
  readonly granularityMinutes: number;
  readonly loggedBeforeSeconds: number;
  readonly candidates: ReadonlyArray<DailyWorklogCandidate>;
}): PlannedDailyWorklogResult {
  const granularitySeconds = Math.max(300, Math.round(input.granularityMinutes * 60));
  const targetSeconds = Math.max(granularitySeconds, Math.round(input.targetDailyHours * 3600));
  const remainingRaw = Math.max(0, targetSeconds - Math.max(0, input.loggedBeforeSeconds));
  const totalSlots = Math.round(remainingRaw / granularitySeconds);

  const eligible = input.candidates
    .filter((c) => !c.alreadyLoggedToday)
    .map((c) => ({
      ...c,
      weight: Number.isFinite(c.weight) && c.weight > 0 ? c.weight : 1,
    }))
    .sort((a, b) => b.weight - a.weight || a.issueKey.localeCompare(b.issueKey));

  if (totalSlots <= 0 || eligible.length === 0) {
    return {
      remainingBeforeCapSeconds: remainingRaw,
      allocatedSeconds: 0,
      items: [],
    };
  }

  // If there are more tasks than granularity slots, allocate 1 slot each to top-weighted tasks.
  const active = totalSlots < eligible.length ? eligible.slice(0, totalSlots) : eligible;
  const totalWeight = active.reduce((sum, item) => sum + item.weight, 0);

  const slotsByIndex = active.map(() => 1);
  let leftoverSlots = totalSlots - active.length;

  if (leftoverSlots > 0) {
    const exactExtras = active.map((item) => (item.weight / totalWeight) * leftoverSlots);
    const floorExtras = exactExtras.map((v) => Math.floor(v));
    for (let i = 0; i < active.length; i += 1) {
      slotsByIndex[i] = (slotsByIndex[i] ?? 1) + (floorExtras[i] ?? 0);
      leftoverSlots -= floorExtras[i] ?? 0;
    }
    const remainders = exactExtras
      .map((exact, idx) => ({ idx, frac: exact - (floorExtras[idx] ?? 0) }))
      .sort((a, b) => b.frac - a.frac || a.idx - b.idx);
    for (let i = 0; i < leftoverSlots; i += 1) {
      const targetIdx = remainders[i % remainders.length]?.idx ?? 0;
      slotsByIndex[targetIdx] = (slotsByIndex[targetIdx] ?? 1) + 1;
    }
  }

  const items: PlannedDailyWorklogItem[] = active.map((item, idx) => ({
    issueKey: item.issueKey,
    summary: item.summary,
    timeSpentSeconds: (slotsByIndex[idx] ?? 1) * granularitySeconds,
    comment: item.comment,
  }));

  return {
    remainingBeforeCapSeconds: remainingRaw,
    allocatedSeconds: items.reduce((sum, item) => sum + item.timeSpentSeconds, 0),
    items,
  };
}
