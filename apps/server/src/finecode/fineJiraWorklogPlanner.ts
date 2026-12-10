import type {
  FineJiraRoundStepId,
  FineJiraRoundStepState,
  FineJiraWorklogConfig,
  FineJiraWorkflowKind,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

export interface DailyWorklogCandidate {
  readonly issueKey: string;
  readonly summary: string;
  readonly weight: number;
  readonly comment: string;
  readonly alreadyLoggedToday: boolean;
}

const STEP_ZH_LABEL: Readonly<Record<FineJiraRoundStepId, string>> = {
  worktree: "环境准备",
  reproduce: "问题复现",
  fix: "缺陷修复",
  feature_design: "功能设计",
  dev_doc: "技术方案",
  implement: "编码实现",
  verify: "部署验收",
  report: "结论整理",
  user_doc: "使用文档",
  scan: "代码审查",
  confirm_merge: "合入确认",
  check_release: "主线检查",
  check_feature: "分支检查",
  merge_push: "合入推送",
  transition: "状态流转",
  cleanup: "收尾归档",
};

const MAX_WORKLOG_COMMENT_CHARS = 120;
const MAX_DETAIL_ITEM_CHARS = 28;

export function formatWorklogDateStartedBjt(dateKey: string): string {
  return `${dateKey}T09:00:00.000+0800`;
}

function inferWorklogCategoryTag(input: {
  readonly workflowKind?: FineJiraWorkflowKind | null | undefined;
  readonly summary?: string | null | undefined;
  readonly isFallback?: boolean | undefined;
}): string {
  if (input.isFallback) return "[开发/支持]";
  const summary = input.summary?.trim() ?? "";
  if (input.workflowKind === "bug" || /^\[(?:缺陷|修复|bug)\]/i.test(summary)) {
    return "[开发/缺陷]";
  }
  if (/^\[重构\]/.test(summary)) return "[开发/重构]";
  if (/^\[优化\]/.test(summary)) return "[开发/优化]";
  if (/^\[(?:调研|实验)\]/.test(summary)) return "[评估/调研]";
  return "[开发/新功能]";
}

function cleanWorklogTopic(summary: string, issueKey?: string | null): string {
  let clean = summary.trim();
  if (issueKey) {
    const escapedKey = issueKey.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    clean = clean.replace(new RegExp(`^${escapedKey}(?:\\s*[-:：]\\s*|\\s+)`, "i"), "");
  }
  clean = clean
    .replace(/^(?:\[(?:功能|重构|优化|调研|实验|缺陷|修复|指标拆解|[^\]]{1,8})\]\s*)+/u, "")
    .replace(/^[A-Z][A-Z0-9_]+-\d+(?:\s*[-:：]\s*|\s+)/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length > 36) {
    return `${clean.slice(0, 35).trimEnd()}…`;
  }
  return clean || summary.trim();
}

function cleanCommitMessageForWorklog(rawMessage: string): string | null {
  const firstLine = rawMessage.split(/\r?\n/)[0]?.trim() ?? "";
  if (!firstLine) return null;
  if (/^(?:merge\b|revert\b|wip\b|tmp\b|temp\b|checkpoint\b|chore:\s*bump)/i.test(firstLine)) {
    return null;
  }
  let clean = firstLine
    .replace(/^(?:feat|fix|refactor|perf|docs|test|chore|style|build|ci)(?:\([^)]*\))?!?:\s*/i, "")
    .replace(/^(?:\[[A-Z][A-Z0-9_]+-\d+\]|[A-Z][A-Z0-9_]+-\d+)\s*[-:：]?\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length < 3) return null;
  if (clean.length > MAX_DETAIL_ITEM_CHARS) {
    clean = `${clean.slice(0, MAX_DETAIL_ITEM_CHARS - 1).trimEnd()}…`;
  }
  return clean;
}

function sanitizeWorklogFragment(raw: string): string | null {
  const clean = raw
    .replace(/<[^>]+>/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\/(?:Users|home|var|tmp|opt)\/\S+/g, "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/^\s*(?:[-*•\d.)]+|#{1,6})\s*/u, "")
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length < 3) return null;
  if (/^(?:new thread|新会话|好的|可以|继续|收到|明白|ok|yes|no|请基于我们当前会话)/i.test(clean)) {
    return null;
  }
  if (clean.length > MAX_DETAIL_ITEM_CHARS) {
    return `${clean.slice(0, MAX_DETAIL_ITEM_CHARS - 1).trimEnd()}…`;
  }
  return clean;
}

export function extractHighlightsFromThreadMessages(
  messages: ReadonlyArray<{ readonly role: string; readonly text: string }>,
  maxItems = 3,
): ReadonlyArray<string> {
  const seen = new Set<string>();
  const results: string[] = [];

  const pushUnique = (raw: string) => {
    if (results.length >= maxItems) return;
    const cleaned = sanitizeWorklogFragment(raw);
    if (!cleaned) return;
    const norm = cleaned.toLowerCase();
    if (seen.has(norm)) return;
    seen.add(norm);
    results.push(cleaned);
  };

  // Prefer user intent lines and concise assistant heading/bullet summaries from most recent turns.
  const recent = [...messages].toReversed();
  for (const msg of recent) {
    if (results.length >= maxItems) break;
    if (msg.role !== "user" && msg.role !== "assistant") continue;
    // Drop fenced code blocks and injected context blocks before scanning lines.
    const body = msg.text
      .replace(/<t3_context[\s\S]*?<\/t3_context>/gi, "")
      .replace(/```[\s\S]*?```/g, "")
      .trim();
    if (!body) continue;

    if (msg.role === "assistant") {
      // Pick top-level summary headings or bold bullet titles from assistant replies.
      const lines = body.split(/\r?\n/);
      for (const line of lines) {
        if (results.length >= maxItems) break;
        const trimmed = line.trim();
        if (!trimmed) continue;
        const bulletBold = trimmed.match(/^(?:[-*]|\d+[.)])\s+\*\*([^*]{3,40})\*\*/);
        if (bulletBold?.[1]) {
          pushUnique(bulletBold[1]);
        }
      }
    } else {
      const firstMeaningful = body
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find(
          (line) =>
            line.length >= 4 &&
            !line.startsWith("[Attached image") &&
            !line.startsWith("<") &&
            !/^请基于我们当前会话/.test(line),
        );
      if (firstMeaningful) {
        // Take first clause before punctuation if long.
        const clause = firstMeaningful.split(/[。！？!?；;\n]/)[0] ?? firstMeaningful;
        pushUnique(clause);
      }
    }
  }
  return results;
}

function summarizeDocPaths(docPaths: ReadonlyArray<string> | undefined): ReadonlyArray<string> {
  if (!docPaths || docPaths.length === 0) return [];
  const tags: string[] = [];
  for (const raw of docPaths) {
    const lower = raw.toLowerCase();
    if (lower.includes("design") && !tags.includes("功能设计文档")) tags.push("功能设计文档");
    else if ((lower.includes("dev") || lower.includes("tech")) && !tags.includes("技术方案文档"))
      tags.push("技术方案文档");
    else if (lower.includes("user") && !tags.includes("使用文档")) tags.push("使用文档");
  }
  return tags;
}

export function buildStructuredWorklogComment(input: {
  readonly issueKey: string;
  readonly summary: string;
  readonly workflowKind?: FineJiraWorkflowKind | null | undefined;
  readonly isFallback?: boolean | undefined;
  readonly currentStep?: FineJiraRoundStepId | null | undefined;
  readonly steps?: ReadonlyArray<FineJiraRoundStepState> | undefined;
  readonly commits?: ReadonlyArray<string> | undefined;
  readonly threadHighlights?: ReadonlyArray<string> | undefined;
  readonly docPaths?: ReadonlyArray<string> | undefined;
  readonly fallbackThreadTitles?: ReadonlyArray<string> | undefined;
}): string {
  const tag = inferWorklogCategoryTag({
    workflowKind: input.workflowKind,
    summary: input.summary,
    isFallback: input.isFallback,
  });

  const topic = input.isFallback
    ? "零散研发与问题处理"
    : cleanWorklogTopic(input.summary, input.issueKey);

  const details: string[] = [];
  const seen = new Set<string>([topic.toLowerCase()]);

  const pushDetail = (raw: string | null | undefined) => {
    if (!raw || details.length >= 4) return;
    const cleaned = sanitizeWorklogFragment(raw);
    if (!cleaned) return;
    const norm = cleaned.toLowerCase();
    if (seen.has(norm) || topic.toLowerCase().includes(norm)) return;
    seen.add(norm);
    details.push(cleaned);
  };

  if (input.isFallback) {
    for (const title of input.fallbackThreadTitles ?? []) {
      pushDetail(cleanWorklogTopic(title));
    }
  }

  for (const commit of input.commits ?? []) {
    pushDetail(cleanCommitMessageForWorklog(commit));
  }

  // Extract Chinese details from active/completed workflow steps (most recent meaningful steps first).
  if (input.steps && input.steps.length > 0) {
    const meaningfulSteps = input.steps
      .filter((s) => (s.status === "done" || s.status === "running") && s.id !== "worktree")
      .toReversed();
    for (const step of meaningfulSteps) {
      if (details.length >= 4) break;
      if (step.detail && step.detail.trim().length > 0) {
        const clause = step.detail.split(/[。；;\n]/)[0] ?? step.detail;
        pushDetail(clause);
      }
    }
  }

  for (const highlight of input.threadHighlights ?? []) {
    pushDetail(highlight);
  }

  for (const docTag of summarizeDocPaths(input.docPaths)) {
    pushDetail(docTag);
  }

  // If still no granular details, fall back to clean Chinese workflow stage labels (never raw English IDs).
  if (details.length === 0) {
    if (input.currentStep && input.currentStep !== "worktree") {
      pushDetail(`${STEP_ZH_LABEL[input.currentStep]}阶段推进`);
    } else if (input.steps && input.steps.length > 0) {
      const doneLabels = input.steps
        .filter((s) => s.status === "done" && s.id !== "worktree")
        .slice(-2)
        .map((s) => STEP_ZH_LABEL[s.id]);
      if (doneLabels.length > 0) {
        pushDetail(`完成${doneLabels.join("与")}`);
      }
    }
  }

  const base = `${tag} ${topic}`;
  if (details.length === 0) {
    return base.slice(0, MAX_WORKLOG_COMMENT_CHARS);
  }

  let composed = `${base}/${details[0]}`;
  for (let i = 1; i < details.length; i += 1) {
    const candidate = `${composed}、${details[i]}`;
    if (candidate.length > MAX_WORKLOG_COMMENT_CHARS) break;
    composed = candidate;
  }
  return composed.slice(0, MAX_WORKLOG_COMMENT_CHARS);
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
