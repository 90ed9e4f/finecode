import {
  type FineJiraAccount,
  type FineJiraAccountIdInput,
  type FineJiraAccountStatus,
  type FineJiraAccountUpsertInput,
  type FineJiraActionOk,
  type FineJiraAddCommentInput,
  type FineJiraAddWorklogInput,
  type FineJiraAddWorklogResult,
  type FineJiraAssignInput,
  type FineJiraAssignableUsersInput,
  type FineJiraAssignableUsersResult,
  type FineJiraAttachment,
  type FineJiraAttachmentDataInput,
  type FineJiraAttachmentDataResult,
  type FineJiraAuthType,
  FineJiraBugRound,
  type FineJiraCreateIssueInput,
  type FineJiraCreateIssueResult,
  type FineJiraCreateMetaInput,
  type FineJiraCreateMetaResult,
  type FineJiraDeleteFeatureProfileInput,
  type FineJiraListWorklogsInput,
  type FineJiraListWorklogsResult,
  FineJiraProjectFeatureProfile,
  type FineJiraRoundStepId,
  type FineJiraRoundStepState,
  type FineJiraRunWorklogInput,
  type FineJiraRunWorklogItemResult,
  type FineJiraRunWorklogResult,
  type FineJiraStartRoundInput,
  type FineJiraTaskCategory,
  type FineJiraUpdateRoundInput,
  type FineJiraUpdateWorklogConfigInput,
  type FineJiraUploadAttachmentItem,
  type FineJiraUploadAttachmentsInput,
  type FineJiraUploadAttachmentsResult,
  type FineJiraUpsertFeatureProfileInput,
  type FineJiraFavouriteFiltersResult,
  type FineJiraInboxItem,
  type FineJiraIssueDetail,
  type FineJiraIssueDetailInput,
  type FineJiraLinkThreadInput,
  type FineJiraMarkReadInput,
  type FineJiraOverviewInput,
  type FineJiraOverviewResult,
  type FineJiraPollNowInput,
  type FineJiraProjectRule,
  type FineJiraRuleIdInput,
  type FineJiraRuleUpsertInput,
  type FineJiraTaskSummary,
  type FineJiraTestJqlInput,
  type FineJiraTestJqlResult,
  type FineJiraThreadBinding,
  type FineJiraTransitionInput,
  type FineJiraUnbindThreadInput,
  FineJiraWorkflowKind,
  FineJiraWorklogConfig,
  FineJiraWorklogPendingDraft,
  type FineJiraWorklogStatus,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ProjectionStoreV2 from "../orchestration-v2/ProjectionStore.ts";
import * as ProcessRunner from "../processRunner.ts";
import {
  createFineJiraClient,
  type FineJiraClient,
  FineJiraClientError,
  type FineJiraCommentActor,
  type FineJiraConnectionAuth,
  markdownToJiraWiki,
  normalizeJiraBaseUrl,
  parseJiraSearchUrl,
} from "./FineJiraClient.ts";
import {
  buildStructuredWorklogComment,
  type DailyWorklogCandidate,
  extractHighlightsFromThreadMessages,
  formatLocalDateKeyFromMillis,
  formatWorklogDateStartedBjt,
  formatWorklogHours,
  isSameLocalDate,
  isWorklogDueAtMillis,
  planDailyWorklogs,
} from "./fineJiraWorklogPlanner.ts";

const MIN_POLL_INTERVAL_SECONDS = 30;
const MAX_POLL_INTERVAL_SECONDS = 3600;
const DEFAULT_POLL_INTERVAL_SECONDS = 120;
const POLLER_TICK_INTERVAL = Duration.seconds(15);
const MAX_UPLOAD_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const MAX_UPLOAD_BATCH_FILES = 20;

const ATTACHMENT_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".log": "text/plain",
  ".md": "text/markdown",
  ".json": "application/json",
  ".har": "application/json",
  ".xml": "application/xml",
  ".csv": "text/csv",
  ".zip": "application/zip",
};

function inferAttachmentMimeType(filename: string): string {
  const dot = filename.lastIndexOf(".");
  if (dot < 0) return "application/octet-stream";
  const ext = filename.slice(dot).toLowerCase();
  return ATTACHMENT_MIME_BY_EXT[ext] ?? "application/octet-stream";
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const StoredAccountSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  baseUrl: Schema.String,
  authType: Schema.Literals(["basic", "cookie"]),
  username: Schema.String,
  status: Schema.Literals(["unverified", "connected", "auth_expired", "error"]),
  viewerUsername: Schema.NullOr(Schema.String),
  viewerDisplayName: Schema.NullOr(Schema.String),
  lastCheckedAt: Schema.NullOr(Schema.String),
  lastError: Schema.NullOr(Schema.String),
});
type StoredAccount = typeof StoredAccountSchema.Type;

const StoredRuleSchema = Schema.Struct({
  id: Schema.String,
  projectId: ProjectId,
  accountId: Schema.String,
  name: Schema.String,
  jql: Schema.String,
  enabled: Schema.Boolean,
  pollIntervalSeconds: Schema.Number,
  notifyOnNew: Schema.Boolean,
  autoTransitionName: Schema.NullOr(Schema.String),
  workflowKind: Schema.optionalKey(FineJiraWorkflowKind),
  docDir: Schema.optionalKey(Schema.String),
});
type StoredRule = typeof StoredRuleSchema.Type;

const StoredConfigSchema = Schema.Struct({
  version: Schema.Literal(1),
  accounts: Schema.Array(StoredAccountSchema),
  rules: Schema.Array(StoredRuleSchema),
  worklog: Schema.optionalKey(FineJiraWorklogConfig),
  featureProfiles: Schema.optionalKey(Schema.Array(FineJiraProjectFeatureProfile)),
});
type StoredConfig = typeof StoredConfigSchema.Type;

const TASK_CATEGORY_PREFIX: Readonly<Record<FineJiraTaskCategory, string>> = {
  feature: "[功能]",
  refactor: "[重构]",
  enhancement: "[优化]",
  spike: "[调研]",
  experiment: "[实验]",
};

function parseJiraIssueKeyInput(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  const browseMatch = trimmed.match(/\/browse\/([A-Z][A-Z0-9_]+-\d+)/i);
  if (browseMatch?.[1]) return browseMatch[1].toUpperCase();
  const directMatch = trimmed.match(/^([A-Z][A-Z0-9_]+-\d+)$/i);
  return directMatch?.[1] ? directMatch[1].toUpperCase() : null;
}

function formatStructuredTaskSummary(input: {
  readonly summary: string;
  readonly taskCategory?: FineJiraTaskCategory | undefined;
  readonly topic?: string | undefined;
}): string {
  const cleanSummary = input.summary.trim();
  if (!input.taskCategory) return cleanSummary;
  if (/^\[(?:功能|重构|优化|调研|实验)\]\s*/.test(cleanSummary)) {
    return cleanSummary;
  }
  const prefix = TASK_CATEGORY_PREFIX[input.taskCategory];
  const cleanTopic = input.topic?.trim();
  return cleanTopic ? `${prefix} ${cleanTopic}：${cleanSummary}` : `${prefix} ${cleanSummary}`;
}

const DEFAULT_WORKLOG_CONFIG: FineJiraWorklogConfig = {
  enabled: true,
  accountId: "jira-work",
  hour: 17,
  minute: 30,
  workdaysOnly: true,
  targetDailyHours: 8,
  granularityMinutes: 30,
};

function readConfiguredAccountIds(envKey: string): ReadonlySet<string> {
  const raw = process.env[envKey];
  if (!raw) return new Set();
  return new Set(
    raw
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item.length > 0),
  );
}

function isWorkJiraAccountId(accountId: string | undefined): boolean {
  if (!accountId) return false;
  if (accountId === "jira-work" || accountId.endsWith("-work")) return true;
  return readConfiguredAccountIds("FINECODE_JIRA_WORK_ACCOUNT_IDS").has(accountId);
}

function isBugJiraAccountId(accountId: string | undefined): boolean {
  if (!accountId) return false;
  if (accountId === "jira-bug" || accountId.endsWith("-bug") || accountId.endsWith("-test")) {
    return true;
  }
  return readConfiguredAccountIds("FINECODE_JIRA_BUG_ACCOUNT_IDS").has(accountId);
}

function resolveEffectiveWorklogConfig(cfg: StoredConfig): FineJiraWorklogConfig {
  const raw = cfg.worklog ?? DEFAULT_WORKLOG_CONFIG;
  if (cfg.accounts.some((a) => a.id === raw.accountId)) {
    return raw;
  }
  const fallbackAccountId =
    cfg.featureProfiles?.find((p) => cfg.accounts.some((a) => a.id === p.accountId))?.accountId ??
    cfg.accounts.find((a) => isWorkJiraAccountId(a.id))?.id ??
    cfg.accounts[0]?.id ??
    raw.accountId;
  return {
    ...raw,
    accountId: fallbackAccountId,
  };
}

const RuleSnapshotItemSchema = Schema.Struct({
  key: Schema.String,
  summary: Schema.String,
  status: Schema.String,
  statusCategory: Schema.Literals(["todo", "in_progress", "done"]),
  priority: Schema.NullOr(Schema.String),
  issueType: Schema.NullOr(Schema.String),
  assignee: Schema.NullOr(Schema.String),
  assigneeUsername: Schema.NullOr(Schema.String),
  reporter: Schema.NullOr(Schema.String),
  updated: Schema.String,
  created: Schema.String,
  url: Schema.String,
  labels: Schema.Array(Schema.String),
  commentCount: Schema.Number,
  pluginId: Schema.NullOr(Schema.String),
});

const RuleSnapshotSchema = Schema.Struct({
  initialized: Schema.Boolean,
  lastPolledAt: Schema.NullOr(Schema.String),
  lastError: Schema.NullOr(Schema.String),
  total: Schema.Number,
  items: Schema.Array(RuleSnapshotItemSchema),
});
type RuleSnapshot = typeof RuleSnapshotSchema.Type;

const StoredCreatedIssueSchema = Schema.Struct({
  ...RuleSnapshotItemSchema.fields,
  accountId: Schema.String,
  projectId: ProjectId,
  workflowKind: FineJiraWorkflowKind,
  docDir: Schema.NullOr(Schema.String),
});
type StoredCreatedIssue = typeof StoredCreatedIssueSchema.Type;

const StoredWorklogStateSchema = Schema.Struct({
  lastRunDate: Schema.NullOr(Schema.String),
  lastRunAt: Schema.NullOr(Schema.String),
  lastRunStatus: Schema.Literals(["idle", "ok", "skipped_full", "skipped_no_tasks", "failed"]),
  lastRunSummary: Schema.NullOr(Schema.String),
  loggedTodayDate: Schema.NullOr(Schema.String),
  loggedTodaySeconds: Schema.Number,
  pendingDraft: Schema.NullOr(FineJiraWorklogPendingDraft),
});
type StoredWorklogState = typeof StoredWorklogStateSchema.Type;

const EMPTY_WORKLOG_STATE: StoredWorklogState = {
  lastRunDate: null,
  lastRunAt: null,
  lastRunStatus: "idle",
  lastRunSummary: null,
  loggedTodayDate: null,
  loggedTodaySeconds: 0,
  pendingDraft: null,
};

const BUG_ROUND_STEP_ORDER: ReadonlyArray<FineJiraRoundStepId> = [
  "worktree",
  "reproduce",
  "fix",
  "verify",
  "report",
  "scan",
  "check_release",
  "merge_push",
  "transition",
  "cleanup",
];

const FEATURE_ROUND_STEP_ORDER: ReadonlyArray<FineJiraRoundStepId> = [
  "worktree",
  "feature_design",
  "dev_doc",
  "implement",
  "verify",
  "user_doc",
  "scan",
  "confirm_merge",
  "check_feature",
  "merge_push",
  "transition",
  "cleanup",
];

function getRoundStepOrder(workflowKind: FineJiraWorkflowKind): ReadonlyArray<FineJiraRoundStepId> {
  return workflowKind === "feature" ? FEATURE_ROUND_STEP_ORDER : BUG_ROUND_STEP_ORDER;
}

function inferWorkflowKind(input: {
  readonly explicit?: FineJiraWorkflowKind | undefined;
  readonly accountId?: string | undefined;
  readonly baseBranch?: string | undefined;
}): FineJiraWorkflowKind {
  if (input.explicit) return input.explicit;
  if (input.baseBranch?.trim() === "feature") return "feature";
  if (isWorkJiraAccountId(input.accountId)) return "feature";
  return "bug";
}

function makeInitialRoundSteps(
  worktreeCreated: boolean,
  baseBranch: string,
  workflowKind: FineJiraWorkflowKind = "bug",
): FineJiraRoundStepState[] {
  const order = getRoundStepOrder(workflowKind);
  const secondStep: FineJiraRoundStepId =
    workflowKind === "feature" ? "feature_design" : "reproduce";
  return order.map((id) => {
    if (id === "worktree") {
      return {
        id,
        status: worktreeCreated ? "done" : "running",
        meta: baseBranch,
        detail: null,
      };
    }
    if (id === secondStep && worktreeCreated) {
      return { id, status: "running", meta: null, detail: null };
    }
    return { id, status: "todo", meta: null, detail: null };
  });
}

const StoredThreadBindingSchema = Schema.Struct({
  accountId: Schema.String,
  issueKey: Schema.String,
});

const StoredStateSchema = Schema.Struct({
  version: Schema.Literal(1),
  lastPollCycleAt: Schema.NullOr(Schema.String),
  ruleSnapshots: Schema.Record(Schema.String, RuleSnapshotSchema),
  unreadByKey: Schema.Record(Schema.String, Schema.Literals(["new", "updated"])),
  linkedThreadsByKey: Schema.Record(Schema.String, Schema.Array(ThreadId)),
  boundIssueByThreadId: Schema.optionalKey(Schema.Record(Schema.String, StoredThreadBindingSchema)),
  roundsByKey: Schema.optionalKey(Schema.Record(Schema.String, Schema.Array(FineJiraBugRound))),
  createdIssuesByKey: Schema.optionalKey(Schema.Record(Schema.String, StoredCreatedIssueSchema)),
  worklogState: Schema.optionalKey(StoredWorklogStateSchema),
});
type StoredState = typeof StoredStateSchema.Type;

const decodeStoredConfig = Schema.decodeUnknownEffect(Schema.fromJsonString(StoredConfigSchema));
const encodeStoredConfig = Schema.encodeEffect(Schema.fromJsonString(StoredConfigSchema));
const decodeStoredState = Schema.decodeUnknownEffect(Schema.fromJsonString(StoredStateSchema));
const encodeStoredState = Schema.encodeEffect(Schema.fromJsonString(StoredStateSchema));

const DEFAULT_ACCOUNTS: ReadonlyArray<StoredAccount> = [
  {
    id: "jira-bug",
    name: "Bug Jira (jira.example.com)",
    baseUrl: "https://jira.example.com",
    authType: "basic",
    username: "",
    status: "unverified",
    viewerUsername: null,
    viewerDisplayName: null,
    lastCheckedAt: null,
    lastError: null,
  },
  {
    id: "jira-work",
    name: "Work Jira (work.example.com)",
    baseUrl: "https://work.example.com",
    authType: "cookie",
    username: "",
    status: "unverified",
    viewerUsername: null,
    viewerDisplayName: null,
    lastCheckedAt: null,
    lastError: null,
  },
];

const EMPTY_STATE: StoredState = {
  version: 1,
  lastPollCycleAt: null,
  ruleSnapshots: {},
  unreadByKey: {},
  linkedThreadsByKey: {},
};

export class FineJiraValidationError extends Schema.TaggedError<FineJiraValidationError>()(
  "FineJiraValidationError",
  {
    field: Schema.String,
    detail: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.detail;
  }
}

export class FineJiraOperationError extends Schema.TaggedError<FineJiraOperationError>()(
  "FineJiraOperationError",
  {
    operation: Schema.String,
    detail: Schema.String,
    reason: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.detail;
  }
}

export type FineJiraServiceError = FineJiraValidationError | FineJiraOperationError;

function fineJiraSecretKey(accountId: string): string {
  return `finecode-jira-secret-${Buffer.from(accountId, "utf8").toString("base64url")}`;
}

function issueCompositeKey(accountId: string, issueKey: string): string {
  return `${accountId}::${issueKey.trim().toUpperCase()}`;
}

function parseIssueCompositeKey(
  cKey: string,
): { readonly accountId: string; readonly issueKey: string } | null {
  const sep = cKey.indexOf("::");
  if (sep <= 0) return null;
  const accountId = cKey.slice(0, sep);
  const issueKey = cKey
    .slice(sep + 2)
    .trim()
    .toUpperCase();
  if (!accountId || !issueKey) return null;
  return { accountId, issueKey };
}

function bindThreadInState(
  state: StoredState,
  threadId: ThreadId,
  accountId: string,
  issueKey: string,
): Pick<StoredState, "linkedThreadsByKey" | "boundIssueByThreadId"> {
  const normalizedKey = issueKey.trim().toUpperCase();
  const targetCKey = issueCompositeKey(accountId, normalizedKey);
  const nextLinked: Record<string, ThreadId[]> = {};
  for (const [key, threadIds] of Object.entries(state.linkedThreadsByKey)) {
    const filtered = threadIds.filter((id) => id !== threadId);
    if (key === targetCKey) {
      nextLinked[key] = [...filtered, threadId];
    } else if (filtered.length > 0) {
      nextLinked[key] = filtered;
    }
  }
  if (!nextLinked[targetCKey]) {
    nextLinked[targetCKey] = [threadId];
  }
  return {
    linkedThreadsByKey: nextLinked,
    boundIssueByThreadId: {
      ...state.boundIssueByThreadId,
      [threadId]: { accountId, issueKey: normalizedKey },
    },
  };
}

function unbindThreadInState(
  state: StoredState,
  threadId: ThreadId,
): Pick<StoredState, "linkedThreadsByKey" | "boundIssueByThreadId"> {
  const nextLinked: Record<string, ThreadId[]> = {};
  for (const [key, threadIds] of Object.entries(state.linkedThreadsByKey)) {
    const filtered = threadIds.filter((id) => id !== threadId);
    if (filtered.length > 0) {
      nextLinked[key] = filtered;
    }
  }
  const nextBound = { ...state.boundIssueByThreadId };
  delete nextBound[threadId];
  return {
    linkedThreadsByKey: nextLinked,
    boundIssueByThreadId: nextBound,
  };
}

function resolveAccountIdForIssueInput(
  cfg: StoredConfig,
  state: StoredState,
  rawIssueKey: string,
  parsedKey: string,
  explicitAccountId?: string | undefined,
): string {
  const trimmedExplicit = explicitAccountId?.trim();
  if (trimmedExplicit) return trimmedExplicit;

  const trimmedRaw = rawIssueKey.trim();
  if (/^https?:\/\//i.test(trimmedRaw)) {
    const rawHost = siteHostOf(trimmedRaw).toLowerCase();
    const byHost = cfg.accounts.find((a) => siteHostOf(a.baseUrl).toLowerCase() === rawHost);
    if (byHost) return byHost.id;
  }

  for (const created of Object.values(state.createdIssuesByKey ?? {})) {
    if (created.key.toUpperCase() === parsedKey) return created.accountId;
  }
  for (const rule of cfg.rules) {
    const snap = state.ruleSnapshots[rule.id];
    if (snap?.items.some((item) => item.key.toUpperCase() === parsedKey)) {
      return rule.accountId;
    }
  }

  const projectPrefix = parsedKey.split("-")[0] ?? "";
  if (
    projectPrefix === "POB" ||
    projectPrefix === "BI" ||
    projectPrefix === "FINE" ||
    projectPrefix === "BUG"
  ) {
    const testAccount = cfg.accounts.find((a) => isBugJiraAccountId(a.id));
    if (testAccount) return testAccount.id;
  }
  if (projectPrefix === "JSD" || projectPrefix === "FEAT") {
    const workAccount = cfg.accounts.find((a) => isWorkJiraAccountId(a.id));
    if (workAccount) return workAccount.id;
  }
  return cfg.accounts[0]?.id ?? "jira-work";
}

function enrichThreadBinding(
  cfg: StoredConfig,
  state: StoredState,
  threadId: ThreadId,
  accountId: string,
  issueKey: string,
): FineJiraThreadBinding {
  const normalizedKey = issueKey.trim().toUpperCase();
  const cKey = issueCompositeKey(accountId, normalizedKey);
  const account = cfg.accounts.find((a) => a.id === accountId);

  let summary: string | null = null;
  let url: string | null = account
    ? `${account.baseUrl.replace(/\/+$/, "")}/browse/${normalizedKey}`
    : null;
  let workflowKind: FineJiraWorkflowKind | null = null;

  const created = state.createdIssuesByKey?.[cKey];
  if (created) {
    summary = created.summary;
    url = created.url;
    workflowKind = created.workflowKind;
  }

  for (const rule of cfg.rules) {
    if (rule.accountId !== accountId) continue;
    const hit = state.ruleSnapshots[rule.id]?.items.find(
      (item) => item.key.toUpperCase() === normalizedKey,
    );
    if (hit) {
      summary = hit.summary;
      url = hit.url;
      workflowKind = rule.workflowKind ?? workflowKind;
      break;
    }
  }

  const rounds = state.roundsByKey?.[cKey];
  const latestRound = rounds && rounds.length > 0 ? rounds[rounds.length - 1] : undefined;
  workflowKind = workflowKind ?? latestRound?.workflowKind ?? inferWorkflowKind({ accountId });

  return {
    threadId,
    accountId,
    issueKey: normalizedKey,
    summary,
    url,
    workflowKind,
  };
}

function collectThreadBindings(cfg: StoredConfig, state: StoredState): FineJiraThreadBinding[] {
  const rawByThread = new Map<
    ThreadId,
    { readonly accountId: string; readonly issueKey: string }
  >();

  // Backfill from linkedThreadsByKey first, then let explicit boundIssueByThreadId take precedence.
  for (const [cKey, threadIds] of Object.entries(state.linkedThreadsByKey)) {
    const parsed = parseIssueCompositeKey(cKey);
    if (!parsed) continue;
    for (const tid of threadIds) {
      if (!rawByThread.has(tid)) {
        rawByThread.set(tid, parsed);
      }
    }
  }
  for (const [tid, entry] of Object.entries(state.boundIssueByThreadId ?? {})) {
    rawByThread.set(ThreadId.make(tid), {
      accountId: entry.accountId,
      issueKey: entry.issueKey.trim().toUpperCase(),
    });
  }

  const bindings: FineJiraThreadBinding[] = [];
  for (const [tid, entry] of rawByThread.entries()) {
    bindings.push(enrichThreadBinding(cfg, state, tid, entry.accountId, entry.issueKey));
  }
  return bindings;
}

function clampPollInterval(seconds: number): number {
  if (!Number.isFinite(seconds)) return DEFAULT_POLL_INTERVAL_SECONDS;
  return Math.min(
    Math.max(Math.round(seconds), MIN_POLL_INTERVAL_SECONDS),
    MAX_POLL_INTERVAL_SECONDS,
  );
}

function siteHostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname;
  } catch {
    return baseUrl;
  }
}

export interface FineJiraViewerIdentities {
  readonly usernames: ReadonlyArray<string>;
  readonly displayNames: ReadonlyArray<string>;
}

function isSelfCommentActor(
  actor: FineJiraCommentActor | undefined,
  viewer: FineJiraViewerIdentities | undefined,
): boolean {
  if (!actor || !viewer) return false;
  const actorUser = actor.authorUsername?.trim().toLowerCase();
  if (actorUser && viewer.usernames.some((u) => u.trim().toLowerCase() === actorUser)) {
    return true;
  }
  const actorDisplay = actor.authorDisplayName?.trim().toLowerCase();
  if (actorDisplay && viewer.displayNames.some((d) => d.trim().toLowerCase() === actorDisplay)) {
    return true;
  }
  return false;
}

function timestampsWithinSeconds(
  a: string | null | undefined,
  b: string,
  windowSeconds: number,
): boolean {
  if (!a) return false;
  if (a === b) return true;
  const msA = Date.parse(a);
  const msB = Date.parse(b);
  return (
    Number.isFinite(msA) && Number.isFinite(msB) && Math.abs(msA - msB) <= windowSeconds * 1000
  );
}

export function computeRulePollDiff(input: {
  readonly previous: RuleSnapshot | undefined;
  readonly fetched: ReadonlyArray<FineJiraTaskSummary>;
  readonly total: number;
  readonly polledAt: string;
  readonly viewerIdentities?: FineJiraViewerIdentities;
  readonly commentActorsByKey?: Readonly<Record<string, ReadonlyArray<FineJiraCommentActor>>>;
  readonly suppressedIssueKeys?: ReadonlySet<string>;
}): {
  readonly nextSnapshot: RuleSnapshot;
  readonly newlyUnread: ReadonlyArray<{
    readonly key: string;
    readonly reason: "new" | "updated";
  }>;
  readonly removedKeys: ReadonlyArray<string>;
} {
  const prevByKey = new Map<string, FineJiraTaskSummary>();
  for (const item of input.previous?.items ?? []) {
    prevByKey.set(item.key.toUpperCase(), item);
  }
  const nextKeys = new Set<string>();
  const newlyUnread: Array<{ key: string; reason: "new" | "updated" }> = [];
  const wasInitialized = input.previous?.initialized === true;

  for (const item of input.fetched) {
    const normalizedKey = item.key.toUpperCase();
    nextKeys.add(normalizedKey);
    if (!wasInitialized) continue;
    if (input.suppressedIssueKeys?.has(normalizedKey)) continue;
    const prev = prevByKey.get(normalizedKey);
    if (!prev) {
      newlyUnread.push({ key: normalizedKey, reason: "new" });
    } else if (
      item.commentCount > prev.commentCount ||
      item.updated !== prev.updated ||
      item.status !== prev.status
    ) {
      // Ignore updates caused solely by the current user's own new/edited comments.
      if (item.status === prev.status && input.viewerIdentities) {
        const actors = input.commentActorsByKey?.[normalizedKey] ?? [];
        const addedCount = item.commentCount - prev.commentCount;
        if (addedCount > 0) {
          const addedActors = actors.slice(-addedCount);
          if (
            addedActors.length >= addedCount &&
            addedActors.every((actor) => isSelfCommentActor(actor, input.viewerIdentities))
          ) {
            continue;
          }
        } else if (addedCount === 0 && actors.length > 0) {
          const latestActor = actors.at(-1);
          if (
            isSelfCommentActor(latestActor, input.viewerIdentities) &&
            timestampsWithinSeconds(latestActor?.updated, item.updated, 5)
          ) {
            continue;
          }
        }
      }
      newlyUnread.push({ key: normalizedKey, reason: "updated" });
    }
  }

  const removedKeys: string[] = [];
  for (const oldKey of prevByKey.keys()) {
    if (!nextKeys.has(oldKey)) {
      removedKeys.push(oldKey);
    }
  }

  return {
    nextSnapshot: {
      initialized: true,
      lastPolledAt: input.polledAt,
      lastError: null,
      total: input.total,
      items: [...input.fetched],
    },
    newlyUnread,
    removedKeys,
  };
}

const TEST_SUBTASK_RE = /(?:测试|qa|test|bug)/i;

export function pickPreferredSubtaskType(input: {
  readonly existingSubtaskTypes?: ReadonlyArray<string> | undefined;
  readonly availableSubtaskTypes?: ReadonlyArray<string> | undefined;
}): string | null {
  const existing = (input.existingSubtaskTypes ?? []).map((t) => t.trim()).filter(Boolean);
  if (existing.length > 0) {
    const counts = new Map<string, number>();
    for (const name of existing) {
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    const ranked = [...counts.entries()].toSorted((a, b) => b[1] - a[1]);
    const nonTest = ranked.find(([name]) => !TEST_SUBTASK_RE.test(name));
    return nonTest?.[0] ?? ranked[0]?.[0] ?? null;
  }

  const available = (input.availableSubtaskTypes ?? []).map((t) => t.trim()).filter(Boolean);
  if (available.length === 0) return null;
  const nonTest = available.filter((name) => !TEST_SUBTASK_RE.test(name));
  const pool = nonTest.length > 0 ? nonTest : available;
  const preferredOrder = [
    /^客户定制子任务$/i,
    /^研发子任务$/i,
    /^开发子任务$/i,
    /^子任务$/i,
    /^sub-?task$/i,
  ];
  for (const pattern of preferredOrder) {
    const hit = pool.find((name) => pattern.test(name));
    if (hit) return hit;
  }
  return pool[0] ?? null;
}

export class FineJiraService extends Context.Service<
  FineJiraService,
  {
    readonly getOverview: (
      input: FineJiraOverviewInput,
    ) => Effect.Effect<FineJiraOverviewResult, FineJiraServiceError>;
    readonly upsertAccount: (
      input: FineJiraAccountUpsertInput,
    ) => Effect.Effect<FineJiraAccount, FineJiraServiceError>;
    readonly deleteAccount: (
      input: FineJiraAccountIdInput,
    ) => Effect.Effect<FineJiraActionOk, FineJiraServiceError>;
    readonly probeAccount: (
      input: FineJiraAccountIdInput,
    ) => Effect.Effect<FineJiraAccount, FineJiraServiceError>;
    readonly listFavouriteFilters: (
      input: FineJiraAccountIdInput,
    ) => Effect.Effect<FineJiraFavouriteFiltersResult, FineJiraServiceError>;
    readonly upsertRule: (
      input: FineJiraRuleUpsertInput,
    ) => Effect.Effect<FineJiraProjectRule, FineJiraServiceError>;
    readonly deleteRule: (
      input: FineJiraRuleIdInput,
    ) => Effect.Effect<FineJiraActionOk, FineJiraServiceError>;
    readonly testJql: (
      input: FineJiraTestJqlInput,
    ) => Effect.Effect<FineJiraTestJqlResult, FineJiraServiceError>;
    readonly pollNow: (
      input: FineJiraPollNowInput,
    ) => Effect.Effect<FineJiraOverviewResult, FineJiraServiceError>;
    readonly markRead: (
      input: FineJiraMarkReadInput,
    ) => Effect.Effect<FineJiraActionOk, FineJiraServiceError>;
    readonly getIssueDetail: (
      input: FineJiraIssueDetailInput,
    ) => Effect.Effect<FineJiraIssueDetail, FineJiraServiceError>;
    readonly getAttachmentData: (
      input: FineJiraAttachmentDataInput,
    ) => Effect.Effect<FineJiraAttachmentDataResult, FineJiraServiceError>;
    readonly uploadAttachments: (
      input: FineJiraUploadAttachmentsInput,
    ) => Effect.Effect<FineJiraUploadAttachmentsResult, FineJiraServiceError>;
    readonly addComment: (
      input: FineJiraAddCommentInput,
    ) => Effect.Effect<FineJiraActionOk, FineJiraServiceError>;
    readonly transitionIssue: (
      input: FineJiraTransitionInput,
    ) => Effect.Effect<FineJiraActionOk, FineJiraServiceError>;
    readonly assignIssue: (
      input: FineJiraAssignInput,
    ) => Effect.Effect<FineJiraActionOk, FineJiraServiceError>;
    readonly searchAssignableUsers: (
      input: FineJiraAssignableUsersInput,
    ) => Effect.Effect<FineJiraAssignableUsersResult, FineJiraServiceError>;
    readonly linkThread: (
      input: FineJiraLinkThreadInput,
    ) => Effect.Effect<FineJiraActionOk, FineJiraServiceError>;
    readonly unbindThread: (
      input: FineJiraUnbindThreadInput,
    ) => Effect.Effect<FineJiraActionOk, FineJiraServiceError>;
    readonly getThreadBinding: (
      threadId: ThreadId,
    ) => Effect.Effect<FineJiraThreadBinding | null, FineJiraServiceError>;
    readonly startRound: (
      input: FineJiraStartRoundInput,
    ) => Effect.Effect<FineJiraBugRound, FineJiraServiceError>;
    readonly updateRound: (
      input: FineJiraUpdateRoundInput,
    ) => Effect.Effect<FineJiraBugRound, FineJiraServiceError>;
    readonly getCreateMeta: (
      input: FineJiraCreateMetaInput,
    ) => Effect.Effect<FineJiraCreateMetaResult, FineJiraServiceError>;
    readonly createIssue: (
      input: FineJiraCreateIssueInput,
    ) => Effect.Effect<FineJiraCreateIssueResult, FineJiraServiceError>;
    readonly listWorklogs: (
      input: FineJiraListWorklogsInput,
    ) => Effect.Effect<FineJiraListWorklogsResult, FineJiraServiceError>;
    readonly addWorklog: (
      input: FineJiraAddWorklogInput,
    ) => Effect.Effect<FineJiraAddWorklogResult, FineJiraServiceError>;
    readonly updateWorklogConfig: (
      input: FineJiraUpdateWorklogConfigInput,
    ) => Effect.Effect<FineJiraWorklogStatus, FineJiraServiceError>;
    readonly runDailyWorklog: (
      input: FineJiraRunWorklogInput,
    ) => Effect.Effect<FineJiraRunWorklogResult, FineJiraServiceError>;
    readonly upsertFeatureProfile: (
      input: FineJiraUpsertFeatureProfileInput,
    ) => Effect.Effect<FineJiraProjectFeatureProfile, FineJiraServiceError>;
    readonly deleteFeatureProfile: (
      input: FineJiraDeleteFeatureProfileInput,
    ) => Effect.Effect<FineJiraActionOk, FineJiraServiceError>;
    readonly resolveParentSubtaskType: (input: {
      readonly accountId: string;
      readonly parentIssueKey: string;
    }) => Effect.Effect<string | null, FineJiraServiceError>;
    readonly runDuePollCycle: Effect.Effect<void, never>;
  }
>()("t3/finecode/FineJiraService") {}

const isFineJiraClientError = Schema.is(FineJiraClientError);

function toOperationError(operation: string, cause: unknown): FineJiraOperationError {
  if (isFineJiraClientError(cause)) {
    return new FineJiraOperationError({
      operation,
      detail: cause.detail,
      reason: cause.reason,
      cause,
    });
  }
  return new FineJiraOperationError({
    operation,
    detail: cause instanceof Error ? cause.message : String(cause),
    cause,
  });
}

export interface TodayActiveThreadActivity {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly worktreePath: string | null;
  readonly highlights: ReadonlyArray<string>;
}

export interface FineJiraServiceOptions {
  readonly postCreateReassignDelays?: ReadonlyArray<Duration.Input>;
  readonly readTodayThreads?: (
    dateKey: string,
  ) => Effect.Effect<ReadonlyArray<TodayActiveThreadActivity>, never>;
}

const DEFAULT_POST_CREATE_REASSIGN_DELAYS: ReadonlyArray<Duration.Input> = [
  Duration.seconds(6),
  Duration.seconds(8),
];

const FEATURE_SUMMARY_HARD_MAX_CHARS = 32;

export const makeFineJiraService = Effect.fn("makeFineJiraService")(function* (
  client: FineJiraClient,
  options?: FineJiraServiceOptions,
) {
  const postCreateReassignDelays =
    options?.postCreateReassignDelays ?? DEFAULT_POST_CREATE_REASSIGN_DELAYS;
  const projectionStoreOpt = yield* Effect.serviceOption(ProjectionStoreV2.ProjectionStoreV2);
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const random = yield* SecureRandom.SecureRandom;
  const lock = yield* Semaphore.make(1);

  const finecodeDir = path.join(config.baseDir, "finecode");
  const configFilePath = path.join(finecodeDir, "jira-config.json");
  const stateFilePath = path.join(finecodeDir, "jira-state.json");

  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const readConfig = Effect.fn("FineJiraService.readConfig")(function* (): Effect.fn.Return<
    StoredConfig,
    FineJiraOperationError
  > {
    const exists = yield* fs.exists(configFilePath).pipe(Effect.orElseSucceed(() => false));
    if (!exists) {
      return { version: 1, accounts: [...DEFAULT_ACCOUNTS], rules: [] };
    }
    const raw = yield* fs
      .readFileString(configFilePath)
      .pipe(Effect.mapError((cause) => toOperationError("readConfig", cause)));
    return yield* decodeStoredConfig(raw).pipe(
      Effect.orElseSucceed(() => ({
        version: 1 as const,
        accounts: [...DEFAULT_ACCOUNTS],
        rules: [],
      })),
    );
  });

  const writeConfig = Effect.fn("FineJiraService.writeConfig")(
    function* (next: StoredConfig) {
      yield* fs.makeDirectory(finecodeDir, { recursive: true });
      const encoded = yield* encodeStoredConfig(next);
      yield* fs.writeFileString(configFilePath, encoded);
    },
    Effect.mapError((cause) => toOperationError("writeConfig", cause)),
  );

  const readState = Effect.fn("FineJiraService.readState")(function* (): Effect.fn.Return<
    StoredState,
    FineJiraOperationError
  > {
    const exists = yield* fs.exists(stateFilePath).pipe(Effect.orElseSucceed(() => false));
    if (!exists) return { ...EMPTY_STATE };
    const raw = yield* fs
      .readFileString(stateFilePath)
      .pipe(Effect.mapError((cause) => toOperationError("readState", cause)));
    return yield* decodeStoredState(raw).pipe(Effect.orElseSucceed(() => ({ ...EMPTY_STATE })));
  });

  const writeState = Effect.fn("FineJiraService.writeState")(
    function* (next: StoredState) {
      yield* fs.makeDirectory(finecodeDir, { recursive: true });
      const encoded = yield* encodeStoredState(next);
      yield* fs.writeFileString(stateFilePath, encoded);
    },
    Effect.mapError((cause) => toOperationError("writeState", cause)),
  );

  const getSecretString = (accountId: string) =>
    secrets.get(fineJiraSecretKey(accountId)).pipe(
      Effect.map(Option.map((bytes) => textDecoder.decode(bytes))),
      Effect.mapError((cause) => toOperationError("readSecret", cause)),
    );

  const setSecretString = (accountId: string, secret: string) =>
    secrets
      .set(fineJiraSecretKey(accountId), textEncoder.encode(secret))
      .pipe(Effect.mapError((cause) => toOperationError("writeSecret", cause)));

  const removeSecret = (accountId: string) =>
    secrets
      .remove(fineJiraSecretKey(accountId))
      .pipe(Effect.mapError((cause) => toOperationError("removeSecret", cause)));

  const toPublicAccount = (account: StoredAccount) =>
    getSecretString(account.id).pipe(
      Effect.map((secretOpt): FineJiraAccount => ({
        ...account,
        hasSecret: Option.isSome(secretOpt) && secretOpt.value.trim().length > 0,
      })),
    );

  const resolveAccountAuth = Effect.fn("FineJiraService.resolveAccountAuth")(function* (
    accountId: string,
  ): Effect.fn.Return<
    { readonly account: StoredAccount; readonly auth: FineJiraConnectionAuth },
    FineJiraServiceError
  > {
    const cfg = yield* readConfig();
    const account = cfg.accounts.find((entry) => entry.id === accountId);
    if (!account) {
      return yield* new FineJiraValidationError({
        field: "accountId",
        detail: `Jira account '${accountId}' was not found.`,
      });
    }
    const secretOpt = yield* getSecretString(account.id);
    const secret = Option.isSome(secretOpt) ? secretOpt.value.trim() : "";
    if (!secret) {
      return yield* new FineJiraValidationError({
        field: "secret",
        detail:
          account.authType === "cookie"
            ? `Please sign in via SSO or paste a Cookie for ${account.name}.`
            : `Please enter the password for ${account.name}.`,
      });
    }
    if (account.authType === "basic" && !account.username.trim()) {
      return yield* new FineJiraValidationError({
        field: "username",
        detail: `Please enter the username for ${account.name}.`,
      });
    }
    return {
      account,
      auth: {
        baseUrl: account.baseUrl,
        authType: account.authType,
        username: account.username,
        secret,
      },
    };
  });

  const updateAccountStatus = Effect.fn("FineJiraService.updateAccountStatus")(function* (
    accountId: string,
    patch: {
      readonly status: FineJiraAccountStatus;
      readonly viewerUsername?: string | null;
      readonly viewerDisplayName?: string | null;
      readonly lastError: string | null;
    },
  ) {
    const checkedAt = yield* nowIso;
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const cfg = yield* readConfig();
        let updated: StoredAccount | null = null;
        const nextAccounts = cfg.accounts.map((account) => {
          if (account.id !== accountId) return account;
          updated = {
            ...account,
            status: patch.status,
            viewerUsername:
              patch.viewerUsername === undefined ? account.viewerUsername : patch.viewerUsername,
            viewerDisplayName:
              patch.viewerDisplayName === undefined
                ? account.viewerDisplayName
                : patch.viewerDisplayName,
            lastCheckedAt: checkedAt,
            lastError: patch.lastError,
          };
          return updated;
        });
        if (updated) {
          yield* writeConfig({ ...cfg, accounts: nextAccounts });
        }
        return updated;
      }),
    );
  });

  const probeAccountInternal = Effect.fn("FineJiraService.probeAccountInternal")(function* (
    accountId: string,
  ): Effect.fn.Return<FineJiraAccount, FineJiraServiceError> {
    const { account, auth } = yield* resolveAccountAuth(accountId);
    const probed = yield* client.myself(auth).pipe(Effect.result);
    if (probed._tag === "Success") {
      const updated = yield* updateAccountStatus(account.id, {
        status: "connected",
        viewerUsername: probed.success.username,
        viewerDisplayName: probed.success.displayName,
        lastError: null,
      });
      return yield* toPublicAccount(updated ?? account);
    }
    const err = probed.failure;
    const status: FineJiraAccountStatus = err.reason === "auth_expired" ? "auth_expired" : "error";
    const updated = yield* updateAccountStatus(account.id, {
      status,
      lastError: err.detail,
    });
    return yield* toPublicAccount(updated ?? account);
  });

  const pollSingleRule = Effect.fn("FineJiraService.pollSingleRule")(function* (
    rule: StoredRule,
    options?: { readonly suppressIssueKey?: string },
  ): Effect.fn.Return<void, never> {
    const authResult = yield* resolveAccountAuth(rule.accountId).pipe(Effect.result);
    if (authResult._tag === "Failure") {
      const polledAt = yield* nowIso;
      yield* lock
        .withPermits(1)(
          Effect.gen(function* () {
            const state = yield* readState();
            const prev = state.ruleSnapshots[rule.id];
            yield* writeState({
              ...state,
              ruleSnapshots: {
                ...state.ruleSnapshots,
                [rule.id]: {
                  initialized: prev?.initialized ?? false,
                  lastPolledAt: polledAt,
                  lastError: authResult.failure.message,
                  total: prev?.total ?? 0,
                  items: prev?.items ?? [],
                },
              },
            });
          }),
        )
        .pipe(Effect.ignore);
      return;
    }

    const { account, auth } = authResult.success;
    const searchResult = yield* client
      .search({ auth, jql: rule.jql, maxResults: 50 })
      .pipe(Effect.result);
    const polledAt = yield* nowIso;

    if (searchResult._tag === "Failure") {
      const err = searchResult.failure;
      if (err.reason === "auth_expired") {
        yield* updateAccountStatus(account.id, {
          status: "auth_expired",
          lastError: err.detail,
        }).pipe(Effect.ignore);
      }
      yield* lock
        .withPermits(1)(
          Effect.gen(function* () {
            const state = yield* readState();
            const prev = state.ruleSnapshots[rule.id];
            yield* writeState({
              ...state,
              lastPollCycleAt: polledAt,
              ruleSnapshots: {
                ...state.ruleSnapshots,
                [rule.id]: {
                  initialized: prev?.initialized ?? false,
                  lastPolledAt: polledAt,
                  lastError: err.detail,
                  total: prev?.total ?? 0,
                  items: prev?.items ?? [],
                },
              },
            });
          }),
        )
        .pipe(Effect.ignore);
      return;
    }

    if (account.status !== "connected") {
      yield* updateAccountStatus(account.id, {
        status: "connected",
        lastError: null,
      }).pipe(Effect.ignore);
    }

    yield* lock
      .withPermits(1)(
        Effect.gen(function* () {
          const state = yield* readState();
          const viewerIdentities: FineJiraViewerIdentities = {
            usernames: [account.viewerUsername, account.username].filter(
              (v): v is string => typeof v === "string" && v.trim().length > 0,
            ),
            displayNames: [account.viewerDisplayName].filter(
              (v): v is string => typeof v === "string" && v.trim().length > 0,
            ),
          };
          const suppressedIssueKeys = options?.suppressIssueKey
            ? new Set([options.suppressIssueKey.trim().toUpperCase()])
            : undefined;
          const diff = computeRulePollDiff({
            previous: state.ruleSnapshots[rule.id],
            fetched: searchResult.success.items,
            total: searchResult.success.total,
            polledAt,
            viewerIdentities,
            ...(searchResult.success.commentActorsByKey
              ? { commentActorsByKey: searchResult.success.commentActorsByKey }
              : {}),
            ...(suppressedIssueKeys ? { suppressedIssueKeys } : {}),
          });
          const nextUnread: Record<string, "new" | "updated"> = { ...state.unreadByKey };
          if (rule.notifyOnNew) {
            for (const entry of diff.newlyUnread) {
              const cKey = issueCompositeKey(rule.accountId, entry.key);
              // Preserve "new" over "updated" if already unread as new.
              if (nextUnread[cKey] !== "new") {
                nextUnread[cKey] = entry.reason;
              }
            }
          }
          for (const removedKey of diff.removedKeys) {
            const cKey = issueCompositeKey(rule.accountId, removedKey);
            const stillMatchedElsewhere = Object.entries(state.ruleSnapshots).some(
              ([otherRuleId, snap]) =>
                otherRuleId !== rule.id &&
                snap.items.some((item) => item.key.toUpperCase() === removedKey),
            );
            if (!stillMatchedElsewhere) {
              delete nextUnread[cKey];
            }
          }
          yield* writeState({
            ...state,
            lastPollCycleAt: polledAt,
            ruleSnapshots: {
              ...state.ruleSnapshots,
              [rule.id]: diff.nextSnapshot,
            },
            unreadByKey: nextUnread,
          });
        }),
      )
      .pipe(Effect.ignore);
  });

  const buildOverview = Effect.fn("FineJiraService.buildOverview")(function* (
    projectId?: ProjectId,
  ): Effect.fn.Return<FineJiraOverviewResult, FineJiraServiceError> {
    const cfg = yield* readConfig();
    const state = yield* readState();
    const accounts = yield* Effect.forEach(cfg.accounts, toPublicAccount, { concurrency: 4 });
    const accountById = new Map(accounts.map((acc) => [acc.id, acc]));

    const filteredRules = projectId
      ? cfg.rules.filter((rule) => rule.projectId === projectId)
      : cfg.rules;

    const rules: FineJiraProjectRule[] = filteredRules.map((rule) => {
      const snap = state.ruleSnapshots[rule.id];
      return {
        ...rule,
        lastPolledAt: snap?.lastPolledAt ?? null,
        lastError: snap?.lastError ?? null,
        matchCount: snap?.total ?? 0,
      };
    });

    const dedupedItems = new Map<string, FineJiraInboxItem>();
    for (const rule of filteredRules) {
      const snap = state.ruleSnapshots[rule.id];
      const account = accountById.get(rule.accountId);
      if (!snap || !account) continue;
      for (const item of snap.items) {
        const cKey = issueCompositeKey(rule.accountId, item.key);
        const itemMapKey = `${rule.projectId}::${cKey}`;
        if (dedupedItems.has(itemMapKey)) continue;
        const unreadReason = state.unreadByKey[cKey] ?? null;
        const itemRounds = [...(state.roundsByKey?.[cKey] ?? [])];
        const latestRoundKind = itemRounds[itemRounds.length - 1]?.workflowKind;
        const workflowKind =
          rule.workflowKind ?? latestRoundKind ?? inferWorkflowKind({ accountId: rule.accountId });
        dedupedItems.set(itemMapKey, {
          ...item,
          accountId: account.id,
          accountName: account.name,
          siteHost: siteHostOf(account.baseUrl),
          ruleId: rule.id,
          ruleName: rule.name,
          projectId: rule.projectId,
          workflowKind,
          docDir: rule.docDir?.trim() || null,
          isUnread: unreadReason !== null,
          unreadReason,
          linkedThreadIds: state.linkedThreadsByKey[cKey] ?? [],
          rounds: itemRounds,
        });
      }
    }

    // Include locally created issues so new feature/refactor tasks appear immediately before the next poll.
    for (const [cKey, created] of Object.entries(state.createdIssuesByKey ?? {})) {
      if (projectId && created.projectId !== projectId) continue;
      const itemMapKey = `${created.projectId}::${cKey}`;
      if (dedupedItems.has(itemMapKey)) continue;
      const account = accountById.get(created.accountId);
      if (!account) continue;
      const unreadReason = state.unreadByKey[cKey] ?? null;
      const itemRounds = [...(state.roundsByKey?.[cKey] ?? [])];
      dedupedItems.set(itemMapKey, {
        key: created.key,
        summary: created.summary,
        status: created.status,
        statusCategory: created.statusCategory,
        priority: created.priority,
        issueType: created.issueType,
        assignee: created.assignee,
        assigneeUsername: created.assigneeUsername,
        reporter: created.reporter,
        updated: created.updated,
        created: created.created,
        url: created.url,
        labels: [...created.labels],
        commentCount: created.commentCount,
        pluginId: created.pluginId,
        accountId: account.id,
        accountName: account.name,
        siteHost: siteHostOf(account.baseUrl),
        ruleId: "finecode-created",
        ruleName: "FineCode Created",
        projectId: created.projectId,
        workflowKind: created.workflowKind,
        docDir: created.docDir,
        isUnread: unreadReason !== null,
        unreadReason,
        linkedThreadIds: state.linkedThreadsByKey[cKey] ?? [],
        rounds: itemRounds,
      });
    }

    const items = [...dedupedItems.values()].toSorted((a, b) => {
      if (a.isUnread !== b.isUnread) return a.isUnread ? -1 : 1;
      return b.updated.localeCompare(a.updated);
    });

    const unreadCount = items.filter((item) => item.isUnread).length;
    const worklogConfig = resolveEffectiveWorklogConfig(cfg);
    const wlState = state.worklogState ?? EMPTY_WORKLOG_STATE;
    const todayKey = formatLocalDateKeyFromMillis(yield* Clock.currentTimeMillis);
    const loggedTodaySeconds =
      wlState.loggedTodayDate === todayKey ? wlState.loggedTodaySeconds : 0;
    const worklog: FineJiraWorklogStatus = {
      config: worklogConfig,
      lastRunDate: wlState.lastRunDate,
      lastRunAt: wlState.lastRunAt,
      lastRunStatus: wlState.lastRunStatus,
      lastRunSummary: wlState.lastRunSummary,
      loggedTodaySeconds,
      pendingDraft: wlState.pendingDraft,
    };

    const featureProfiles = projectId
      ? (cfg.featureProfiles ?? []).filter((p) => p.projectId === projectId)
      : [...(cfg.featureProfiles ?? [])];
    const threadBindings = collectThreadBindings(cfg, state);

    return {
      accounts,
      rules,
      items,
      unreadCount,
      lastPollCycleAt: state.lastPollCycleAt,
      worklog,
      featureProfiles,
      threadBindings,
    };
  });

  const getOverview: FineJiraService["Service"]["getOverview"] = Effect.fn(
    "FineJiraService.getOverview",
  )(function* (input) {
    return yield* buildOverview(input.projectId);
  });

  const upsertAccount: FineJiraService["Service"]["upsertAccount"] = Effect.fn(
    "FineJiraService.upsertAccount",
  )(function* (input) {
    const normalizedUrl = normalizeJiraBaseUrl(input.baseUrl);
    if (!normalizedUrl) {
      return yield* new FineJiraValidationError({
        field: "baseUrl",
        detail: "Please provide a valid Jira URL (for example https://jira.example.com).",
      });
    }

    const accountId = yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const cfg = yield* readConfig();
        const existing = input.id ? cfg.accounts.find((a) => a.id === input.id) : undefined;
        const id =
          existing?.id ??
          input.id ??
          `jira-${(yield* random.uuidV4().pipe(Effect.mapError((cause) => toOperationError("upsertAccount", cause)))).slice(0, 8)}`;

        if (input.clearSecret) {
          yield* removeSecret(id);
        } else if (input.secret !== undefined && input.secret.trim().length > 0) {
          yield* setSecretString(id, input.secret.trim());
        }

        const nextAccount: StoredAccount = {
          id,
          name: input.name.trim(),
          baseUrl: normalizedUrl,
          authType: input.authType as FineJiraAuthType,
          username: input.username.trim(),
          status: existing ? existing.status : "unverified",
          viewerUsername: existing?.viewerUsername ?? null,
          viewerDisplayName: existing?.viewerDisplayName ?? null,
          lastCheckedAt: existing?.lastCheckedAt ?? null,
          lastError: existing?.lastError ?? null,
        };

        const nextAccounts = existing
          ? cfg.accounts.map((a) => (a.id === id ? nextAccount : a))
          : [...cfg.accounts, nextAccount];
        yield* writeConfig({ ...cfg, accounts: nextAccounts });
        return id;
      }),
    );

    const secretOpt = yield* getSecretString(accountId);
    if (Option.isSome(secretOpt) && secretOpt.value.trim().length > 0) {
      return yield* probeAccountInternal(accountId).pipe(
        Effect.catch(() =>
          readConfig().pipe(
            Effect.flatMap((cfg) => {
              const found = cfg.accounts.find((a) => a.id === accountId);
              return found
                ? toPublicAccount(found)
                : Effect.fail(
                    new FineJiraOperationError({
                      operation: "upsertAccount",
                      detail: "Saved Jira account could not be loaded.",
                    }),
                  );
            }),
          ),
        ),
      );
    }

    const cfg = yield* readConfig();
    const saved = cfg.accounts.find((a) => a.id === accountId)!;
    return yield* toPublicAccount(saved);
  });

  const deleteAccount: FineJiraService["Service"]["deleteAccount"] = Effect.fn(
    "FineJiraService.deleteAccount",
  )(function* (input) {
    yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const cfg = yield* readConfig();
        const removedRuleIds = new Set(
          cfg.rules.filter((r) => r.accountId === input.accountId).map((r) => r.id),
        );
        yield* writeConfig({
          ...cfg,
          accounts: cfg.accounts.filter((a) => a.id !== input.accountId),
          rules: cfg.rules.filter((r) => r.accountId !== input.accountId),
        });
        yield* removeSecret(input.accountId);
        if (removedRuleIds.size > 0) {
          const state = yield* readState();
          const nextSnapshots = Object.fromEntries(
            Object.entries(state.ruleSnapshots).filter(([ruleId]) => !removedRuleIds.has(ruleId)),
          );
          yield* writeState({ ...state, ruleSnapshots: nextSnapshots });
        }
      }),
    );
    return { ok: true };
  });

  const probeAccount: FineJiraService["Service"]["probeAccount"] = Effect.fn(
    "FineJiraService.probeAccount",
  )(function* (input) {
    return yield* probeAccountInternal(input.accountId);
  });

  const listFavouriteFilters: FineJiraService["Service"]["listFavouriteFilters"] = Effect.fn(
    "FineJiraService.listFavouriteFilters",
  )(function* (input) {
    const { auth } = yield* resolveAccountAuth(input.accountId);
    const filters = yield* client
      .getFavouriteFilters(auth)
      .pipe(Effect.mapError((cause) => toOperationError("listFavouriteFilters", cause)));
    return { filters };
  });

  const upsertRule: FineJiraService["Service"]["upsertRule"] = Effect.fn(
    "FineJiraService.upsertRule",
  )(function* (input) {
    const parsedFromUrl = parseJiraSearchUrl(input.jql);
    const cleanJql = (parsedFromUrl?.jql ?? input.jql).trim();
    if (!cleanJql) {
      return yield* new FineJiraValidationError({
        field: "jql",
        detail: "JQL filter cannot be empty.",
      });
    }

    const savedRule = yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const cfg = yield* readConfig();
        const accountExists = cfg.accounts.some((a) => a.id === input.accountId);
        if (!accountExists) {
          return yield* new FineJiraValidationError({
            field: "accountId",
            detail: `Jira account '${input.accountId}' does not exist.`,
          });
        }
        const existing = input.id ? cfg.rules.find((r) => r.id === input.id) : undefined;
        const id =
          existing?.id ??
          input.id ??
          `rule-${(yield* random.uuidV4().pipe(Effect.mapError((cause) => toOperationError("upsertRule", cause)))).slice(0, 8)}`;

        const nextRule: StoredRule = {
          id,
          projectId: input.projectId,
          accountId: input.accountId,
          name: input.name.trim(),
          jql: cleanJql,
          enabled: input.enabled,
          pollIntervalSeconds: clampPollInterval(input.pollIntervalSeconds),
          notifyOnNew: input.notifyOnNew,
          autoTransitionName: input.autoTransitionName?.trim() || null,
          ...(input.workflowKind
            ? { workflowKind: input.workflowKind }
            : isWorkJiraAccountId(input.accountId)
              ? { workflowKind: "feature" as const }
              : {}),
          ...(input.docDir?.trim() ? { docDir: input.docDir.trim() } : {}),
        };

        const nextRules = existing
          ? cfg.rules.map((r) => (r.id === id ? nextRule : r))
          : [...cfg.rules, nextRule];
        yield* writeConfig({ ...cfg, rules: nextRules });

        // Reset baseline snapshot if JQL or account changed so we don't fire stale diffs.
        if (
          existing &&
          (existing.jql !== nextRule.jql || existing.accountId !== nextRule.accountId)
        ) {
          const state = yield* readState();
          const nextSnapshots = { ...state.ruleSnapshots };
          delete nextSnapshots[id];
          yield* writeState({ ...state, ruleSnapshots: nextSnapshots });
        }

        return nextRule;
      }),
    );

    if (savedRule.enabled) {
      yield* pollSingleRule(savedRule);
    }

    const state = yield* readState();
    const snap = state.ruleSnapshots[savedRule.id];
    return {
      ...savedRule,
      lastPolledAt: snap?.lastPolledAt ?? null,
      lastError: snap?.lastError ?? null,
      matchCount: snap?.total ?? 0,
    };
  });

  const deleteRule: FineJiraService["Service"]["deleteRule"] = Effect.fn(
    "FineJiraService.deleteRule",
  )(function* (input) {
    yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const cfg = yield* readConfig();
        yield* writeConfig({
          ...cfg,
          rules: cfg.rules.filter((r) => r.id !== input.ruleId),
        });
        const state = yield* readState();
        if (input.ruleId in state.ruleSnapshots) {
          const nextSnapshots = { ...state.ruleSnapshots };
          delete nextSnapshots[input.ruleId];
          yield* writeState({ ...state, ruleSnapshots: nextSnapshots });
        }
      }),
    );
    return { ok: true };
  });

  const testJql: FineJiraService["Service"]["testJql"] = Effect.fn("FineJiraService.testJql")(
    function* (input) {
      const parsed = parseJiraSearchUrl(input.jql);
      const cleanJql = (parsed?.jql ?? input.jql).trim();
      const { auth } = yield* resolveAccountAuth(input.accountId);
      const res = yield* client
        .search({ auth, jql: cleanJql, maxResults: input.maxResults ?? 15 })
        .pipe(Effect.mapError((cause) => toOperationError("testJql", cause)));
      return { total: res.total, items: [...res.items] };
    },
  );

  const pollNow: FineJiraService["Service"]["pollNow"] = Effect.fn("FineJiraService.pollNow")(
    function* (input) {
      const cfg = yield* readConfig();
      const targets = cfg.rules.filter((rule) => {
        if (!rule.enabled) return false;
        if (input.ruleId && rule.id !== input.ruleId) return false;
        if (input.projectId && rule.projectId !== input.projectId) return false;
        return true;
      });
      yield* Effect.forEach(targets, (rule) => pollSingleRule(rule), { concurrency: 3 });
      return yield* buildOverview(input.projectId);
    },
  );

  const markRead: FineJiraService["Service"]["markRead"] = Effect.fn("FineJiraService.markRead")(
    function* (input) {
      yield* lock.withPermits(1)(
        Effect.gen(function* () {
          const cfg = yield* readConfig();
          const state = yield* readState();
          const nextUnread: Record<string, "new" | "updated"> = { ...state.unreadByKey };
          if (input.all) {
            for (const k of Object.keys(nextUnread)) delete nextUnread[k];
          } else if (input.accountId && input.issueKey) {
            delete nextUnread[issueCompositeKey(input.accountId, input.issueKey)];
          } else if (input.projectId) {
            const rules = cfg.rules.filter((r) => r.projectId === input.projectId);
            for (const rule of rules) {
              const snap = state.ruleSnapshots[rule.id];
              for (const item of snap?.items ?? []) {
                delete nextUnread[issueCompositeKey(rule.accountId, item.key)];
              }
            }
          }
          yield* writeState({ ...state, unreadByKey: nextUnread });
        }),
      );
      return { ok: true };
    },
  );

  const getIssueDetail: FineJiraService["Service"]["getIssueDetail"] = Effect.fn(
    "FineJiraService.getIssueDetail",
  )(function* (input) {
    const { account, auth } = yield* resolveAccountAuth(input.accountId);
    const raw = yield* client
      .getIssue({ auth, issueKey: input.issueKey })
      .pipe(Effect.mapError((cause) => toOperationError("getIssueDetail", cause)));

    const cKey = issueCompositeKey(account.id, raw.summary.key);
    // Mark as read when opened in detail view.
    const { linkedThreadIds, rounds } = yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const state = yield* readState();
        if (cKey in state.unreadByKey) {
          const nextUnread = { ...state.unreadByKey };
          delete nextUnread[cKey];
          yield* writeState({ ...state, unreadByKey: nextUnread });
        }
        return {
          linkedThreadIds: state.linkedThreadsByKey[cKey] ?? [],
          rounds: [...(state.roundsByKey?.[cKey] ?? [])],
        };
      }),
    );

    return {
      ...raw.summary,
      accountId: account.id,
      accountName: account.name,
      projectKey: raw.projectKey,
      descriptionMarkdown: raw.descriptionMarkdown,
      descriptionRaw: raw.descriptionRaw,
      comments: [...raw.comments],
      attachments: [...raw.attachments],
      transitions: [...raw.transitions],
      customFields: [...raw.customFields],
      linkedThreadIds,
      rounds,
    };
  });

  const getAttachmentData: FineJiraService["Service"]["getAttachmentData"] = Effect.fn(
    "FineJiraService.getAttachmentData",
  )(function* (input) {
    const { auth } = yield* resolveAccountAuth(input.accountId);
    const binary = yield* client
      .fetchAttachment({
        auth,
        contentUrl: input.contentUrl,
        filename: input.filename,
        mimeType: input.mimeType,
      })
      .pipe(Effect.mapError((cause) => toOperationError("getAttachmentData", cause)));
    const base64 = Buffer.from(binary.bytes).toString("base64");
    return {
      filename: binary.filename,
      mimeType: binary.mimeType,
      dataUrl: `data:${binary.mimeType};base64,${base64}`,
      size: binary.bytes.byteLength,
    };
  });

  const syncAfterSelfMutation = Effect.fn("FineJiraService.syncAfterSelfMutation")(function* (
    accountId: string,
    issueKey: string,
  ) {
    const cKey = issueCompositeKey(accountId, issueKey);
    yield* lock
      .withPermits(1)(
        Effect.gen(function* () {
          const state = yield* readState();
          if (cKey in state.unreadByKey) {
            const nextUnread = { ...state.unreadByKey };
            delete nextUnread[cKey];
            yield* writeState({ ...state, unreadByKey: nextUnread });
          }
        }),
      )
      .pipe(Effect.ignore);

    const cfg = yield* readConfig().pipe(Effect.orElseSucceed(() => null));
    if (!cfg) return;
    const affected = cfg.rules.filter((r) => r.enabled && r.accountId === accountId);
    if (affected.length === 0) return;
    yield* Effect.forEach(
      affected,
      (rule) => pollSingleRule(rule, { suppressIssueKey: issueKey }),
      { concurrency: 2 },
    );
  });

  const uploadAttachments: FineJiraService["Service"]["uploadAttachments"] = Effect.fn(
    "FineJiraService.uploadAttachments",
  )(function* (input) {
    const issueKey = input.issueKey.trim();
    if (!issueKey) {
      return yield* new FineJiraValidationError({
        field: "issueKey",
        detail: "Jira issue key cannot be empty.",
      });
    }
    if (input.filePaths.length === 0) {
      return yield* new FineJiraValidationError({
        field: "filePaths",
        detail: "At least one local file path is required.",
      });
    }
    if (input.filePaths.length > MAX_UPLOAD_BATCH_FILES) {
      return yield* new FineJiraValidationError({
        field: "filePaths",
        detail: `At most ${MAX_UPLOAD_BATCH_FILES} files can be uploaded in a single request.`,
      });
    }

    const { account, auth } = yield* resolveAccountAuth(input.accountId);
    const skipExisting = input.skipExisting !== false;

    const preparedFiles: Array<{
      readonly filePath: string;
      readonly filename: string;
      readonly mimeType: string;
      readonly bytes: Uint8Array;
    }> = [];
    const seenPaths = new Set<string>();
    const baseCwd = input.cwd?.trim();

    for (const rawPath of input.filePaths) {
      const trimmedPath = rawPath.trim();
      if (!trimmedPath) continue;
      let resolvedPath: string;
      if (path.isAbsolute(trimmedPath)) {
        resolvedPath = path.normalize(trimmedPath);
      } else if (baseCwd) {
        resolvedPath = path.resolve(baseCwd, trimmedPath);
      } else {
        return yield* new FineJiraValidationError({
          field: "filePaths",
          detail: `Relative file path "${trimmedPath}" requires an absolute path or active workspace directory.`,
        });
      }
      if (seenPaths.has(resolvedPath)) continue;
      seenPaths.add(resolvedPath);

      const fileInfo = yield* fs.stat(resolvedPath).pipe(
        Effect.mapError(
          (cause) =>
            new FineJiraValidationError({
              field: "filePaths",
              detail: `Local file not found or unreadable: ${resolvedPath}`,
              cause,
            }),
        ),
      );
      if (fileInfo.type !== "File") {
        return yield* new FineJiraValidationError({
          field: "filePaths",
          detail: `Path is not a regular file: ${resolvedPath}`,
        });
      }
      const filename = path.basename(resolvedPath);
      if (Number(fileInfo.size) > MAX_UPLOAD_ATTACHMENT_BYTES) {
        return yield* new FineJiraValidationError({
          field: "filePaths",
          detail: `File "${filename}" exceeds the ${MAX_UPLOAD_ATTACHMENT_BYTES / (1024 * 1024)} MB upload limit.`,
        });
      }
      const bytes = yield* fs
        .readFile(resolvedPath)
        .pipe(Effect.mapError((cause) => toOperationError("uploadAttachments", cause)));
      preparedFiles.push({
        filePath: resolvedPath,
        filename,
        mimeType: inferAttachmentMimeType(filename),
        bytes: Uint8Array.from(bytes),
      });
    }

    if (preparedFiles.length === 0) {
      return yield* new FineJiraValidationError({
        field: "filePaths",
        detail: "At least one valid local file path is required.",
      });
    }

    let resolvedIssueKey = issueKey;
    const knownAttachments: FineJiraAttachment[] = [];

    if (skipExisting) {
      const preflight = yield* client.getIssue({ auth, issueKey }).pipe(Effect.result);
      if (preflight._tag === "Failure") {
        const err = preflight.failure;
        if (err.reason === "auth_expired") {
          yield* updateAccountStatus(account.id, {
            status: "auth_expired",
            lastError: err.detail,
          }).pipe(Effect.ignore);
        }
        return yield* toOperationError("uploadAttachments", err);
      }
      resolvedIssueKey = preflight.success.summary.key;
      knownAttachments.push(...preflight.success.attachments);
    }

    const results: FineJiraUploadAttachmentItem[] = [];
    const uploadedIds: string[] = [];
    let uploadedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    let abortedError: FineJiraClientError | null = null;

    for (const file of preparedFiles) {
      if (abortedError !== null) {
        results.push({
          filePath: file.filePath,
          filename: file.filename,
          status: "failed",
          attachment: null,
          error: `Skipped after earlier failure: ${abortedError.detail}`,
          errorReason: abortedError.reason,
        });
        failedCount += 1;
        continue;
      }

      if (skipExisting) {
        const duplicate = knownAttachments.find(
          (att) => att.filename === file.filename && att.size === file.bytes.byteLength,
        );
        if (duplicate) {
          results.push({
            filePath: file.filePath,
            filename: file.filename,
            status: "skipped_duplicate",
            attachment: duplicate,
            error: null,
            errorReason: null,
          });
          skippedCount += 1;
          continue;
        }
      }

      const uploadRes = yield* client
        .addAttachment({
          auth,
          issueKey: resolvedIssueKey,
          filename: file.filename,
          mimeType: file.mimeType,
          bytes: file.bytes,
        })
        .pipe(Effect.result);

      if (uploadRes._tag === "Success") {
        const attachment = uploadRes.success;
        knownAttachments.push(attachment);
        uploadedIds.push(attachment.id);
        results.push({
          filePath: file.filePath,
          filename: file.filename,
          status: "uploaded",
          attachment,
          error: null,
          errorReason: null,
        });
        uploadedCount += 1;
        continue;
      }

      const err = uploadRes.failure;
      if (err.reason === "auth_expired") {
        yield* updateAccountStatus(account.id, {
          status: "auth_expired",
          lastError: err.detail,
        }).pipe(Effect.ignore);
      }

      const isFatalAccountOrIssueError =
        err.reason === "auth_expired" || err.reason === "forbidden" || err.reason === "not_found";
      if (isFatalAccountOrIssueError && uploadedCount === 0) {
        return yield* toOperationError("uploadAttachments", err);
      }

      results.push({
        filePath: file.filePath,
        filename: file.filename,
        status: "failed",
        attachment: null,
        error: err.detail,
        errorReason: err.reason,
      });
      failedCount += 1;
      if (isFatalAccountOrIssueError) {
        abortedError = err;
      }
    }

    if (
      account.status !== "connected" &&
      abortedError === null &&
      uploadedCount + skippedCount > 0
    ) {
      yield* updateAccountStatus(account.id, {
        status: "connected",
        lastError: null,
      }).pipe(Effect.ignore);
    }

    let verified = false;
    let finalAttachments: FineJiraAttachment[] = [...knownAttachments];

    if (uploadedCount > 0) {
      const readBack = yield* client
        .getIssue({ auth, issueKey: resolvedIssueKey })
        .pipe(Effect.result);
      if (readBack._tag === "Success") {
        resolvedIssueKey = readBack.success.summary.key;
        finalAttachments = [...readBack.success.attachments];
        const readBackIds = new Set(finalAttachments.map((att) => att.id));
        verified = uploadedIds.every((id) => readBackIds.has(id));
      }
    } else if (failedCount === 0) {
      verified = true;
    }

    if (uploadedCount > 0) {
      const uploadedNames = results
        .filter((item) => item.status === "uploaded" && item.attachment !== null)
        .map((item) => item.attachment!.filename);
      if (uploadedNames.length > 0) {
        const cKey = issueCompositeKey(input.accountId, resolvedIssueKey);
        const ts = yield* nowIso;
        yield* lock
          .withPermits(1)(
            Effect.gen(function* () {
              const state = yield* readState();
              const rounds = state.roundsByKey?.[cKey];
              if (!rounds || rounds.length === 0) return;
              const lastIdx = rounds.length - 1;
              const active = rounds[lastIdx]!;
              if (active.status === "archived") return;
              const mergedNames = [...new Set([...active.attachmentNames, ...uploadedNames])];
              const nextRounds = rounds.map((r, idx) =>
                idx === lastIdx ? { ...r, attachmentNames: mergedNames, updatedAt: ts } : r,
              );
              yield* writeState({
                ...state,
                roundsByKey: {
                  ...state.roundsByKey,
                  [cKey]: nextRounds,
                },
              });
            }),
          )
          .pipe(Effect.ignore);
      }
      yield* syncAfterSelfMutation(input.accountId, resolvedIssueKey);
    }

    return {
      ok: failedCount === 0 && (uploadedCount === 0 || verified),
      issueKey: resolvedIssueKey,
      verified,
      uploadedCount,
      skippedCount,
      failedCount,
      results,
      attachments: finalAttachments,
    };
  });

  const addComment: FineJiraService["Service"]["addComment"] = Effect.fn(
    "FineJiraService.addComment",
  )(function* (input) {
    const { auth } = yield* resolveAccountAuth(input.accountId);
    yield* client
      .addComment({ auth, issueKey: input.issueKey, body: input.body })
      .pipe(Effect.mapError((cause) => toOperationError("addComment", cause)));
    yield* syncAfterSelfMutation(input.accountId, input.issueKey);
    return { ok: true };
  });

  const transitionIssue: FineJiraService["Service"]["transitionIssue"] = Effect.fn(
    "FineJiraService.transitionIssue",
  )(function* (input) {
    const { auth } = yield* resolveAccountAuth(input.accountId);
    yield* client
      .transitionIssue({
        auth,
        issueKey: input.issueKey,
        transitionId: input.transitionId,
        comment: input.comment,
        fields: input.fields,
      })
      .pipe(Effect.mapError((cause) => toOperationError("transitionIssue", cause)));

    // Refresh rules tied to this account silently so self-initiated status changes do not fire unread alerts.
    yield* syncAfterSelfMutation(input.accountId, input.issueKey);
    return { ok: true };
  });

  const assignIssue: FineJiraService["Service"]["assignIssue"] = Effect.fn(
    "FineJiraService.assignIssue",
  )(function* (input) {
    const { auth } = yield* resolveAccountAuth(input.accountId);
    yield* client
      .assignIssue({ auth, issueKey: input.issueKey, username: input.username })
      .pipe(Effect.mapError((cause) => toOperationError("assignIssue", cause)));

    yield* syncAfterSelfMutation(input.accountId, input.issueKey);
    return { ok: true };
  });

  const searchAssignableUsers: FineJiraService["Service"]["searchAssignableUsers"] = Effect.fn(
    "FineJiraService.searchAssignableUsers",
  )(function* (input) {
    const { auth } = yield* resolveAccountAuth(input.accountId);
    const users = yield* client
      .searchAssignableUsers({ auth, projectKey: input.projectKey, query: input.query })
      .pipe(Effect.mapError((cause) => toOperationError("searchAssignableUsers", cause)));
    return { users: [...users] };
  });

  const linkThread: FineJiraService["Service"]["linkThread"] = Effect.fn(
    "FineJiraService.linkThread",
  )(function* (input) {
    const parsedKey = parseJiraIssueKeyInput(input.issueKey);
    if (!parsedKey) {
      return yield* new FineJiraValidationError({
        field: "issueKey",
        detail: "Please enter a valid Jira issue key or browse URL (for example PROJ-101).",
      });
    }
    yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const cfg = yield* readConfig();
        const state = yield* readState();
        const resolvedAccountId = resolveAccountIdForIssueInput(
          cfg,
          state,
          input.issueKey,
          parsedKey,
          input.accountId,
        );
        const nextBindings = bindThreadInState(state, input.threadId, resolvedAccountId, parsedKey);
        yield* writeState({
          ...state,
          ...nextBindings,
        });
      }),
    );
    return { ok: true };
  });

  const unbindThread: FineJiraService["Service"]["unbindThread"] = Effect.fn(
    "FineJiraService.unbindThread",
  )(function* (input) {
    yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const state = yield* readState();
        const nextBindings = unbindThreadInState(state, input.threadId);
        yield* writeState({
          ...state,
          ...nextBindings,
        });
      }),
    );
    return { ok: true };
  });

  const getThreadBinding: FineJiraService["Service"]["getThreadBinding"] = Effect.fn(
    "FineJiraService.getThreadBinding",
  )(function* (threadId) {
    const cfg = yield* readConfig();
    const state = yield* readState();
    const explicit = state.boundIssueByThreadId?.[threadId];
    if (explicit) {
      return enrichThreadBinding(cfg, state, threadId, explicit.accountId, explicit.issueKey);
    }
    for (const [cKey, threadIds] of Object.entries(state.linkedThreadsByKey)) {
      if (!threadIds.includes(threadId)) continue;
      const parsed = parseIssueCompositeKey(cKey);
      if (parsed) {
        return enrichThreadBinding(cfg, state, threadId, parsed.accountId, parsed.issueKey);
      }
    }
    return null;
  });

  const startRound: FineJiraService["Service"]["startRound"] = Effect.fn(
    "FineJiraService.startRound",
  )(function* (input) {
    const issueKey = input.issueKey.trim();
    if (!issueKey) {
      return yield* new FineJiraValidationError({
        field: "issueKey",
        detail: "Jira issue key cannot be empty.",
      });
    }
    const cKey = issueCompositeKey(input.accountId, issueKey);
    const ts = yield* nowIso;
    const workflowKind = inferWorkflowKind({
      explicit: input.workflowKind,
      accountId: input.accountId,
      baseBranch: input.baseBranch,
    });
    const baseBranch =
      input.baseBranch?.trim() || (workflowKind === "feature" ? "feature" : "release");

    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const state = yield* readState();
        const existingRounds = state.roundsByKey?.[cKey] ?? [];
        const roundNumber = existingRounds.length + 1;
        const trigger = input.trigger ?? (roundNumber > 1 ? "reopened" : "new");
        const hasThread = input.threadId !== undefined;
        const nextActiveStep: FineJiraRoundStepId =
          workflowKind === "feature" ? "feature_design" : "reproduce";
        const round: FineJiraBugRound = {
          roundNumber,
          workflowKind,
          trigger,
          status: "running",
          baseBranch,
          docDir: input.docDir?.trim() || (workflowKind === "feature" ? "docs/features" : null),
          docPaths: [],
          experimentBranch: null,
          worklogActive: true,
          handedOffTo: null,
          worktreePath: input.worktreePath?.trim() || null,
          threadId: input.threadId ?? null,
          threadTitle: input.threadTitle?.trim() || null,
          currentStep: hasThread ? nextActiveStep : "worktree",
          steps: makeInitialRoundSteps(hasThread, baseBranch, workflowKind),
          gate: null,
          commitSha: null,
          commentId: null,
          attachmentNames: [],
          highRiskCount: null,
          startedAt: ts,
          updatedAt: ts,
          archivedAt: null,
        };

        const nextUnread = { ...state.unreadByKey };
        delete nextUnread[cKey];
        const nextThreadBindings = input.threadId
          ? bindThreadInState(state, input.threadId, input.accountId, issueKey)
          : {
              linkedThreadsByKey: state.linkedThreadsByKey,
              ...(state.boundIssueByThreadId
                ? { boundIssueByThreadId: state.boundIssueByThreadId }
                : {}),
            };

        yield* writeState({
          ...state,
          unreadByKey: nextUnread,
          ...nextThreadBindings,
          roundsByKey: {
            ...state.roundsByKey,
            [cKey]: [...existingRounds, round],
          },
        });
        return round;
      }),
    );
  });

  const updateRound: FineJiraService["Service"]["updateRound"] = Effect.fn(
    "FineJiraService.updateRound",
  )(function* (input) {
    const issueKey = input.issueKey.trim();
    if (!issueKey) {
      return yield* new FineJiraValidationError({
        field: "issueKey",
        detail: "Jira issue key cannot be empty.",
      });
    }
    const cKey = issueCompositeKey(input.accountId, issueKey);
    const ts = yield* nowIso;

    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const state = yield* readState();
        const existingRounds = [...(state.roundsByKey?.[cKey] ?? [])];
        let targetIdx =
          input.roundNumber !== undefined
            ? existingRounds.findIndex((r) => r.roundNumber === input.roundNumber)
            : existingRounds.length - 1;

        if (targetIdx < 0) {
          const roundNumber = input.roundNumber ?? existingRounds.length + 1;
          const inferredKind = inferWorkflowKind({
            explicit: input.workflowKind,
            accountId: input.accountId,
          });
          const defaultBranch = inferredKind === "feature" ? "feature" : "release";
          const created: FineJiraBugRound = {
            roundNumber,
            workflowKind: inferredKind,
            trigger: roundNumber > 1 ? "reopened" : "new",
            status: "running",
            baseBranch: defaultBranch,
            docDir: input.docDir ?? (inferredKind === "feature" ? "docs/features" : null),
            docPaths: [],
            experimentBranch: null,
            worklogActive: true,
            handedOffTo: null,
            worktreePath: input.worktreePath ?? null,
            threadId: input.threadId ?? null,
            threadTitle: input.threadTitle ?? null,
            currentStep: input.currentStep ?? "worktree",
            steps: makeInitialRoundSteps(input.threadId !== undefined, defaultBranch, inferredKind),
            gate: null,
            commitSha: null,
            commentId: null,
            attachmentNames: [],
            highRiskCount: null,
            startedAt: ts,
            updatedAt: ts,
            archivedAt: null,
          };
          existingRounds.push(created);
          targetIdx = existingRounds.length - 1;
        }

        const current = existingRounds[targetIdx]!;
        const effectiveKind =
          input.workflowKind ??
          current.workflowKind ??
          inferWorkflowKind({ accountId: input.accountId, baseBranch: current.baseBranch });
        const stepOrder = getRoundStepOrder(effectiveKind);
        const stepMap = new Map(current.steps.map((s) => [s.id, s]));
        const rewindIdx =
          input.rewindToStep !== undefined ? stepOrder.indexOf(input.rewindToStep) : -1;
        if (rewindIdx >= 0 && input.rewindToStep) {
          const prevTarget = stepMap.get(input.rewindToStep);
          stepMap.set(input.rewindToStep, {
            id: input.rewindToStep,
            status: "running",
            meta: prevTarget?.meta ?? null,
            detail:
              input.rewindReason !== undefined ? input.rewindReason : (prevTarget?.detail ?? null),
          });
          for (let i = rewindIdx + 1; i < stepOrder.length; i += 1) {
            const downstreamId = stepOrder[i]!;
            stepMap.set(downstreamId, {
              id: downstreamId,
              status: "todo",
              meta: null,
              detail: null,
            });
          }
        }
        for (const patch of input.stepUpdates ?? []) {
          const prev = stepMap.get(patch.id);
          stepMap.set(patch.id, {
            id: patch.id,
            status: patch.status,
            meta: patch.meta === undefined ? (prev?.meta ?? null) : patch.meta,
            detail: patch.detail === undefined ? (prev?.detail ?? null) : patch.detail,
          });
        }
        const nextSteps = stepOrder.map(
          (id) => stepMap.get(id) ?? { id, status: "todo" as const, meta: null, detail: null },
        );

        const isRewind = rewindIdx >= 0 && input.rewindToStep !== undefined;
        const nextGate =
          input.clearGate || isRewind ? null : input.gate !== undefined ? input.gate : current.gate;
        const nextStatus = input.archive
          ? "archived"
          : isRewind
            ? "running"
            : (input.status ?? (nextGate ? "paused" : current.status));
        const nextAttachmentNames =
          input.attachmentNames !== undefined
            ? [...new Set([...current.attachmentNames, ...input.attachmentNames])]
            : [...current.attachmentNames];
        const nextDocPaths =
          input.docPaths !== undefined
            ? [...new Set([...(current.docPaths ?? []), ...input.docPaths])]
            : [...(current.docPaths ?? [])];
        const nextHandedOffTo =
          input.handedOffTo !== undefined ? input.handedOffTo : (current.handedOffTo ?? null);
        const nextWorklogActive =
          input.archive || nextStatus === "completed" || nextHandedOffTo !== null
            ? false
            : isRewind
              ? true
              : input.worklogActive !== undefined
                ? input.worklogActive
                : (current.worklogActive ?? true);

        const updated: FineJiraBugRound = {
          ...current,
          workflowKind: effectiveKind,
          status: nextStatus,
          currentStep: isRewind
            ? input.rewindToStep!
            : input.currentStep !== undefined
              ? input.currentStep
              : current.currentStep,
          steps: nextSteps,
          gate: nextGate,
          docDir: input.docDir !== undefined ? input.docDir : (current.docDir ?? null),
          docPaths: nextDocPaths,
          experimentBranch:
            input.experimentBranch !== undefined
              ? input.experimentBranch
              : (current.experimentBranch ?? null),
          worklogActive: nextWorklogActive,
          handedOffTo: nextHandedOffTo,
          worktreePath:
            input.worktreePath !== undefined ? input.worktreePath : current.worktreePath,
          threadId: input.threadId !== undefined ? input.threadId : current.threadId,
          threadTitle: input.threadTitle !== undefined ? input.threadTitle : current.threadTitle,
          commitSha: input.commitSha !== undefined ? input.commitSha : current.commitSha,
          commentId: input.commentId !== undefined ? input.commentId : current.commentId,
          attachmentNames: nextAttachmentNames,
          highRiskCount:
            input.highRiskCount !== undefined ? input.highRiskCount : current.highRiskCount,
          updatedAt: ts,
          archivedAt: input.archive
            ? (current.archivedAt ?? ts)
            : isRewind
              ? null
              : current.archivedAt,
        };

        existingRounds[targetIdx] = updated;
        const currentLinks = state.linkedThreadsByKey[cKey] ?? [];
        const nextLinks =
          updated.threadId && !currentLinks.includes(updated.threadId)
            ? [...currentLinks, updated.threadId]
            : currentLinks;

        yield* writeState({
          ...state,
          linkedThreadsByKey: {
            ...state.linkedThreadsByKey,
            [cKey]: nextLinks,
          },
          roundsByKey: {
            ...state.roundsByKey,
            [cKey]: existingRounds,
          },
        });
        return updated;
      }),
    );
  });

  const getCreateMeta: FineJiraService["Service"]["getCreateMeta"] = Effect.fn(
    "FineJiraService.getCreateMeta",
  )(function* (input) {
    const { account, auth } = yield* resolveAccountAuth(input.accountId);
    const result = yield* client
      .getCreateMeta({
        auth,
        ...(input.projectKey?.trim() ? { projectKey: input.projectKey.trim() } : {}),
      })
      .pipe(Effect.result);
    if (result._tag === "Failure") {
      if (result.failure.reason === "auth_expired") {
        yield* updateAccountStatus(account.id, {
          status: "auth_expired",
          lastError: result.failure.detail,
        }).pipe(Effect.ignore);
      }
      return yield* toOperationError("getCreateMeta", result.failure);
    }
    return result.success;
  });

  const createIssue: FineJiraService["Service"]["createIssue"] = Effect.fn(
    "FineJiraService.createIssue",
  )(function* (input) {
    const rawSummary = input.summary.trim();
    const projectKey = input.projectKey.trim();
    const issueType = input.issueType.trim();
    if (!rawSummary || !projectKey || !issueType) {
      return yield* new FineJiraValidationError({
        field: !projectKey ? "projectKey" : !issueType ? "issueType" : "summary",
        detail: "Project key, issue type, and summary are required to create a Jira issue.",
      });
    }
    const summary = formatStructuredTaskSummary({
      summary: rawSummary,
      taskCategory: input.taskCategory,
      topic: input.topic,
    });
    const resolvedWorkflowKind =
      input.workflowKind ??
      inferWorkflowKind({ accountId: input.accountId, baseBranch: "feature" });
    if (resolvedWorkflowKind === "feature" && summary.length > FEATURE_SUMMARY_HARD_MAX_CHARS) {
      return yield* new FineJiraValidationError({
        field: "summary",
        detail: `任务标题过长（当前 ${summary.length} 字，上限 ${FEATURE_SUMMARY_HARD_MAX_CHARS} 字）：「${summary}」。请将具体任务内容精简至 6~14 字（完整标题建议 ≤ 28 字）。`,
      });
    }
    const parsedParentKey = input.parentKey?.trim()
      ? (parseJiraIssueKeyInput(input.parentKey) ?? input.parentKey.trim().toUpperCase())
      : null;

    const { account, auth } = yield* resolveAccountAuth(input.accountId);
    const mergedLabels = [
      ...new Set([...(input.labels ?? []), ...(input.taskCategory ? [input.taskCategory] : [])]),
    ];
    const fields: Record<string, unknown> = {
      project: { key: projectKey },
      issuetype: { name: issueType },
      summary,
      ...input.customFields,
    };
    if (parsedParentKey) {
      fields["parent"] = { key: parsedParentKey };
    }
    if (input.description !== undefined && input.description.trim().length > 0) {
      fields["description"] = markdownToJiraWiki(input.description.trim());
    }
    if (input.priority?.trim()) {
      fields["priority"] = { name: input.priority.trim() };
    }
    if (input.assigneeUsername !== undefined) {
      fields["assignee"] =
        input.assigneeUsername && input.assigneeUsername.trim().length > 0
          ? { name: input.assigneeUsername.trim() }
          : null;
    }
    if (mergedLabels.length > 0) {
      fields["labels"] = mergedLabels;
    }

    const createdResult = yield* client.createIssue({ auth, fields }).pipe(Effect.result);
    if (createdResult._tag === "Failure") {
      if (createdResult.failure.reason === "auth_expired") {
        yield* updateAccountStatus(account.id, {
          status: "auth_expired",
          lastError: createdResult.failure.detail,
        }).pipe(Effect.ignore);
      }
      return yield* toOperationError("createIssue", createdResult.failure);
    }

    const created = createdResult.success;
    const ts = yield* nowIso;
    const workflowKind =
      input.workflowKind ?? inferWorkflowKind({ accountId: account.id, baseBranch: "feature" });
    const assigneeUsername =
      input.assigneeUsername === undefined
        ? (account.viewerUsername ?? (account.username || null))
        : input.assigneeUsername?.trim() || null;

    if (input.projectId) {
      const cKey = issueCompositeKey(account.id, created.key);
      const storedItem: StoredCreatedIssue = {
        key: created.key,
        summary,
        status: "Open",
        statusCategory: "todo",
        priority: input.priority?.trim() || null,
        issueType,
        assignee: assigneeUsername,
        assigneeUsername,
        reporter: account.viewerDisplayName ?? account.viewerUsername ?? null,
        updated: ts,
        created: ts,
        url: created.url,
        labels: mergedLabels,
        commentCount: 0,
        pluginId: null,
        accountId: account.id,
        projectId: input.projectId,
        workflowKind,
        docDir: input.docDir?.trim() || "docs/features",
      };
      const cleanTopic = input.topic?.trim();
      yield* lock.withPermits(1)(
        Effect.gen(function* () {
          const state = yield* readState();
          yield* writeState({
            ...state,
            createdIssuesByKey: {
              ...state.createdIssuesByKey,
              [cKey]: storedItem,
            },
          });
          if (cleanTopic) {
            const cfg = yield* readConfig();
            const profiles = cfg.featureProfiles ?? [];
            const idx = profiles.findIndex((p) => p.projectId === input.projectId);
            if (idx >= 0) {
              const prev = profiles[idx]!;
              const nextTopics = [
                cleanTopic,
                ...prev.recentTopics.filter((t) => t !== cleanTopic),
              ].slice(0, 12);
              const nextProfiles = profiles.map((p, i) =>
                i === idx ? { ...p, recentTopics: nextTopics } : p,
              );
              yield* writeConfig({ ...cfg, featureProfiles: nextProfiles });
            }
          }
        }),
      );
    }

    // Some Jira automation bots overwrite the assignee
    // ~4-6s after issue creation; re-check in background and restore the requested developer.
    if (assigneeUsername && postCreateReassignDelays.length > 0) {
      const targetAssignee = assigneeUsername.trim();
      const targetAccountId = account.id;
      const targetIssueKey = created.key;
      const targetProjectId = input.projectId;
      yield* Effect.forkDetach(
        Effect.gen(function* () {
          for (const delay of postCreateReassignDelays) {
            yield* Effect.sleep(delay);
            const currentAuth = yield* resolveAccountAuth(targetAccountId).pipe(Effect.result);
            if (currentAuth._tag !== "Success") return;
            const latest = yield* client
              .getIssue({ auth: currentAuth.success.auth, issueKey: targetIssueKey })
              .pipe(Effect.result);
            if (latest._tag !== "Success") continue;
            const actualAssignee = latest.success.summary.assigneeUsername?.trim() ?? "";
            if (actualAssignee.toLowerCase() !== targetAssignee.toLowerCase()) {
              yield* client
                .assignIssue({
                  auth: currentAuth.success.auth,
                  issueKey: targetIssueKey,
                  username: targetAssignee,
                })
                .pipe(Effect.ignore);
              if (targetProjectId) {
                const cfg = yield* readConfig().pipe(Effect.orElseSucceed(() => null));
                const matchingRules = (cfg?.rules ?? []).filter(
                  (r) =>
                    r.enabled && r.projectId === targetProjectId && r.accountId === targetAccountId,
                );
                for (const rule of matchingRules) {
                  yield* pollSingleRule(rule).pipe(Effect.ignore);
                }
              }
              return;
            }
          }
        }).pipe(Effect.ignoreCause),
      );
    }

    return {
      key: created.key,
      id: created.id,
      url: created.url,
      summary,
      accountId: account.id,
      assigneeUsername,
      parentKey: parsedParentKey,
      status: "Open",
    };
  });

  const featureParentRuleId = (projectId: ProjectId) => `feature-parent-${projectId}`;

  const resolveParentSubtaskType: FineJiraService["Service"]["resolveParentSubtaskType"] =
    Effect.fn("FineJiraService.resolveParentSubtaskType")(function* (input) {
      const parsedParent = parseJiraIssueKeyInput(input.parentIssueKey);
      if (!parsedParent) return null;
      const authRes = yield* resolveAccountAuth(input.accountId).pipe(Effect.result);
      if (authRes._tag !== "Success") return null;

      let existingSubtaskTypes: ReadonlyArray<string> | undefined;
      const detailRes = yield* client
        .getIssue({ auth: authRes.success.auth, issueKey: parsedParent })
        .pipe(Effect.result);
      if (detailRes._tag === "Success") {
        existingSubtaskTypes = detailRes.success.subtaskIssueTypes;
      }
      const fromExisting = pickPreferredSubtaskType({ existingSubtaskTypes });
      if (fromExisting) return fromExisting;

      const derivedProjectKey = parsedParent.split("-")[0];
      if (!derivedProjectKey) return null;
      const metaRes = yield* client
        .getCreateMeta({ auth: authRes.success.auth, projectKey: derivedProjectKey })
        .pipe(Effect.result);
      if (metaRes._tag !== "Success") return null;
      const proj =
        metaRes.success.projects.find((p) => p.key === derivedProjectKey) ??
        metaRes.success.projects[0];
      const availableSubtaskTypes = (proj?.issueTypes ?? [])
        .filter((t) => t.subtask === true)
        .map((t) => t.name);
      return pickPreferredSubtaskType({ availableSubtaskTypes });
    });

  const upsertFeatureProfile: FineJiraService["Service"]["upsertFeatureProfile"] = Effect.fn(
    "FineJiraService.upsertFeatureProfile",
  )(function* (input) {
    const parsedParent = input.parentIssueKey ? parseJiraIssueKeyInput(input.parentIssueKey) : null;
    if (input.parentIssueKey && input.parentIssueKey.trim().length > 0 && !parsedParent) {
      return yield* new FineJiraValidationError({
        field: "parentIssueKey",
        detail: "Parent issue must be a valid Jira key or browse URL (for example PROJ-100).",
      });
    }
    const hasFallbackInput = input.fallbackWorklogIssueKey !== undefined;
    const parsedFallback = input.fallbackWorklogIssueKey
      ? parseJiraIssueKeyInput(input.fallbackWorklogIssueKey)
      : null;
    if (
      input.fallbackWorklogIssueKey &&
      input.fallbackWorklogIssueKey.trim().length > 0 &&
      !parsedFallback
    ) {
      return yield* new FineJiraValidationError({
        field: "fallbackWorklogIssueKey",
        detail:
          "Fallback worklog issue must be a valid Jira key or browse URL (for example PROJ-200).",
      });
    }

    const derivedProjectKey =
      input.projectKey?.trim().toUpperCase() ||
      (parsedParent ? (parsedParent.split("-")[0] ?? null) : null);

    let resolvedSummary = input.parentIssueSummary?.trim() || null;
    let detectedSubtaskType = input.subtaskIssueType?.trim() || null;

    if (parsedParent && (!resolvedSummary || !detectedSubtaskType)) {
      const authRes = yield* resolveAccountAuth(input.accountId).pipe(Effect.result);
      if (authRes._tag === "Success") {
        let existingSubtaskTypes: ReadonlyArray<string> | undefined;
        const detailRes = yield* client
          .getIssue({ auth: authRes.success.auth, issueKey: parsedParent })
          .pipe(Effect.result);
        if (detailRes._tag === "Success") {
          if (!resolvedSummary) {
            resolvedSummary = detailRes.success.summary.summary;
          }
          existingSubtaskTypes = detailRes.success.subtaskIssueTypes;
        }
        if (!detectedSubtaskType) {
          detectedSubtaskType = pickPreferredSubtaskType({ existingSubtaskTypes });
        }
        if (!detectedSubtaskType && derivedProjectKey) {
          const metaRes = yield* client
            .getCreateMeta({ auth: authRes.success.auth, projectKey: derivedProjectKey })
            .pipe(Effect.result);
          if (metaRes._tag === "Success") {
            const proj =
              metaRes.success.projects.find((p) => p.key === derivedProjectKey) ??
              metaRes.success.projects[0];
            const availableSubtaskTypes = (proj?.issueTypes ?? [])
              .filter((t) => t.subtask === true)
              .map((t) => t.name);
            detectedSubtaskType = pickPreferredSubtaskType({ availableSubtaskTypes });
          }
        }
      }
    }

    const { nextProfile, syncedRule } = yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const cfg = yield* readConfig();
        if (!cfg.accounts.some((a) => a.id === input.accountId)) {
          return yield* new FineJiraValidationError({
            field: "accountId",
            detail: `Jira account '${input.accountId}' does not exist.`,
          });
        }
        const existing = (cfg.featureProfiles ?? []).find((p) => p.projectId === input.projectId);
        const finalSummary =
          resolvedSummary ??
          (parsedParent === existing?.parentIssueKey
            ? (existing?.parentIssueSummary ?? null)
            : null);
        const keepExistingSubtaskType =
          existing?.subtaskIssueType && !TEST_SUBTASK_RE.test(existing.subtaskIssueType)
            ? existing.subtaskIssueType
            : null;
        const nextProfile: FineJiraProjectFeatureProfile = {
          projectId: input.projectId,
          accountId: input.accountId,
          parentIssueKey: parsedParent,
          parentIssueSummary: finalSummary,
          projectKey: derivedProjectKey,
          subtaskIssueType: detectedSubtaskType || keepExistingSubtaskType,
          baseBranch: input.baseBranch?.trim() || existing?.baseBranch || "feature",
          docDir: input.docDir?.trim() || existing?.docDir || "docs/features",
          recentTopics: existing?.recentTopics ?? [],
          fallbackWorklogIssueKey: hasFallbackInput
            ? parsedFallback
            : (existing?.fallbackWorklogIssueKey ?? null),
        };
        const nextProfiles = existing
          ? (cfg.featureProfiles ?? []).map((p) =>
              p.projectId === input.projectId ? nextProfile : p,
            )
          : [...(cfg.featureProfiles ?? []), nextProfile];

        // Keep a single auto-managed feature listener rule synced with the project's parent task binding.
        const managedId = featureParentRuleId(input.projectId);
        const existingFeatureRules = cfg.rules.filter(
          (r) =>
            r.projectId === input.projectId &&
            (r.id === managedId ||
              r.workflowKind === "feature" ||
              isWorkJiraAccountId(r.accountId)),
        );
        const primaryExisting =
          existingFeatureRules.find((r) => r.id === managedId) ?? existingFeatureRules[0];
        const removedRuleIds = new Set<string>();
        let nextRules = cfg.rules;
        let syncedRule: StoredRule | null = null;

        if (parsedParent) {
          const autoJql = `parent = ${parsedParent} AND assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC`;
          const autoName = finalSummary ? `${parsedParent} · ${finalSummary}` : parsedParent;
          syncedRule = {
            id: managedId,
            projectId: input.projectId,
            accountId: input.accountId,
            name: autoName,
            jql: autoJql,
            enabled: primaryExisting?.enabled ?? true,
            pollIntervalSeconds: primaryExisting?.pollIntervalSeconds ?? 120,
            notifyOnNew: primaryExisting?.notifyOnNew ?? true,
            autoTransitionName: primaryExisting?.autoTransitionName ?? null,
            workflowKind: "feature",
            docDir: nextProfile.docDir,
          };
          for (const legacy of existingFeatureRules) {
            if (legacy.id !== managedId) {
              removedRuleIds.add(legacy.id);
            }
          }
          const withoutFeatureRules = cfg.rules.filter(
            (r) => !existingFeatureRules.some((ef) => ef.id === r.id),
          );
          nextRules = [...withoutFeatureRules, syncedRule];

          if (
            primaryExisting &&
            (primaryExisting.id !== managedId ||
              primaryExisting.jql !== syncedRule.jql ||
              primaryExisting.accountId !== syncedRule.accountId)
          ) {
            removedRuleIds.add(managedId);
          }
        } else {
          for (const legacy of existingFeatureRules) {
            removedRuleIds.add(legacy.id);
          }
          nextRules = cfg.rules.filter((r) => !removedRuleIds.has(r.id));
        }

        yield* writeConfig({ ...cfg, featureProfiles: nextProfiles, rules: nextRules });

        if (removedRuleIds.size > 0) {
          const state = yield* readState();
          let changed = false;
          const nextSnapshots = { ...state.ruleSnapshots };
          for (const rid of removedRuleIds) {
            if (rid in nextSnapshots) {
              delete nextSnapshots[rid];
              changed = true;
            }
          }
          if (changed) {
            yield* writeState({ ...state, ruleSnapshots: nextSnapshots });
          }
        }

        return { nextProfile, syncedRule };
      }),
    );

    if (syncedRule && syncedRule.enabled) {
      yield* pollSingleRule(syncedRule).pipe(Effect.ignore);
    }

    return nextProfile;
  });

  const deleteFeatureProfile: FineJiraService["Service"]["deleteFeatureProfile"] = Effect.fn(
    "FineJiraService.deleteFeatureProfile",
  )(function* (input) {
    yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const cfg = yield* readConfig();
        const managedId = featureParentRuleId(input.projectId);
        const removedRuleIds = new Set(
          cfg.rules
            .filter(
              (r) =>
                r.projectId === input.projectId &&
                (r.id === managedId ||
                  r.workflowKind === "feature" ||
                  isWorkJiraAccountId(r.accountId)),
            )
            .map((r) => r.id),
        );
        yield* writeConfig({
          ...cfg,
          featureProfiles: (cfg.featureProfiles ?? []).filter(
            (p) => p.projectId !== input.projectId,
          ),
          rules: cfg.rules.filter((r) => !removedRuleIds.has(r.id)),
        });
        if (removedRuleIds.size > 0) {
          const state = yield* readState();
          let changed = false;
          const nextSnapshots = { ...state.ruleSnapshots };
          for (const rid of removedRuleIds) {
            if (rid in nextSnapshots) {
              delete nextSnapshots[rid];
              changed = true;
            }
          }
          if (changed) {
            yield* writeState({ ...state, ruleSnapshots: nextSnapshots });
          }
        }
      }),
    );
    return { ok: true };
  });

  const isViewerAuthor = (
    account: StoredAccount,
    username: string | null,
    displayName: string | null,
  ) => {
    const candidates = [account.viewerUsername, account.username, account.viewerDisplayName]
      .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      .map((v) => v.trim().toLowerCase());
    if (candidates.length === 0) return true;
    const u = username?.trim().toLowerCase();
    const d = displayName?.trim().toLowerCase();
    return Boolean((u && candidates.includes(u)) || (d && candidates.includes(d)));
  };

  const listWorklogs: FineJiraService["Service"]["listWorklogs"] = Effect.fn(
    "FineJiraService.listWorklogs",
  )(function* (input) {
    const issueKey = input.issueKey.trim();
    if (!issueKey) {
      return yield* new FineJiraValidationError({
        field: "issueKey",
        detail: "Jira issue key cannot be empty.",
      });
    }
    const { account, auth } = yield* resolveAccountAuth(input.accountId);
    const result = yield* client.listWorklogs({ auth, issueKey }).pipe(Effect.result);
    if (result._tag === "Failure") {
      if (result.failure.reason === "auth_expired") {
        yield* updateAccountStatus(account.id, {
          status: "auth_expired",
          lastError: result.failure.detail,
        }).pipe(Effect.ignore);
      }
      return yield* toOperationError("listWorklogs", result.failure);
    }
    const todayKey = formatLocalDateKeyFromMillis(yield* Clock.currentTimeMillis);
    const totalSecondsToday = result.success
      .filter(
        (entry) =>
          isSameLocalDate(entry.started, todayKey) &&
          isViewerAuthor(account, entry.authorUsername, entry.authorDisplayName),
      )
      .reduce((sum, entry) => sum + entry.timeSpentSeconds, 0);
    return {
      issueKey,
      entries: [...result.success],
      totalSecondsToday,
    };
  });

  const addWorklog: FineJiraService["Service"]["addWorklog"] = Effect.fn(
    "FineJiraService.addWorklog",
  )(function* (input) {
    const issueKey = input.issueKey.trim();
    const comment = input.comment.trim();
    if (
      !issueKey ||
      !comment ||
      !Number.isFinite(input.timeSpentSeconds) ||
      input.timeSpentSeconds < 60
    ) {
      return yield* new FineJiraValidationError({
        field: !issueKey ? "issueKey" : !comment ? "comment" : "timeSpentSeconds",
        detail: "Issue key, worklog comment, and timeSpentSeconds (>= 60) are required.",
      });
    }
    const { account, auth } = yield* resolveAccountAuth(input.accountId);
    const todayKey = formatLocalDateKeyFromMillis(yield* Clock.currentTimeMillis);

    if (input.skipIfLoggedToday) {
      const existingResult = yield* client.listWorklogs({ auth, issueKey }).pipe(Effect.result);
      if (existingResult._tag === "Success") {
        const existingToday = existingResult.success.find(
          (entry) =>
            isSameLocalDate(entry.started, todayKey) &&
            isViewerAuthor(account, entry.authorUsername, entry.authorDisplayName),
        );
        if (existingToday) {
          return {
            ok: true,
            entry: existingToday,
            skippedDuplicate: true,
          };
        }
      }
    }

    const posted = yield* client
      .addWorklog({
        auth,
        issueKey,
        timeSpentSeconds: input.timeSpentSeconds,
        comment,
        ...(input.started ? { started: input.started } : {}),
      })
      .pipe(Effect.result);
    if (posted._tag === "Failure") {
      if (posted.failure.reason === "auth_expired") {
        yield* updateAccountStatus(account.id, {
          status: "auth_expired",
          lastError: posted.failure.detail,
        }).pipe(Effect.ignore);
      }
      return yield* toOperationError("addWorklog", posted.failure);
    }

    yield* lock
      .withPermits(1)(
        Effect.gen(function* () {
          const state = yield* readState();
          const prev = state.worklogState ?? EMPTY_WORKLOG_STATE;
          const prevToday = prev.loggedTodayDate === todayKey ? prev.loggedTodaySeconds : 0;
          yield* writeState({
            ...state,
            worklogState: {
              ...prev,
              loggedTodayDate: todayKey,
              loggedTodaySeconds: prevToday + posted.success.timeSpentSeconds,
            },
          });
        }),
      )
      .pipe(Effect.ignore);

    return {
      ok: true,
      entry: posted.success,
      skippedDuplicate: false,
    };
  });

  const updateWorklogConfig: FineJiraService["Service"]["updateWorklogConfig"] = Effect.fn(
    "FineJiraService.updateWorklogConfig",
  )(function* (input) {
    const hour = Math.max(0, Math.min(23, Math.floor(input.hour)));
    const minute = Math.max(0, Math.min(59, Math.floor(input.minute)));
    const targetDailyHours = Math.max(1, Math.min(24, Number(input.targetDailyHours) || 8));
    const granularityMinutes = Math.max(
      15,
      Math.min(120, Math.floor(input.granularityMinutes ?? 30)),
    );

    const hasFallbackInput = input.fallbackIssueKey !== undefined;
    const parsedFallback = input.fallbackIssueKey
      ? parseJiraIssueKeyInput(input.fallbackIssueKey)
      : null;
    if (input.fallbackIssueKey && input.fallbackIssueKey.trim().length > 0 && !parsedFallback) {
      return yield* new FineJiraValidationError({
        field: "fallbackIssueKey",
        detail: "Fallback issue must be a valid Jira key or browse URL (for example PROJ-200).",
      });
    }

    const nextConfig: FineJiraWorklogConfig = {
      enabled: input.enabled,
      accountId: input.accountId.trim(),
      hour,
      minute,
      workdaysOnly: input.workdaysOnly,
      targetDailyHours,
      granularityMinutes,
      ...(hasFallbackInput ? { fallbackIssueKey: parsedFallback } : {}),
    };

    const state = yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const cfg = yield* readConfig();
        if (!cfg.accounts.some((a) => a.id === nextConfig.accountId)) {
          return yield* new FineJiraValidationError({
            field: "accountId",
            detail: `Jira account '${nextConfig.accountId}' does not exist.`,
          });
        }
        const mergedWorklog: FineJiraWorklogConfig = {
          ...nextConfig,
          fallbackIssueKey: hasFallbackInput
            ? parsedFallback
            : (cfg.worklog?.fallbackIssueKey ?? null),
        };
        yield* writeConfig({ ...cfg, worklog: mergedWorklog });
        return yield* readState();
      }),
    );

    const savedCfg = yield* readConfig();
    const wlState = state.worklogState ?? EMPTY_WORKLOG_STATE;
    const todayKey = formatLocalDateKeyFromMillis(yield* Clock.currentTimeMillis);
    return {
      config: savedCfg.worklog ?? nextConfig,
      lastRunDate: wlState.lastRunDate,
      lastRunAt: wlState.lastRunAt,
      lastRunStatus: wlState.lastRunStatus,
      lastRunSummary: wlState.lastRunSummary,
      loggedTodaySeconds: wlState.loggedTodayDate === todayKey ? wlState.loggedTodaySeconds : 0,
      pendingDraft: wlState.pendingDraft,
    };
  });

  const readTodayGitCommits = Effect.fn("FineJiraService.readTodayGitCommits")(function* (
    worktreePath: string | null,
    dateKey: string,
  ): Effect.fn.Return<ReadonlyArray<string>, never> {
    if (!worktreePath) return [];
    const runnerOpt = yield* Effect.serviceOption(ProcessRunner.ProcessRunner);
    if (Option.isNone(runnerOpt)) return [];
    const exists = yield* fs.exists(worktreePath).pipe(Effect.orElseSucceed(() => false));
    if (!exists) return [];
    const res = yield* runnerOpt.value
      .run({
        command: "git",
        args: [
          "log",
          `--since=${dateKey} 00:00:00`,
          "--no-merges",
          "--pretty=format:%s",
          "-n",
          "10",
        ],
        cwd: worktreePath,
        timeout: Duration.seconds(8),
      })
      .pipe(Effect.orElseSucceed(() => null));
    if (!res || res.code !== 0) return [];
    return res.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  });

  const readTodayActiveThreads = Effect.fn("FineJiraService.readTodayActiveThreads")(function* (
    dateKey: string,
  ): Effect.fn.Return<ReadonlyArray<TodayActiveThreadActivity>, never> {
    if (options?.readTodayThreads) {
      return yield* options.readTodayThreads(dateKey);
    }
    if (Option.isNone(projectionStoreOpt)) return [];
    const store = projectionStoreOpt.value;
    const shellSnapshot = yield* store.getShellSnapshot().pipe(Effect.orElseSucceed(() => null));
    if (!shellSnapshot) return [];

    const todayShells = shellSnapshot.threads
      .filter((t) => {
        if (t.deletedAt !== null || t.archivedAt !== null) return false;
        if (t.delegatedFrom !== undefined) return false;
        const trimmedTitle = t.title.trim();
        if (
          t.latestRunId === null &&
          (trimmedTitle === "New thread" || trimmedTitle === "新会话")
        ) {
          return false;
        }
        const timestamps = [t.updatedAt, t.latestRunCompletedAt, t.latestRunRequestedAt].filter(
          (v): v is DateTime.Utc => v !== null && v !== undefined,
        );
        return timestamps.some((v) => isSameLocalDate(DateTime.formatIso(v), dateKey));
      })
      .toSorted((a, b) => DateTime.toEpochMillis(b.updatedAt) - DateTime.toEpochMillis(a.updatedAt))
      .slice(0, 24);

    const results: TodayActiveThreadActivity[] = [];
    for (const thread of todayShells) {
      const windowSnap = yield* store
        .getThreadSnapshotWindow(thread.id, { rowLimit: 18, userTurnLimit: 4 })
        .pipe(Effect.orElseSucceed(() => null));
      const todayMessages = (windowSnap?.projection.messages ?? [])
        .filter((m) => isSameLocalDate(DateTime.formatIso(m.createdAt), dateKey))
        .map((m) => ({ role: m.role, text: m.text }));
      results.push({
        threadId: thread.id,
        projectId: thread.projectId,
        title: thread.title,
        worktreePath: thread.worktreePath ?? null,
        highlights: extractHighlightsFromThreadMessages(todayMessages, 3),
      });
    }
    return results;
  });

  const runDailyWorklog: FineJiraService["Service"]["runDailyWorklog"] = Effect.fn(
    "FineJiraService.runDailyWorklog",
  )(function* (input) {
    const cfg = yield* readConfig();
    const state = yield* readState();
    const wlConfig = resolveEffectiveWorklogConfig(cfg);
    const accountId = input.accountId?.trim() || wlConfig.accountId;
    const nowMs = yield* Clock.currentTimeMillis;
    const todayKey = formatLocalDateKeyFromMillis(nowMs);
    const ts = yield* nowIso;
    const dryRun = input.dryRun === true;

    const persistWorklogState = (patch: Partial<StoredWorklogState>) =>
      lock
        .withPermits(1)(
          Effect.gen(function* () {
            const latest = yield* readState();
            const prev = latest.worklogState ?? EMPTY_WORKLOG_STATE;
            yield* writeState({
              ...latest,
              worklogState: {
                ...prev,
                ...patch,
              },
            });
          }),
        )
        .pipe(Effect.ignore);

    // Retry pending draft path (for recovery after Cookie refresh).
    if (input.retryPendingDraft && state.worklogState?.pendingDraft) {
      const draft = state.worklogState.pendingDraft;
      const authRes = yield* resolveAccountAuth(draft.accountId).pipe(Effect.result);
      if (authRes._tag === "Failure") {
        return {
          ok: false,
          dateKey: draft.dateKey,
          dryRun: false,
          loggedBeforeSeconds: 0,
          allocatedSeconds: 0,
          entries: draft.items.map((item) => ({
            issueKey: item.issueKey,
            summary: item.summary,
            timeSpentSeconds: item.timeSpentSeconds,
            comment: item.comment,
            status: item.status === "posted" ? ("posted" as const) : ("failed" as const),
            error: authRes.failure.message,
          })),
          error: authRes.failure.message,
        };
      }
      const { account, auth } = authRes.success;
      const results: FineJiraRunWorklogItemResult[] = [];
      const remainingDraftItems: Array<{
        readonly issueKey: string;
        readonly summary: string;
        readonly timeSpentSeconds: number;
        readonly comment: string;
        readonly status: "pending" | "posted" | "failed";
        readonly error: string | null;
      }> = [];
      let postedSeconds = 0;
      let firstError: string | null = null;

      for (const item of draft.items) {
        if (item.status === "posted") {
          results.push({
            issueKey: item.issueKey,
            summary: item.summary,
            timeSpentSeconds: item.timeSpentSeconds,
            comment: item.comment,
            status: "posted",
            error: null,
          });
          continue;
        }
        const existingCheck = yield* client
          .listWorklogs({ auth, issueKey: item.issueKey })
          .pipe(Effect.result);
        if (
          existingCheck._tag === "Success" &&
          existingCheck.success.some(
            (w) =>
              isSameLocalDate(w.started, draft.dateKey) &&
              isViewerAuthor(account, w.authorUsername, w.authorDisplayName),
          )
        ) {
          results.push({
            issueKey: item.issueKey,
            summary: item.summary,
            timeSpentSeconds: item.timeSpentSeconds,
            comment: item.comment,
            status: "skipped_duplicate",
            error: null,
          });
          continue;
        }
        const postRes = yield* client
          .addWorklog({
            auth,
            issueKey: item.issueKey,
            timeSpentSeconds: item.timeSpentSeconds,
            comment: item.comment,
            started: formatWorklogDateStartedBjt(draft.dateKey),
          })
          .pipe(Effect.result);
        if (postRes._tag === "Failure") {
          if (postRes.failure.reason === "auth_expired") {
            yield* updateAccountStatus(account.id, {
              status: "auth_expired",
              lastError: postRes.failure.detail,
            }).pipe(Effect.ignore);
          }
          firstError ??= postRes.failure.detail;
          results.push({
            issueKey: item.issueKey,
            summary: item.summary,
            timeSpentSeconds: item.timeSpentSeconds,
            comment: item.comment,
            status: "failed",
            error: postRes.failure.detail,
          });
          remainingDraftItems.push({ ...item, status: "failed", error: postRes.failure.detail });
        } else {
          postedSeconds += postRes.success.timeSpentSeconds;
          results.push({
            issueKey: item.issueKey,
            summary: item.summary,
            timeSpentSeconds: postRes.success.timeSpentSeconds,
            comment: item.comment,
            status: "posted",
            error: null,
          });
        }
      }

      const prevToday =
        state.worklogState.loggedTodayDate === todayKey ? state.worklogState.loggedTodaySeconds : 0;
      const allDone = remainingDraftItems.length === 0;
      yield* persistWorklogState({
        lastRunDate: todayKey,
        lastRunAt: ts,
        lastRunStatus: allDone ? "ok" : "failed",
        lastRunSummary: allDone
          ? `补录完成，共登记 ${formatWorklogHours(postedSeconds)}`
          : (firstError ?? "部分工时补录失败"),
        loggedTodayDate: todayKey,
        loggedTodaySeconds: prevToday + postedSeconds,
        pendingDraft: allDone
          ? null
          : {
              ...draft,
              error: firstError,
              items: remainingDraftItems,
            },
      });
      return {
        ok: allDone,
        dateKey: draft.dateKey,
        dryRun: false,
        loggedBeforeSeconds: prevToday,
        allocatedSeconds: postedSeconds,
        entries: results,
        error: firstError,
      };
    }

    const account = cfg.accounts.find((a) => a.id === accountId);
    if (!account) {
      return yield* new FineJiraValidationError({
        field: "accountId",
        detail: `Jira account '${accountId}' does not exist.`,
      });
    }

    // Custom edited-preview submission path (never deletes; skips issues already logged today).
    if (input.overrideItems && input.overrideItems.length > 0 && !dryRun) {
      const normalizedItems: Array<{
        readonly issueKey: string;
        readonly summary: string;
        readonly timeSpentSeconds: number;
        readonly comment: string;
      }> = [];
      for (const rawItem of input.overrideItems) {
        const parsedKey = parseJiraIssueKeyInput(rawItem.issueKey);
        if (!parsedKey) {
          return yield* new FineJiraValidationError({
            field: "overrideItems",
            detail: `Invalid Jira issue key: ${rawItem.issueKey}`,
          });
        }
        const seconds = Math.max(60, Math.round(rawItem.timeSpentSeconds));
        const comment = rawItem.comment.trim();
        if (!comment) {
          return yield* new FineJiraValidationError({
            field: "overrideItems",
            detail: `Worklog comment for ${parsedKey} cannot be empty.`,
          });
        }
        normalizedItems.push({
          issueKey: parsedKey,
          summary: rawItem.summary?.trim() || parsedKey,
          timeSpentSeconds: seconds,
          comment,
        });
      }

      const authRes = yield* resolveAccountAuth(accountId).pipe(Effect.result);
      const prevToday =
        state.worklogState?.loggedTodayDate === todayKey
          ? state.worklogState.loggedTodaySeconds
          : 0;
      if (authRes._tag === "Failure") {
        const errMsg = authRes.failure.message;
        return {
          ok: false,
          dateKey: todayKey,
          dryRun: false,
          loggedBeforeSeconds: prevToday,
          allocatedSeconds: 0,
          entries: normalizedItems.map((item) => ({
            ...item,
            status: "failed" as const,
            error: errMsg,
          })),
          error: errMsg,
        };
      }

      const { auth } = authRes.success;
      const results: FineJiraRunWorklogItemResult[] = [];
      const failedDraftItems: Array<{
        readonly issueKey: string;
        readonly summary: string;
        readonly timeSpentSeconds: number;
        readonly comment: string;
        readonly status: "pending" | "posted" | "failed";
        readonly error: string | null;
      }> = [];
      let newlyPostedSeconds = 0;
      let loggedBeforeSeconds = 0;
      let firstError: string | null = null;
      const startedBjt = formatWorklogDateStartedBjt(todayKey);

      for (const item of normalizedItems) {
        const existingCheck = yield* client
          .listWorklogs({ auth, issueKey: item.issueKey })
          .pipe(Effect.result);
        if (existingCheck._tag === "Success") {
          const todayForIssue = existingCheck.success
            .filter(
              (w) =>
                isSameLocalDate(w.started, todayKey) &&
                isViewerAuthor(account, w.authorUsername, w.authorDisplayName),
            )
            .reduce((sum, w) => sum + w.timeSpentSeconds, 0);
          if (todayForIssue > 0) {
            loggedBeforeSeconds += todayForIssue;
            results.push({
              ...item,
              status: "skipped_duplicate",
              error: null,
            });
            continue;
          }
        }
        const postRes = yield* client
          .addWorklog({
            auth,
            issueKey: item.issueKey,
            timeSpentSeconds: item.timeSpentSeconds,
            comment: item.comment,
            started: startedBjt,
          })
          .pipe(Effect.result);
        if (postRes._tag === "Failure") {
          if (postRes.failure.reason === "auth_expired") {
            yield* updateAccountStatus(account.id, {
              status: "auth_expired",
              lastError: postRes.failure.detail,
            }).pipe(Effect.ignore);
          }
          firstError ??= postRes.failure.detail;
          results.push({
            ...item,
            status: "failed",
            error: postRes.failure.detail,
          });
          failedDraftItems.push({ ...item, status: "failed", error: postRes.failure.detail });
        } else {
          newlyPostedSeconds += postRes.success.timeSpentSeconds;
          results.push({
            ...item,
            timeSpentSeconds: postRes.success.timeSpentSeconds,
            status: "posted",
            error: null,
          });
        }
      }

      const effectiveBefore = Math.max(prevToday, loggedBeforeSeconds);
      const totalToday = effectiveBefore + newlyPostedSeconds;
      const allOk = failedDraftItems.length === 0;
      yield* persistWorklogState({
        lastRunDate: todayKey,
        lastRunAt: ts,
        lastRunStatus: allOk ? "ok" : "failed",
        lastRunSummary: allOk
          ? `手动确认记入 ${results.filter((r) => r.status === "posted").length} 项（本次 ${formatWorklogHours(newlyPostedSeconds)}，当日合计 ${formatWorklogHours(totalToday)}）`
          : `部分失败（已记 ${formatWorklogHours(newlyPostedSeconds)}，${failedDraftItems.length} 项待补录）`,
        loggedTodayDate: todayKey,
        loggedTodaySeconds: totalToday,
        pendingDraft: allOk
          ? null
          : {
              dateKey: todayKey,
              accountId,
              createdAt: ts,
              error: firstError,
              items: failedDraftItems,
            },
      });
      return {
        ok: allOk,
        dateKey: todayKey,
        dryRun: false,
        loggedBeforeSeconds: effectiveBefore,
        allocatedSeconds: newlyPostedSeconds,
        entries: results,
        error: firstError,
      };
    }

    // Gather eligible active tasks on this account.
    const issueMetaByKey = new Map<
      string,
      {
        readonly key: string;
        readonly summary: string;
        readonly statusCategory: "todo" | "in_progress" | "done";
        readonly assigneeUsername: string | null;
        readonly updated: string;
        readonly workflowKind: FineJiraWorkflowKind;
      }
    >();
    for (const rule of cfg.rules) {
      if (rule.accountId !== accountId) continue;
      const snap = state.ruleSnapshots[rule.id];
      if (!snap) continue;
      const ruleKind = rule.workflowKind ?? inferWorkflowKind({ accountId: rule.accountId });
      for (const item of snap.items) {
        issueMetaByKey.set(item.key.toUpperCase(), {
          key: item.key,
          summary: item.summary,
          statusCategory: item.statusCategory,
          assigneeUsername: item.assigneeUsername,
          updated: item.updated,
          workflowKind: ruleKind,
        });
      }
    }
    for (const created of Object.values(state.createdIssuesByKey ?? {})) {
      if (created.accountId !== accountId) continue;
      const upper = created.key.toUpperCase();
      if (!issueMetaByKey.has(upper)) {
        issueMetaByKey.set(upper, {
          key: created.key,
          summary: created.summary,
          statusCategory: created.statusCategory,
          assigneeUsername: created.assigneeUsername,
          updated: created.updated,
          workflowKind: created.workflowKind,
        });
      }
    }

    const todayThreads = yield* readTodayActiveThreads(todayKey);
    const allBindings = collectThreadBindings(cfg, state);
    const bindingByThreadId = new Map(allBindings.map((b) => [b.threadId, b]));
    const todayThreadsByCKey = new Map<string, TodayActiveThreadActivity[]>();
    const unboundTodayThreads: TodayActiveThreadActivity[] = [];
    for (const thread of todayThreads) {
      const binding = bindingByThreadId.get(thread.threadId);
      if (binding) {
        const cKey = issueCompositeKey(binding.accountId, binding.issueKey);
        const list = todayThreadsByCKey.get(cKey) ?? [];
        list.push(thread);
        todayThreadsByCKey.set(cKey, list);
      } else {
        unboundTodayThreads.push(thread);
      }
    }

    const commitCache = new Map<string, ReadonlyArray<string>>();
    const readCommitsCached = Effect.fn("FineJiraService.readCommitsCached")(function* (
      worktreePath: string | null,
    ) {
      if (!worktreePath) return [] as ReadonlyArray<string>;
      const cached = commitCache.get(worktreePath);
      if (cached) return cached;
      const fetched = yield* readTodayGitCommits(worktreePath, todayKey);
      commitCache.set(worktreePath, fetched);
      return fetched;
    });

    interface RawCandidate {
      readonly issueKey: string;
      readonly summary: string;
      readonly weight: number;
      readonly comment: string;
    }
    const rawCandidates = new Map<string, RawCandidate>();

    // Source 1: Active workflow rounds on this account (excluding archived/completed/handed-off/disabled).
    for (const [cKey, rounds] of Object.entries(state.roundsByKey ?? {})) {
      if (!cKey.startsWith(`${accountId}::`)) continue;
      const latest = rounds[rounds.length - 1];
      if (!latest) continue;
      if (
        latest.worklogActive === false ||
        latest.handedOffTo !== null ||
        latest.archivedAt !== null ||
        latest.status === "archived" ||
        latest.status === "completed"
      ) {
        continue;
      }
      const key = cKey.slice(`${accountId}::`.length);
      const meta = issueMetaByKey.get(key.toUpperCase());
      if (meta?.assigneeUsername && !isViewerAuthor(account, meta.assigneeUsername, null)) {
        continue;
      }
      const summary = meta?.summary ?? latest.threadTitle ?? key;
      const boundToday = todayThreadsByCKey.get(cKey) ?? [];
      const worktreePaths = [
        ...new Set(
          [latest.worktreePath, ...boundToday.map((t) => t.worktreePath)].filter((p): p is string =>
            Boolean(p),
          ),
        ),
      ];
      const commits: string[] = [];
      for (const wp of worktreePaths) {
        commits.push(...(yield* readCommitsCached(wp)));
      }
      const threadHighlights = boundToday.flatMap((t) => [...t.highlights]);
      const updatedToday = isSameLocalDate(latest.updatedAt, todayKey) || boundToday.length > 0;
      const weight =
        1 +
        commits.length * 1.5 +
        (updatedToday ? 1.2 : 0) +
        (latest.status === "running" ? 0.8 : 0) +
        boundToday.length * 0.5;
      const comment = buildStructuredWorklogComment({
        issueKey: meta?.key ?? key,
        summary,
        workflowKind: latest.workflowKind ?? meta?.workflowKind,
        currentStep: latest.currentStep,
        steps: latest.steps,
        commits,
        threadHighlights,
        docPaths: latest.docPaths,
      });
      rawCandidates.set(key.toUpperCase(), {
        issueKey: meta?.key ?? key,
        summary,
        weight,
        comment,
      });
    }

    // Source 2: Today's active threads bound directly to a Jira task on this account (even without a formal round).
    for (const [cKey, boundThreads] of todayThreadsByCKey.entries()) {
      if (!cKey.startsWith(`${accountId}::`)) continue;
      const key = cKey.slice(`${accountId}::`.length);
      const upper = key.toUpperCase();
      if (rawCandidates.has(upper)) continue;
      const meta = issueMetaByKey.get(upper);
      if (meta?.assigneeUsername && !isViewerAuthor(account, meta.assigneeUsername, null)) {
        continue;
      }
      const firstBinding = bindingByThreadId.get(boundThreads[0]!.threadId);
      const summary = meta?.summary ?? firstBinding?.summary ?? boundThreads[0]?.title ?? key;
      const worktreePaths = [
        ...new Set(boundThreads.map((t) => t.worktreePath).filter((p): p is string => Boolean(p))),
      ];
      const commits: string[] = [];
      for (const wp of worktreePaths) {
        commits.push(...(yield* readCommitsCached(wp)));
      }
      const threadHighlights = boundThreads.flatMap((t) => [...t.highlights]);
      const comment = buildStructuredWorklogComment({
        issueKey: meta?.key ?? key,
        summary,
        workflowKind: firstBinding?.workflowKind ?? meta?.workflowKind,
        commits,
        threadHighlights,
      });
      rawCandidates.set(upper, {
        issueKey: meta?.key ?? key,
        summary,
        weight: 1 + commits.length * 1.5 + boundThreads.length * 0.8,
        comment,
      });
    }

    // Source 3: Unbound today-active threads -> group into project/global fallback worklog issue (e.g. PROJ-1001).
    const profileByProjectId = new Map((cfg.featureProfiles ?? []).map((p) => [p.projectId, p]));
    const unboundByFallbackKey = new Map<string, TodayActiveThreadActivity[]>();
    for (const thread of unboundTodayThreads) {
      const profile = profileByProjectId.get(thread.projectId);
      const projectFallback =
        profile && profile.accountId === accountId ? profile.fallbackWorklogIssueKey : null;
      const fallbackKey = projectFallback || wlConfig.fallbackIssueKey || null;
      if (!fallbackKey) continue;
      const normalizedFallback = fallbackKey.trim().toUpperCase();
      const list = unboundByFallbackKey.get(normalizedFallback) ?? [];
      list.push(thread);
      unboundByFallbackKey.set(normalizedFallback, list);
    }
    for (const [fbUpper, threads] of unboundByFallbackKey.entries()) {
      if (rawCandidates.has(fbUpper)) continue;
      const meta = issueMetaByKey.get(fbUpper);
      const worktreePaths = [
        ...new Set(threads.map((t) => t.worktreePath).filter((p): p is string => Boolean(p))),
      ];
      const commits: string[] = [];
      for (const wp of worktreePaths) {
        commits.push(...(yield* readCommitsCached(wp)));
      }
      const fallbackThreadTitles = threads.map((t) => t.title);
      const threadHighlights = threads.flatMap((t) => [...t.highlights]);
      const comment = buildStructuredWorklogComment({
        issueKey: meta?.key ?? fbUpper,
        summary: meta?.summary ?? fbUpper,
        isFallback: true,
        fallbackThreadTitles,
        commits,
        threadHighlights,
      });
      rawCandidates.set(fbUpper, {
        issueKey: meta?.key ?? fbUpper,
        summary: meta?.summary ?? `零散会话兜底 (${fbUpper})`,
        weight: 1 + threads.length * 0.75 + commits.length * 1.2,
        comment,
      });
    }

    // Source 4: If Sources 1-3 found nothing, fall back to in-progress issues assigned to viewer on this account.
    if (rawCandidates.size === 0) {
      for (const meta of issueMetaByKey.values()) {
        if (meta.statusCategory === "done") continue;
        if (meta.assigneeUsername && !isViewerAuthor(account, meta.assigneeUsername, null)) {
          continue;
        }
        const cKey = issueCompositeKey(accountId, meta.key);
        const rounds = state.roundsByKey?.[cKey] ?? [];
        const latest = rounds[rounds.length - 1];
        if (latest?.handedOffTo || latest?.worklogActive === false) continue;
        rawCandidates.set(meta.key.toUpperCase(), {
          issueKey: meta.key,
          summary: meta.summary,
          weight: meta.statusCategory === "in_progress" ? 2 : 1,
          comment: buildStructuredWorklogComment({
            issueKey: meta.key,
            summary: meta.summary,
            workflowKind: meta.workflowKind,
          }),
        });
      }
    }

    if (rawCandidates.size === 0) {
      if (!dryRun) {
        yield* persistWorklogState({
          lastRunDate: todayKey,
          lastRunAt: ts,
          lastRunStatus: "skipped_no_tasks",
          lastRunSummary: "今日无待登记工时的活跃任务",
          pendingDraft: null,
        });
      }
      return {
        ok: true,
        dateKey: todayKey,
        dryRun,
        loggedBeforeSeconds:
          state.worklogState?.loggedTodayDate === todayKey
            ? state.worklogState.loggedTodaySeconds
            : 0,
        allocatedSeconds: 0,
        entries: [],
        error: null,
      };
    }

    const authRes = yield* resolveAccountAuth(accountId).pipe(Effect.result);
    if (authRes._tag === "Failure") {
      const prevToday =
        state.worklogState?.loggedTodayDate === todayKey
          ? state.worklogState.loggedTodaySeconds
          : 0;
      const fallbackPlan = planDailyWorklogs({
        targetDailyHours: wlConfig.targetDailyHours,
        granularityMinutes: wlConfig.granularityMinutes,
        loggedBeforeSeconds: prevToday,
        candidates: [...rawCandidates.values()].map((c) => ({
          ...c,
          alreadyLoggedToday: false,
        })),
      });
      const errMsg = authRes.failure.message;
      if (!dryRun && fallbackPlan.items.length > 0) {
        yield* persistWorklogState({
          lastRunDate: todayKey,
          lastRunAt: ts,
          lastRunStatus: "failed",
          lastRunSummary: `自动工时失败：${errMsg}`,
          pendingDraft: {
            dateKey: todayKey,
            accountId,
            createdAt: ts,
            error: errMsg,
            items: fallbackPlan.items.map((item) => ({
              ...item,
              status: "pending" as const,
              error: errMsg,
            })),
          },
        });
      }
      return {
        ok: false,
        dateKey: todayKey,
        dryRun,
        loggedBeforeSeconds: prevToday,
        allocatedSeconds: 0,
        entries: fallbackPlan.items.map((item) => ({
          ...item,
          status: "failed" as const,
          error: errMsg,
        })),
        error: errMsg,
      };
    }

    const { auth } = authRes.success;
    let loggedBeforeSeconds = 0;
    const alreadyLoggedKeys = new Set<string>();
    let listError: FineJiraClientError | null = null;

    // Inspect worklogs across all known issues on this account so total daily ~8h accounts for already-logged tasks too.
    const keysToInspect = new Set<string>([
      ...[...rawCandidates.values()].map((c) => c.issueKey),
      ...[...issueMetaByKey.values()].slice(0, 20).map((m) => m.key),
    ]);

    for (const issueKey of keysToInspect) {
      const wlRes = yield* client.listWorklogs({ auth, issueKey }).pipe(Effect.result);
      if (wlRes._tag === "Failure") {
        listError = wlRes.failure;
        if (wlRes.failure.reason === "auth_expired") {
          yield* updateAccountStatus(account.id, {
            status: "auth_expired",
            lastError: wlRes.failure.detail,
          }).pipe(Effect.ignore);
          break;
        }
        continue;
      }
      const todayForIssue = wlRes.success
        .filter(
          (w) =>
            isSameLocalDate(w.started, todayKey) &&
            isViewerAuthor(account, w.authorUsername, w.authorDisplayName),
        )
        .reduce((sum, w) => sum + w.timeSpentSeconds, 0);
      if (todayForIssue > 0) {
        loggedBeforeSeconds += todayForIssue;
        alreadyLoggedKeys.add(issueKey.toUpperCase());
      }
    }

    if (listError && listError.reason === "auth_expired") {
      const prevToday =
        state.worklogState?.loggedTodayDate === todayKey
          ? state.worklogState.loggedTodaySeconds
          : 0;
      const fallbackPlan = planDailyWorklogs({
        targetDailyHours: wlConfig.targetDailyHours,
        granularityMinutes: wlConfig.granularityMinutes,
        loggedBeforeSeconds: prevToday,
        candidates: [...rawCandidates.values()].map((c) => ({
          ...c,
          alreadyLoggedToday: false,
        })),
      });
      if (!dryRun && fallbackPlan.items.length > 0) {
        yield* persistWorklogState({
          lastRunDate: todayKey,
          lastRunAt: ts,
          lastRunStatus: "failed",
          lastRunSummary: `Cookie 已过期，已保存 ${fallbackPlan.items.length} 条工时草稿待补录`,
          pendingDraft: {
            dateKey: todayKey,
            accountId,
            createdAt: ts,
            error: listError.detail,
            items: fallbackPlan.items.map((item) => ({
              ...item,
              status: "pending" as const,
              error: listError.detail,
            })),
          },
        });
      }
      return {
        ok: false,
        dateKey: todayKey,
        dryRun,
        loggedBeforeSeconds: prevToday,
        allocatedSeconds: 0,
        entries: fallbackPlan.items.map((item) => ({
          ...item,
          status: "failed" as const,
          error: listError.detail,
        })),
        error: listError.detail,
      };
    }

    const candidates: DailyWorklogCandidate[] = [...rawCandidates.values()].map((c) => ({
      ...c,
      alreadyLoggedToday: alreadyLoggedKeys.has(c.issueKey.toUpperCase()),
    }));
    const plan = planDailyWorklogs({
      targetDailyHours: wlConfig.targetDailyHours,
      granularityMinutes: wlConfig.granularityMinutes,
      loggedBeforeSeconds,
      candidates,
    });

    if (dryRun) {
      return {
        ok: true,
        dateKey: todayKey,
        dryRun: true,
        loggedBeforeSeconds,
        allocatedSeconds: plan.allocatedSeconds,
        entries: plan.items.map((item) => ({
          ...item,
          status: "planned" as const,
          error: null,
        })),
        error: null,
      };
    }

    if (plan.items.length === 0) {
      const fullSummary =
        loggedBeforeSeconds > 0
          ? `今日已登记 ${formatWorklogHours(loggedBeforeSeconds)}，无需补记`
          : "今日候选任务均已登记工时";
      yield* persistWorklogState({
        lastRunDate: todayKey,
        lastRunAt: ts,
        lastRunStatus: "skipped_full",
        lastRunSummary: fullSummary,
        loggedTodayDate: todayKey,
        loggedTodaySeconds: loggedBeforeSeconds,
        pendingDraft: null,
      });
      return {
        ok: true,
        dateKey: todayKey,
        dryRun: false,
        loggedBeforeSeconds,
        allocatedSeconds: 0,
        entries: [],
        error: null,
      };
    }

    const postedResults: FineJiraRunWorklogItemResult[] = [];
    const failedDraftItems: Array<{
      readonly issueKey: string;
      readonly summary: string;
      readonly timeSpentSeconds: number;
      readonly comment: string;
      readonly status: "pending" | "posted" | "failed";
      readonly error: string | null;
    }> = [];
    let newlyPostedSeconds = 0;
    let firstPostError: string | null = null;

    const startedBjt = formatWorklogDateStartedBjt(todayKey);
    for (const item of plan.items) {
      const postRes = yield* client
        .addWorklog({
          auth,
          issueKey: item.issueKey,
          timeSpentSeconds: item.timeSpentSeconds,
          comment: item.comment,
          started: startedBjt,
        })
        .pipe(Effect.result);
      if (postRes._tag === "Failure") {
        if (postRes.failure.reason === "auth_expired") {
          yield* updateAccountStatus(account.id, {
            status: "auth_expired",
            lastError: postRes.failure.detail,
          }).pipe(Effect.ignore);
        }
        firstPostError ??= postRes.failure.detail;
        postedResults.push({
          ...item,
          status: "failed",
          error: postRes.failure.detail,
        });
        failedDraftItems.push({ ...item, status: "failed", error: postRes.failure.detail });
      } else {
        newlyPostedSeconds += postRes.success.timeSpentSeconds;
        postedResults.push({
          ...item,
          timeSpentSeconds: postRes.success.timeSpentSeconds,
          status: "posted",
          error: null,
        });
      }
    }

    const totalToday = loggedBeforeSeconds + newlyPostedSeconds;
    const allOk = failedDraftItems.length === 0;
    yield* persistWorklogState({
      lastRunDate: todayKey,
      lastRunAt: ts,
      lastRunStatus: allOk ? "ok" : "failed",
      lastRunSummary: allOk
        ? `已静默记入 ${postedResults.length} 项（本次 ${formatWorklogHours(newlyPostedSeconds)}，当日合计 ${formatWorklogHours(totalToday)}）`
        : `部分失败（已记 ${formatWorklogHours(newlyPostedSeconds)}，${failedDraftItems.length} 项待补录）`,
      loggedTodayDate: todayKey,
      loggedTodaySeconds: totalToday,
      pendingDraft: allOk
        ? null
        : {
            dateKey: todayKey,
            accountId,
            createdAt: ts,
            error: firstPostError,
            items: failedDraftItems,
          },
    });

    return {
      ok: allOk,
      dateKey: todayKey,
      dryRun: false,
      loggedBeforeSeconds,
      allocatedSeconds: newlyPostedSeconds,
      entries: postedResults,
      error: firstPostError,
    };
  });

  const runDuePollCycle: FineJiraService["Service"]["runDuePollCycle"] = Effect.gen(function* () {
    const cfg = yield* readConfig().pipe(Effect.orElseSucceed(() => null));
    const state = yield* readState().pipe(Effect.orElseSucceed(() => null));
    if (!cfg || !state) return;

    const nowMs = yield* Clock.currentTimeMillis;
    const accountById = new Map(cfg.accounts.map((a) => [a.id, a]));
    const dueRules: StoredRule[] = [];

    for (const rule of cfg.rules) {
      if (!rule.enabled) continue;
      const account = accountById.get(rule.accountId);
      if (!account || account.status === "auth_expired") continue;
      const secretOpt = yield* getSecretString(account.id).pipe(
        Effect.orElseSucceed(() => Option.none<string>()),
      );
      if (Option.isNone(secretOpt) || secretOpt.value.trim().length === 0) continue;

      const snap = state.ruleSnapshots[rule.id];
      const lastMs = snap?.lastPolledAt ? Date.parse(snap.lastPolledAt) : 0;
      const intervalMs = clampPollInterval(rule.pollIntervalSeconds) * 1000;
      if (!Number.isFinite(lastMs) || nowMs - lastMs >= intervalMs) {
        dueRules.push(rule);
      }
    }

    if (dueRules.length > 0) {
      yield* Effect.forEach(dueRules, (rule) => pollSingleRule(rule), { concurrency: 2 });
    }

    // Silent daily 17:30 worklog tick (workdays only by default, normalized to ~8h/day).
    const wlConfig = resolveEffectiveWorklogConfig(cfg);
    const wlState = state.worklogState ?? EMPTY_WORKLOG_STATE;
    if (isWorklogDueAtMillis(nowMs, wlConfig, wlState.lastRunDate)) {
      const targetAccount = accountById.get(wlConfig.accountId);
      if (targetAccount) {
        const secretOpt = yield* getSecretString(targetAccount.id).pipe(
          Effect.orElseSucceed(() => Option.none<string>()),
        );
        const hasCredential = Option.isSome(secretOpt) && secretOpt.value.trim().length > 0;
        if (hasCredential || targetAccount.status === "auth_expired") {
          yield* runDailyWorklog({ accountId: wlConfig.accountId }).pipe(Effect.ignore);
        }
      }
    }
  }).pipe(Effect.ignoreCause);

  return FineJiraService.of({
    getOverview,
    upsertAccount,
    deleteAccount,
    probeAccount,
    listFavouriteFilters,
    upsertRule,
    deleteRule,
    testJql,
    pollNow,
    markRead,
    getIssueDetail,
    getAttachmentData,
    uploadAttachments,
    addComment,
    transitionIssue,
    assignIssue,
    searchAssignableUsers,
    linkThread,
    unbindThread,
    getThreadBinding,
    startRound,
    updateRound,
    getCreateMeta,
    createIssue,
    listWorklogs,
    addWorklog,
    updateWorklogConfig,
    runDailyWorklog,
    upsertFeatureProfile,
    deleteFeatureProfile,
    resolveParentSubtaskType,
    runDuePollCycle,
  });
});

export const startFineJiraPoller = FineJiraService.pipe(
  Effect.flatMap((service) =>
    Effect.forkScoped(
      Effect.repeat(service.runDuePollCycle, Schedule.spaced(POLLER_TICK_INTERVAL)).pipe(
        Effect.delay(Duration.seconds(10)),
      ),
    ),
  ),
);

export const layer = Layer.effect(FineJiraService, makeFineJiraService(createFineJiraClient()));
