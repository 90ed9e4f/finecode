import {
  CommandId,
  MessageId,
  ProjectId,
  ThreadId,
  type FineSelfIterationApproveInput,
  type FineSelfIterationApproveResult,
  type FineSelfIterationCompleteDevInput,
  type FineSelfIterationConfig,
  type FineSelfIterationConfigUpdateInput,
  type FineSelfIterationEvidence,
  type FineSelfIterationMarkReadInput,
  type FineSelfIterationOverviewResult,
  type FineSelfIterationProjectOption,
  type FineSelfIterationProposal,
  type FineSelfIterationProposalDeleteInput,
  type FineSelfIterationProposalDraft,
  type FineSelfIterationProposalKind,
  type FineSelfIterationProposalStatusUpdateInput,
  type FineSelfIterationRecordProposalsInput,
  type FineSelfIterationRecordProposalsResult,
  type FineSelfIterationScanInput,
  type FineSelfIterationScanResult,
  type FineSelfIterationScanRun,
  type ModelSelection,
  type OrchestrationV2ConversationMessage,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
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
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";

import * as ServerConfig from "../config.ts";
import * as ProjectionStoreV2 from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";

const FINECODE_DIR_NAME = "finecode";
const CONFIG_FILE_NAME = "self-iteration-config.json";
const STATE_FILE_NAME = "self-iteration-state.json";

const DEFAULT_INTERVAL_HOURS = 24;
const MIN_INTERVAL_HOURS = 1;
const MAX_INTERVAL_HOURS = 24 * 30;
const DEFAULT_DAILY_TIME = "09:30";
const DEFAULT_LOOKBACK_DAYS = 7;
const MIN_LOOKBACK_DAYS = 1;
const MAX_LOOKBACK_DAYS = 30;
const MAX_STORED_PROPOSALS = 120;
const MAX_STORED_SCANS = 30;
const MAX_HISTORY_THREADS_PER_SCAN = 28;
const MAX_USER_MESSAGES_PER_THREAD = 6;
const MAX_USER_MESSAGE_CHARS = 360;
const MAX_ASSISTANT_SUMMARY_CHARS = 240;
const MAX_DIGEST_CHARS = 18_000;
const POLLER_TICK_SECONDS = 60;
const STALE_SCAN_TIMEOUT_MS = 45 * 60_000;

const SELF_ITERATION_TITLE_PREFIX = "[自我迭代";

const DAILY_TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

const decodeJsonUnknown = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
const encodeJsonUnknown = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

export class FineSelfIterationValidationError extends Schema.TaggedError<FineSelfIterationValidationError>()(
  "FineSelfIterationValidationError",
  {
    field: Schema.String,
    detail: Schema.String,
  },
) {}

export class FineSelfIterationOperationError extends Schema.TaggedError<FineSelfIterationOperationError>()(
  "FineSelfIterationOperationError",
  {
    operation: Schema.String,
    detail: Schema.String,
  },
) {}

export type FineSelfIterationServiceError =
  | FineSelfIterationValidationError
  | FineSelfIterationOperationError;

interface StoredConfig {
  readonly version: 1;
  readonly enabled: boolean;
  readonly intervalHours: number;
  readonly dailyTime: string;
  readonly lookbackDays: number;
  readonly targetProjectId: string | null;
  readonly analysisModelSelection: ModelSelection | null;
  readonly devModelSelection: ModelSelection | null;
}

interface StoredState {
  readonly version: 1;
  readonly proposals: ReadonlyArray<FineSelfIterationProposal>;
  readonly recentScans: ReadonlyArray<FineSelfIterationScanRun>;
  readonly scannedThreadWatermarks: Readonly<Record<string, string>>;
  readonly selfIterationThreadIds: ReadonlyArray<string>;
  readonly scheduleBaselineAt: string | null;
  readonly lastScanAt: string | null;
  readonly lastError: string | null;
}

export interface HistoryThreadDigest {
  readonly threadId: string;
  readonly projectId: string;
  readonly projectTitle: string;
  readonly title: string;
  readonly updatedAt: string;
  readonly userMessages: ReadonlyArray<string>;
  readonly lastAssistantSummary: string | null;
}

const DEFAULT_CONFIG: StoredConfig = {
  version: 1,
  enabled: true,
  intervalHours: DEFAULT_INTERVAL_HOURS,
  dailyTime: DEFAULT_DAILY_TIME,
  lookbackDays: DEFAULT_LOOKBACK_DAYS,
  targetProjectId: null,
  analysisModelSelection: null,
  devModelSelection: null,
};

const EMPTY_STATE: StoredState = {
  version: 1,
  proposals: [],
  recentScans: [],
  scannedThreadWatermarks: {},
  selfIterationThreadIds: [],
  scheduleBaselineAt: null,
  lastScanAt: null,
  lastError: null,
};

function toOperationError(operation: string, cause: unknown): FineSelfIterationOperationError {
  return new FineSelfIterationOperationError({
    operation,
    detail: cause instanceof Error ? cause.message : String(cause),
  });
}

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

export function normalizeDailyTime(raw: string | undefined, fallback: string): string {
  if (raw === undefined) return fallback;
  const trimmed = raw.trim();
  if (trimmed === "") return "";
  return DAILY_TIME_PATTERN.test(trimmed) ? trimmed : fallback;
}

export function normalizeProposalFingerprint(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 80);
}

/** Strips injected runtime instruction envelopes so history digests keep real human intent. */
export function stripInjectedPromptNoise(raw: string): string {
  let text = raw
    .replace(/<t3_code_instructions>[\s\S]*?<\/t3_code_instructions>/gi, " ")
    .replace(/<t3_context\b[^>]*>[\s\S]*?<\/t3_context>/gi, " ")
    .replace(/<CONTEXT_SUMMARY>[\s\S]*?<\/CONTEXT_SUMMARY>/gi, " ")
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, " ")
    .replace(/<runtime_info>[\s\S]*?<\/runtime_info>/gi, " ")
    .replace(/\[Attached image "[^"]*" is saved at:[^\]]*\]/gi, " ")
    .replace(/```[\s\S]*?```/g, " [code] ");
  const userReqMatch = /<user_request>([\s\S]*?)<\/user_request>/i.exec(text);
  if (userReqMatch?.[1]) {
    text = userReqMatch[1];
  }
  return text.replace(/\s+/g, " ").trim();
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

const localZone = DateTime.zoneMakeLocal();

function formatEpochIso(ms: number): string {
  return DateTime.formatIso(DateTime.makeUnsafe(ms));
}

function toUtcIso(value: DateTime.Utc | string): string {
  return typeof value === "string" ? value : DateTime.formatIso(value);
}

function toEpochMillisSafe(value: DateTime.Utc | string): number {
  return typeof value === "string" ? Date.parse(value) : DateTime.toEpochMillis(value);
}

export function computeNextScanAt(
  config: Pick<FineSelfIterationConfig, "enabled" | "intervalHours" | "dailyTime">,
  lastScanAtIso: string | null,
  nowMs: number,
  baselineAtIso: string | null = null,
): string | null {
  if (!config.enabled) return null;
  const intervalMs =
    clampInt(config.intervalHours, DEFAULT_INTERVAL_HOURS, MIN_INTERVAL_HOURS, MAX_INTERVAL_HOURS) *
    3_600_000;
  const parsedLast = lastScanAtIso ? Date.parse(lastScanAtIso) : Number.NaN;
  const hasLast = Number.isFinite(parsedLast);
  const parsedBaseline = baselineAtIso ? Date.parse(baselineAtIso) : Number.NaN;
  const effectiveAnchorMs = hasLast
    ? parsedLast
    : Number.isFinite(parsedBaseline)
      ? parsedBaseline
      : nowMs;

  const match = DAILY_TIME_PATTERN.exec(config.dailyTime.trim());
  if (match) {
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    const minWaitMs = hasLast ? Math.max(60_000, intervalMs - 12 * 3_600_000) : 0;
    const earliestMs = effectiveAnchorMs + minWaitMs;
    const zoned = DateTime.setZone(DateTime.makeUnsafe(earliestMs), localZone);
    const parts = DateTime.toParts(zoned);
    let candidate = DateTime.makeZonedUnsafe(
      {
        year: parts.year,
        month: parts.month,
        day: parts.day,
        hour,
        minute,
        second: 0,
      },
      { timeZone: localZone, adjustForTimeZone: true },
    );
    while (DateTime.toEpochMillis(candidate) <= earliestMs) {
      candidate = DateTime.add(candidate, { days: 1 });
    }
    return DateTime.formatIso(DateTime.toUtc(candidate));
  }

  return formatEpochIso(effectiveAnchorMs + intervalMs);
}

export function extractFallbackProposalsJson(
  assistantText: string,
): {
  readonly summary?: string;
  readonly proposals: ReadonlyArray<FineSelfIterationProposalDraft>;
} | null {
  const fencedMatches = [...assistantText.matchAll(/```json\s*([\s\S]*?)```/gi)];
  const candidates = fencedMatches.map((m) => m[1] ?? "");
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    try {
      const parsed: unknown = JSON.parse(candidates[i]!);
      if (!parsed || typeof parsed !== "object") continue;
      const obj = parsed as { summary?: unknown; proposals?: unknown };
      if (!Array.isArray(obj.proposals)) continue;
      const valid: FineSelfIterationProposalDraft[] = [];
      for (const item of obj.proposals) {
        if (!item || typeof item !== "object") continue;
        const entry = item as Record<string, unknown>;
        const title = typeof entry.title === "string" ? entry.title.trim() : "";
        const summary = typeof entry.summary === "string" ? entry.summary.trim() : "";
        const problem = typeof entry.problem === "string" ? entry.problem.trim() : "";
        const proposal = typeof entry.proposal === "string" ? entry.proposal.trim() : "";
        const kind = entry.kind;
        if (
          !title ||
          !summary ||
          !problem ||
          !proposal ||
          (kind !== "feature" && kind !== "mcp_tool" && kind !== "skill" && kind !== "workflow")
        ) {
          continue;
        }
        valid.push({
          ...(typeof entry.fingerprint === "string" && entry.fingerprint.trim()
            ? { fingerprint: entry.fingerprint.trim() }
            : {}),
          title,
          kind,
          ...(typeof entry.frequency === "string" && entry.frequency.trim()
            ? { frequency: entry.frequency.trim() }
            : {}),
          summary,
          problem,
          proposal,
          ...(Array.isArray(entry.acceptanceCriteria)
            ? {
                acceptanceCriteria: entry.acceptanceCriteria
                  .filter((c): c is string => typeof c === "string" && c.trim().length > 0)
                  .map((c) => c.trim()),
              }
            : {}),
          ...(Array.isArray(entry.evidenceThreadIds)
            ? {
                evidenceThreadIds: entry.evidenceThreadIds
                  .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
                  .map((id) => id.trim()),
              }
            : {}),
          ...(Array.isArray(entry.evidenceSnippets)
            ? {
                evidenceSnippets: entry.evidenceSnippets
                  .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
                  .map((s) => s.trim()),
              }
            : {}),
        });
      }
      return {
        ...(typeof obj.summary === "string" && obj.summary.trim()
          ? { summary: obj.summary.trim() }
          : {}),
        proposals: valid,
      };
    } catch {
      // Ignore malformed JSON blocks.
    }
  }
  return null;
}

export function buildAnalysisPrompt(input: {
  readonly scanRunId: string;
  readonly lookbackDays: number;
  readonly digests: ReadonlyArray<HistoryThreadDigest>;
  readonly existingProposals: ReadonlyArray<
    Pick<FineSelfIterationProposal, "fingerprint" | "title" | "status">
  >;
}): string {
  const existingLines =
    input.existingProposals.length === 0
      ? "（无）"
      : input.existingProposals
          .slice(0, 40)
          .map((p) => `- [${p.status}] ${p.title} (fingerprint: ${p.fingerprint})`)
          .join("\n");

  const digestChunks: string[] = [];
  let totalChars = 0;
  for (const digest of input.digests) {
    const userLines = digest.userMessages.map((msg, idx) => `  U${idx + 1}: ${msg}`).join("\n");
    const block = [
      `### Thread ${digest.threadId} | 项目: ${digest.projectTitle} | 标题: ${digest.title} | 更新: ${digest.updatedAt}`,
      userLines,
      ...(digest.lastAssistantSummary ? [`  结果摘要: ${digest.lastAssistantSummary}`] : []),
    ].join("\n");
    if (totalChars + block.length > MAX_DIGEST_CHARS && digestChunks.length > 0) break;
    digestChunks.push(block);
    totalChars += block.length;
  }

  return [
    `你是 FineCode 的「自我迭代分析助手」。请分析用户近 ${input.lookbackDays} 天的历史会话摘要，归纳其中**真正反复出现的工作流、使用习惯、手工操作痛点或高频需求**，提出值得沉淀到 FineCode 的功能改进提案。`,
    "",
    "## 分析原则（宁缺毋滥）",
    "1. 只提炼**可复用、有明确证据**的重复工作流或习惯，最多提出 4 条；如果没有明显新发现，直接提交空数组 `proposals: []`。",
    "2. **严禁重复**：不要重复提出下方「已有/已忽略提案」中语义相同的项。",
    "3. 为每条提案选择最合适的形态 `kind`：",
    "   - `feature`：内置 UI 面板、交互入口、快捷按钮或工作台能力",
    "   - `mcp_tool`：Agent 可直接调用的 MCP 工具或外部系统连接器能力",
    "   - `skill`：可复用的规范指令、排障套路或评审清单",
    "   - `workflow`：定时轮询、事件驱动或端到端自动化工作流",
    "4. `fingerprint` 使用简短稳定的英文 kebab-case 标识（如 `html-open-in-default-browser`），便于后续去重。",
    "5. 提案内容请用简洁中文撰写，直击痛点与落地方案，减少空话。",
    "",
    "## 已有 / 已忽略提案（请勿重复）",
    existingLines,
    "",
    `## 近 ${input.lookbackDays} 天历史会话摘要（共 ${digestChunks.length} 条）`,
    digestChunks.join("\n\n"),
    "",
    "## 输出要求（必须执行）",
    `请直接调用 MCP 工具 \`fine_self_iteration_record_proposals\` 提交归纳结果，务必传入 \`scanRunId: "${input.scanRunId}"\`、` +
      "`summary`（一句话总结本次扫描结论）和 `proposals`（每条包含 `fingerprint`、`title`、`kind`、`frequency`、`summary`、`problem`、`proposal`、`acceptanceCriteria`、`evidenceThreadIds`、`evidenceSnippets`）。",
    "本分析会话只需读取摘要并调用工具记录提案，**不要修改任何代码文件**。",
  ].join("\n");
}

export function buildSelfDevPrompt(input: {
  readonly proposal: FineSelfIterationProposal;
  readonly targetWorkspaceRoot: string;
}): string {
  const { proposal } = input;
  const kindLabel: Record<FineSelfIterationProposalKind, string> = {
    feature: "内置功能 / UI 交互",
    mcp_tool: "MCP 工具 / 外部集成",
    skill: "Skill / 规范指令",
    workflow: "自动化工作流",
  };
  const criteriaLines =
    proposal.acceptanceCriteria.length > 0
      ? proposal.acceptanceCriteria.map((c, i) => `${i + 1}. ${c}`).join("\n")
      : "1. 功能在真实界面或工具链路中端到端可用\n2. 覆盖必要的边界与逆向状态，并通过校验与桌面构建";
  const evidenceLines =
    proposal.evidence.length > 0
      ? proposal.evidence
          .map(
            (e) =>
              `- Thread \`${e.threadId}\` (${e.projectTitle ?? "未知项目"} / ${e.threadTitle}): ${e.snippet}`,
          )
          .join("\n")
      : "（无附加会话摘录）";

  return [
    `用户已在「自我迭代」中确认以下提案，请直接在当前 FineCode 主工作区（\`${input.targetWorkspaceRoot}\`）完成真实开发、验证和桌面端构建。`,
    "",
    "## 已确认提案",
    `- **提案 ID**: \`${proposal.id}\``,
    `- **标题**: ${proposal.title}`,
    `- **形态**: ${kindLabel[proposal.kind]} (\`${proposal.kind}\`)`,
    `- **命中频次**: ${proposal.frequency}`,
    `- **背景摘要**: ${proposal.summary}`,
    `- **痛点 / 重复动作**: ${proposal.problem}`,
    `- **拟落地方案**: ${proposal.proposal}`,
    ...(proposal.userNotes ? [`- **用户补充要求（高优先级）**: ${proposal.userNotes}`] : []),
    "",
    "## 验收标准",
    criteriaLines,
    "",
    "## 来源历史会话证据",
    evidenceLines,
    "",
    "## 开发与自托管护栏（务必遵守）",
    "1. 先阅读相关现有代码与 `AGENTS.md`，用最小、最清晰的改动实现，避免过度设计。",
    "2. 覆盖涉及的全部端与入口（契约、服务端、UI、MCP、快捷键/命令面板、逆向状态、中英文 i18n）。",
    "3. **严禁从 Agent 内杀死或重启正在运行的 FineCode 桌面/服务进程**，严禁直接读写 `~/.finecode/userdata` 数据库。",
    "4. 改完后按顺序完成验证：定向单元测试、`./node_modules/.bin/vp lint`、`./node_modules/.bin/vp run i18n:check`（如有新增文案同步更新中英文）、相关包 `typecheck`，最后运行 `./node_modules/.bin/vp run build:desktop`。",
    `5. 全部完成（或遇到无法自动解决的阻塞）后，务必调用 MCP 工具 \`fine_self_iteration_complete_dev\`，传入 \`proposalId: "${proposal.id}"\`、\`status: "ready" | "failed"\` 及简明验证摘要，并在回复中提醒用户刷新或点击「立即重启」体验新功能。`,
  ].join("\n");
}

function isRunActiveStatus(status: string): boolean {
  return (
    status === "queued" ||
    status === "preparing" ||
    status === "starting" ||
    status === "running" ||
    status === "waiting"
  );
}

function lastAssistantMessageText(
  messages: ReadonlyArray<OrchestrationV2ConversationMessage>,
): string | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg && msg.role === "assistant" && msg.text.trim().length > 0) {
      return msg.text.trim();
    }
  }
  return null;
}

export class FineSelfIterationService extends Context.Service<
  FineSelfIterationService,
  {
    readonly getOverview: () => Effect.Effect<
      FineSelfIterationOverviewResult,
      FineSelfIterationServiceError
    >;
    readonly updateConfig: (
      input: FineSelfIterationConfigUpdateInput,
    ) => Effect.Effect<FineSelfIterationOverviewResult, FineSelfIterationServiceError>;
    readonly scanNow: (
      input?: FineSelfIterationScanInput,
      trigger?: "scheduled" | "manual",
    ) => Effect.Effect<FineSelfIterationScanResult, FineSelfIterationServiceError>;
    readonly approveProposal: (
      input: FineSelfIterationApproveInput,
    ) => Effect.Effect<FineSelfIterationApproveResult, FineSelfIterationServiceError>;
    readonly updateProposalStatus: (
      input: FineSelfIterationProposalStatusUpdateInput,
    ) => Effect.Effect<FineSelfIterationOverviewResult, FineSelfIterationServiceError>;
    readonly deleteProposal: (
      input: FineSelfIterationProposalDeleteInput,
    ) => Effect.Effect<FineSelfIterationOverviewResult, FineSelfIterationServiceError>;
    readonly markRead: (
      input: FineSelfIterationMarkReadInput,
    ) => Effect.Effect<FineSelfIterationOverviewResult, FineSelfIterationServiceError>;
    readonly recordProposals: (
      input: FineSelfIterationRecordProposalsInput,
    ) => Effect.Effect<FineSelfIterationRecordProposalsResult, FineSelfIterationServiceError>;
    readonly completeDev: (
      input: FineSelfIterationCompleteDevInput,
    ) => Effect.Effect<FineSelfIterationOverviewResult, FineSelfIterationServiceError>;
    readonly tickPoller: () => Effect.Effect<void, never>;
  }
>()("t3/finecode/FineSelfIterationService") {}

export interface FineSelfIterationServiceOptions {
  readonly baseDir?: string;
  readonly nowMs?: () => number;
}

export const make = Effect.fn("FineSelfIterationService.make")(function* (
  options?: FineSelfIterationServiceOptions,
) {
  const serverConfig = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const projectsOpt = yield* Effect.serviceOption(ProjectService.ProjectService);
  const projectionsOpt = yield* Effect.serviceOption(ProjectionStoreV2.ProjectionStoreV2);
  const threadLaunchOpt = yield* Effect.serviceOption(ThreadLaunchService.ThreadLaunchService);
  const serverSettingsOpt = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  const providerRegistryOpt = yield* Effect.serviceOption(
    ProviderInstanceRegistry.ProviderInstanceRegistry,
  );
  const lock = yield* Semaphore.make(1);

  const finecodeDir = path.join(options?.baseDir ?? serverConfig.baseDir, FINECODE_DIR_NAME);
  const configFilePath = path.join(finecodeDir, CONFIG_FILE_NAME);
  const stateFilePath = path.join(finecodeDir, STATE_FILE_NAME);

  const currentNowMs = () =>
    options?.nowMs
      ? Effect.sync(options.nowMs)
      : DateTime.now.pipe(Effect.map(DateTime.toEpochMillis));
  const currentNowIso = () => currentNowMs().pipe(Effect.map(formatEpochIso));

  const readConfig = Effect.fn("FineSelfIterationService.readConfig")(
    function* (): Effect.fn.Return<StoredConfig, FineSelfIterationOperationError> {
      const exists = yield* fs.exists(configFilePath).pipe(Effect.orElseSucceed(() => false));
      if (!exists) return DEFAULT_CONFIG;
      const raw = yield* fs
        .readFileString(configFilePath)
        .pipe(Effect.mapError((cause) => toOperationError("readConfig", cause)));
      const decoded = yield* decodeJsonUnknown(raw).pipe(Effect.orElseSucceed(() => null));
      if (!decoded || typeof decoded !== "object") return DEFAULT_CONFIG;
      const parsed = decoded as Partial<StoredConfig>;
      return {
        version: 1,
        enabled: parsed.enabled !== false,
        intervalHours: clampInt(
          parsed.intervalHours,
          DEFAULT_INTERVAL_HOURS,
          MIN_INTERVAL_HOURS,
          MAX_INTERVAL_HOURS,
        ),
        dailyTime: normalizeDailyTime(parsed.dailyTime, DEFAULT_DAILY_TIME),
        lookbackDays: clampInt(
          parsed.lookbackDays,
          DEFAULT_LOOKBACK_DAYS,
          MIN_LOOKBACK_DAYS,
          MAX_LOOKBACK_DAYS,
        ),
        targetProjectId: typeof parsed.targetProjectId === "string" ? parsed.targetProjectId : null,
        analysisModelSelection:
          parsed.analysisModelSelection && typeof parsed.analysisModelSelection === "object"
            ? (parsed.analysisModelSelection as ModelSelection)
            : null,
        devModelSelection:
          parsed.devModelSelection && typeof parsed.devModelSelection === "object"
            ? (parsed.devModelSelection as ModelSelection)
            : null,
      };
    },
  );

  const writeConfig = Effect.fn("FineSelfIterationService.writeConfig")(
    function* (next: StoredConfig) {
      yield* fs.makeDirectory(finecodeDir, { recursive: true });
      const encoded = yield* encodeJsonUnknown(next);
      yield* fs.writeFileString(configFilePath, encoded);
    },
    Effect.mapError((cause) => toOperationError("writeConfig", cause)),
  );

  const readState = Effect.fn("FineSelfIterationService.readState")(function* (): Effect.fn.Return<
    StoredState,
    FineSelfIterationOperationError
  > {
    const exists = yield* fs.exists(stateFilePath).pipe(Effect.orElseSucceed(() => false));
    if (!exists) return EMPTY_STATE;
    const raw = yield* fs
      .readFileString(stateFilePath)
      .pipe(Effect.mapError((cause) => toOperationError("readState", cause)));
    const decoded = yield* decodeJsonUnknown(raw).pipe(Effect.orElseSucceed(() => null));
    if (!decoded || typeof decoded !== "object") return EMPTY_STATE;
    const parsed = decoded as Partial<StoredState>;
    return {
      version: 1,
      proposals: Array.isArray(parsed.proposals)
        ? (parsed.proposals as ReadonlyArray<FineSelfIterationProposal>)
        : [],
      recentScans: Array.isArray(parsed.recentScans)
        ? (parsed.recentScans as ReadonlyArray<FineSelfIterationScanRun>)
        : [],
      scannedThreadWatermarks:
        parsed.scannedThreadWatermarks && typeof parsed.scannedThreadWatermarks === "object"
          ? (parsed.scannedThreadWatermarks as Record<string, string>)
          : {},
      selfIterationThreadIds: Array.isArray(parsed.selfIterationThreadIds)
        ? parsed.selfIterationThreadIds.filter((id): id is string => typeof id === "string")
        : [],
      scheduleBaselineAt:
        typeof parsed.scheduleBaselineAt === "string" ? parsed.scheduleBaselineAt : null,
      lastScanAt: typeof parsed.lastScanAt === "string" ? parsed.lastScanAt : null,
      lastError: typeof parsed.lastError === "string" ? parsed.lastError : null,
    };
  });

  const writeState = Effect.fn("FineSelfIterationService.writeState")(
    function* (next: StoredState) {
      yield* fs.makeDirectory(finecodeDir, { recursive: true });
      const trimmed: StoredState = {
        ...next,
        proposals: next.proposals.slice(0, MAX_STORED_PROPOSALS),
        recentScans: next.recentScans.slice(0, MAX_STORED_SCANS),
        selfIterationThreadIds: [...new Set(next.selfIterationThreadIds)].slice(-200),
      };
      const encoded = yield* encodeJsonUnknown(trimmed);
      yield* fs.writeFileString(stateFilePath, encoded);
    },
    Effect.mapError((cause) => toOperationError("writeState", cause)),
  );

  const listAvailableProjects = Effect.fn("FineSelfIterationService.listAvailableProjects")(
    function* (): Effect.fn.Return<ReadonlyArray<FineSelfIterationProjectOption>> {
      if (Option.isNone(projectsOpt)) return [];
      const snapshot = yield* projectsOpt.value.snapshot.pipe(
        Effect.orElseSucceed(() => ({ projects: [] as const })),
      );
      const active = snapshot.projects.filter((project) => !project.deletedAt);
      return yield* Effect.forEach(active, (project) =>
        fs.exists(path.join(project.workspaceRoot, "apps", "server", "src", "finecode")).pipe(
          Effect.orElseSucceed(() => false),
          Effect.map((isFineCodeRepo): FineSelfIterationProjectOption => ({
            id: project.id,
            title: project.title,
            workspaceRoot: project.workspaceRoot,
            isFineCodeRepo,
          })),
        ),
      );
    },
  );

  const resolveTargetProject = (
    cfg: StoredConfig,
    available: ReadonlyArray<FineSelfIterationProjectOption>,
  ): FineSelfIterationProjectOption | null => {
    if (cfg.targetProjectId) {
      const explicit = available.find((p) => p.id === cfg.targetProjectId);
      if (explicit) return explicit;
    }
    return available.find((p) => p.isFineCodeRepo) ?? available[0] ?? null;
  };

  const resolveModelSelection = Effect.fn("FineSelfIterationService.resolveModelSelection")(
    function* (
      preferred: ModelSelection | null,
    ): Effect.fn.Return<ModelSelection, FineSelfIterationOperationError> {
      if (preferred) return preferred;
      if (Option.isSome(serverSettingsOpt)) {
        const settings = yield* serverSettingsOpt.value.getSettings.pipe(
          Effect.orElseSucceed(() => null),
        );
        if (settings?.defaultModelSelection) {
          return settings.defaultModelSelection;
        }
      }
      if (Option.isSome(providerRegistryOpt)) {
        const instances = yield* providerRegistryOpt.value.listInstances.pipe(
          Effect.orElseSucceed(() => []),
        );
        const candidates: Array<{
          readonly driverKind: string;
          readonly instanceId: ModelSelection["instanceId"];
          readonly model: string;
        }> = [];
        for (const instance of instances) {
          if (!instance.enabled) continue;
          const snapshot = yield* instance.snapshot.getSnapshot.pipe(
            Effect.orElseSucceed(() => null),
          );
          const firstModel = snapshot?.models[0];
          if (snapshot && snapshot.status === "ready" && firstModel) {
            candidates.push({
              driverKind: instance.driverKind,
              instanceId: instance.instanceId,
              model: firstModel.slug,
            });
          }
        }
        const preferredCandidate =
          candidates.find((c) => c.driverKind !== "replay") ?? candidates[0];
        if (preferredCandidate) {
          return {
            instanceId: preferredCandidate.instanceId,
            model: preferredCandidate.model,
          };
        }
      }
      return yield* new FineSelfIterationOperationError({
        operation: "resolveModelSelection",
        detail: "未找到可用的已登录模型实例，请先在设置中配置至少一个可用模型。",
      });
    },
  );

  const resolveEvidenceEntries = Effect.fn("FineSelfIterationService.resolveEvidenceEntries")(
    function* (
      threadIds: ReadonlyArray<string>,
      snippets: ReadonlyArray<string>,
    ): Effect.fn.Return<ReadonlyArray<FineSelfIterationEvidence>> {
      if (threadIds.length === 0) return [];
      const availableProjects = yield* listAvailableProjects();
      const projectById = new Map(availableProjects.map((p) => [p.id, p]));
      const results: FineSelfIterationEvidence[] = [];
      for (let i = 0; i < threadIds.length; i += 1) {
        const rawId = threadIds[i]!;
        const snippet = snippets[i] ?? snippets[0] ?? "";
        if (Option.isSome(projectionsOpt)) {
          const shell = yield* projectionsOpt.value
            .getThreadShell(ThreadId.make(rawId))
            .pipe(Effect.orElseSucceed(() => null));
          if (shell) {
            const proj = projectById.get(shell.projectId);
            results.push({
              threadId: rawId,
              projectId: shell.projectId,
              projectTitle: proj?.title ?? null,
              threadTitle: shell.title || rawId,
              snippet: truncateText(snippet || shell.title, 220),
              updatedAt: toUtcIso(shell.updatedAt),
            });
            continue;
          }
        }
        results.push({
          threadId: rawId,
          projectId: null,
          projectTitle: null,
          threadTitle: rawId,
          snippet: truncateText(snippet, 220),
          updatedAt: yield* currentNowIso(),
        });
      }
      return results;
    },
  );

  const mergeDraftProposals = Effect.fn("FineSelfIterationService.mergeDraftProposals")(function* (
    state: StoredState,
    drafts: ReadonlyArray<FineSelfIterationProposalDraft>,
    nowIso: string,
  ): Effect.fn.Return<{
    readonly proposals: ReadonlyArray<FineSelfIterationProposal>;
    readonly added: ReadonlyArray<FineSelfIterationProposal>;
    readonly skippedDuplicateCount: number;
  }> {
    const existingFingerprints = new Set(
      state.proposals.map((p) => normalizeProposalFingerprint(p.fingerprint)),
    );
    const existingTitles = new Set(
      state.proposals.map((p) => normalizeProposalFingerprint(p.title)),
    );
    const added: FineSelfIterationProposal[] = [];
    let skippedDuplicateCount = 0;

    for (const draft of drafts) {
      const fingerprint = normalizeProposalFingerprint(draft.fingerprint || draft.title);
      const titleKey = normalizeProposalFingerprint(draft.title);
      if (
        !fingerprint ||
        existingFingerprints.has(fingerprint) ||
        (titleKey.length > 0 && existingTitles.has(titleKey))
      ) {
        skippedDuplicateCount += 1;
        continue;
      }
      existingFingerprints.add(fingerprint);
      if (titleKey) existingTitles.add(titleKey);
      const evidence = yield* resolveEvidenceEntries(
        draft.evidenceThreadIds ?? [],
        draft.evidenceSnippets ?? [],
      );
      const id = `si-${(yield* randomUuidV4).slice(0, 12)}`;
      added.push({
        id,
        fingerprint,
        title: draft.title.trim(),
        kind: draft.kind,
        frequency: draft.frequency?.trim() || "近 7 天高频出现",
        summary: draft.summary.trim(),
        problem: draft.problem.trim(),
        proposal: draft.proposal.trim(),
        acceptanceCriteria: (draft.acceptanceCriteria ?? []).slice(0, 6),
        evidence,
        status: "pending",
        userNotes: null,
        devThreadId: null,
        devStartedAt: null,
        devCompletedAt: null,
        devSummary: null,
        devError: null,
        isUnread: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }

    return {
      proposals: [...added, ...state.proposals].slice(0, MAX_STORED_PROPOSALS),
      added,
      skippedDuplicateCount,
    };
  });

  const syncInFlightThreads = Effect.fn("FineSelfIterationService.syncInFlightThreads")(
    function* (): Effect.fn.Return<StoredState, FineSelfIterationOperationError> {
      const initialState = yield* readState();
      if (Option.isNone(projectionsOpt)) return initialState;
      const nowMs = yield* currentNowMs();
      const nowIso = formatEpochIso(nowMs);
      let dirty = false;
      let currentProposals = initialState.proposals;

      // 1. Reconcile running analysis scans whose thread already settled.
      const nextScans: FineSelfIterationScanRun[] = [];
      for (const scan of initialState.recentScans) {
        if (scan.status !== "running") {
          nextScans.push(scan);
          continue;
        }
        const startedMs = Date.parse(scan.startedAt);
        const timedOut = Number.isFinite(startedMs) && nowMs - startedMs > STALE_SCAN_TIMEOUT_MS;
        if (!scan.analysisThreadId) {
          if (timedOut) {
            dirty = true;
            nextScans.push({
              ...scan,
              status: "failed",
              completedAt: nowIso,
              error: "分析任务超时未返回结果。",
            });
          } else {
            nextScans.push(scan);
          }
          continue;
        }
        const snap = yield* projectionsOpt.value
          .getThreadSnapshotWindow(ThreadId.make(scan.analysisThreadId), {
            rowLimit: 24,
            userTurnLimit: 4,
          })
          .pipe(Effect.orElseSucceed(() => null));
        if (!snap) {
          if (timedOut) {
            dirty = true;
            nextScans.push({
              ...scan,
              status: "failed",
              completedAt: nowIso,
              error: "分析会话已不存在。",
            });
          } else {
            nextScans.push(scan);
          }
          continue;
        }
        const runs = snap.projection.runs;
        const hasActiveRun = runs.some((r) => isRunActiveStatus(r.status));
        const latestRun = runs[runs.length - 1];
        if (!hasActiveRun && latestRun) {
          dirty = true;
          const replyText = lastAssistantMessageText(snap.projection.messages);
          if (latestRun.status === "completed") {
            const fallback = replyText ? extractFallbackProposalsJson(replyText) : null;
            let addedCount = 0;
            if (fallback && fallback.proposals.length > 0) {
              const merged = yield* mergeDraftProposals(
                { ...initialState, proposals: currentProposals },
                fallback.proposals,
                nowIso,
              );
              currentProposals = merged.proposals;
              addedCount = merged.added.length;
            }
            nextScans.push({
              ...scan,
              status: "succeeded",
              completedAt: nowIso,
              newProposalsCount: scan.newProposalsCount + addedCount,
              summary:
                fallback?.summary ??
                (replyText ? truncateText(stripInjectedPromptNoise(replyText), 180) : "扫描完成"),
              error: null,
            });
          } else {
            nextScans.push({
              ...scan,
              status: "failed",
              completedAt: nowIso,
              error: `分析会话结束（${latestRun.status}）`,
            });
          }
        } else if (timedOut) {
          dirty = true;
          nextScans.push({
            ...scan,
            status: "failed",
            completedAt: nowIso,
            error: "分析任务超过等待时间。",
          });
        } else {
          nextScans.push(scan);
        }
      }

      // 2. Reconcile developing proposals whose dev thread already settled without calling MCP tool.
      const nextProposals: FineSelfIterationProposal[] = [];
      for (const proposal of currentProposals) {
        if (proposal.status !== "developing" || !proposal.devThreadId) {
          nextProposals.push(proposal);
          continue;
        }
        const snap = yield* projectionsOpt.value
          .getThreadSnapshotWindow(ThreadId.make(proposal.devThreadId), {
            rowLimit: 24,
            userTurnLimit: 6,
          })
          .pipe(Effect.orElseSucceed(() => null));
        if (!snap) {
          nextProposals.push(proposal);
          continue;
        }
        const runs = snap.projection.runs;
        const hasActiveRun = runs.some((r) => isRunActiveStatus(r.status));
        const latestRun = runs[runs.length - 1];
        if (!hasActiveRun && latestRun) {
          dirty = true;
          const replyText = lastAssistantMessageText(snap.projection.messages);
          if (latestRun.status === "completed") {
            nextProposals.push({
              ...proposal,
              status: "ready",
              devCompletedAt: nowIso,
              devSummary: replyText
                ? truncateText(stripInjectedPromptNoise(replyText), 240)
                : "开发会话已完成，请刷新或重启 FineCode 体验。",
              devError: null,
              isUnread: true,
              updatedAt: nowIso,
            });
          } else {
            nextProposals.push({
              ...proposal,
              status: "failed",
              devCompletedAt: nowIso,
              devError: `开发会话异常结束（${latestRun.status}）`,
              isUnread: true,
              updatedAt: nowIso,
            });
          }
        } else {
          nextProposals.push(proposal);
        }
      }

      if (dirty) {
        const nextState: StoredState = {
          ...initialState,
          recentScans: nextScans,
          proposals: nextProposals,
        };
        yield* writeState(nextState);
        return nextState;
      }
      return initialState;
    },
  );

  const buildOverviewFrom = Effect.fn("FineSelfIterationService.buildOverviewFrom")(function* (
    cfg: StoredConfig,
    state: StoredState,
  ): Effect.fn.Return<FineSelfIterationOverviewResult> {
    const nowMs = yield* currentNowMs();
    const availableProjects = yield* listAvailableProjects();
    const resolvedTargetProject = resolveTargetProject(cfg, availableProjects);
    const isScanning = state.recentScans.some((scan) => scan.status === "running");
    return {
      config: {
        enabled: cfg.enabled,
        intervalHours: cfg.intervalHours,
        dailyTime: cfg.dailyTime,
        lookbackDays: cfg.lookbackDays,
        targetProjectId: cfg.targetProjectId,
        analysisModelSelection: cfg.analysisModelSelection,
        devModelSelection: cfg.devModelSelection,
      },
      resolvedTargetProject,
      availableProjects,
      proposals: state.proposals,
      recentScans: state.recentScans,
      unreadCount: state.proposals.filter(
        (p) =>
          p.isUnread && (p.status === "pending" || p.status === "ready" || p.status === "failed"),
      ).length,
      pendingCount: state.proposals.filter((p) => p.status === "pending").length,
      developingCount: state.proposals.filter((p) => p.status === "developing").length,
      isScanning,
      nextScanAt: computeNextScanAt(cfg, state.lastScanAt, nowMs, state.scheduleBaselineAt),
      lastScanAt: state.lastScanAt,
      lastError: state.lastError,
    };
  });

  const collectHistoryDigests = Effect.fn("FineSelfIterationService.collectHistoryDigests")(
    function* (
      cfg: StoredConfig,
      state: StoredState,
      force: boolean,
    ): Effect.fn.Return<{
      readonly digests: ReadonlyArray<HistoryThreadDigest>;
      readonly nextWatermarks: Record<string, string>;
    }> {
      if (Option.isNone(projectionsOpt)) {
        return { digests: [], nextWatermarks: { ...state.scannedThreadWatermarks } };
      }
      const nowMs = yield* currentNowMs();
      const cutoffMs = nowMs - cfg.lookbackDays * 24 * 3_600_000;
      const availableProjects = yield* listAvailableProjects();
      const projectById = new Map(availableProjects.map((p) => [p.id, p]));
      const selfIds = new Set(state.selfIterationThreadIds);
      const activeThreads = yield* projectionsOpt.value
        .listActiveThreads()
        .pipe(Effect.orElseSucceed(() => []));

      const candidateThreads = activeThreads
        .filter((thread) => {
          if (selfIds.has(thread.id)) return false;
          if (thread.title.startsWith(SELF_ITERATION_TITLE_PREFIX)) return false;
          if (thread.delegatedFrom !== undefined) return false;
          if (thread.lineage.parentThreadId !== undefined) return false;
          const updatedMs = toEpochMillisSafe(thread.updatedAt);
          if (!Number.isFinite(updatedMs) || updatedMs < cutoffMs) return false;
          if (!force) {
            const seenUpdatedAt = state.scannedThreadWatermarks[thread.id];
            const threadUpdatedIso = toUtcIso(thread.updatedAt);
            if (seenUpdatedAt && seenUpdatedAt >= threadUpdatedIso) return false;
          }
          return true;
        })
        .toSorted((a, b) => toUtcIso(b.updatedAt).localeCompare(toUtcIso(a.updatedAt)))
        .slice(0, MAX_HISTORY_THREADS_PER_SCAN);

      const nextWatermarks: Record<string, string> = { ...state.scannedThreadWatermarks };
      const digests: HistoryThreadDigest[] = [];

      for (const thread of candidateThreads) {
        const snap = yield* projectionsOpt.value
          .getThreadSnapshotWindow(thread.id, {
            rowLimit: 40,
            userTurnLimit: 12,
          })
          .pipe(Effect.orElseSucceed(() => null));
        const threadUpdatedIso = toUtcIso(thread.updatedAt);
        nextWatermarks[thread.id] = threadUpdatedIso;
        if (!snap) continue;

        const humanMessages: string[] = [];
        for (const msg of snap.projection.messages) {
          if (msg.role !== "user") continue;
          if (msg.workflowScript === true) continue;
          if (msg.senderThreadId !== undefined) continue;
          if (msg.scheduledTaskId !== undefined) continue;
          const cleaned = stripInjectedPromptNoise(msg.text);
          if (cleaned.length < 4) continue;
          humanMessages.push(truncateText(cleaned, MAX_USER_MESSAGE_CHARS));
        }
        if (humanMessages.length === 0) continue;

        const selectedUserMessages =
          humanMessages.length <= MAX_USER_MESSAGES_PER_THREAD
            ? humanMessages
            : [
                ...humanMessages.slice(0, 2),
                ...humanMessages.slice(-(MAX_USER_MESSAGES_PER_THREAD - 2)),
              ];
        const rawAssistant = lastAssistantMessageText(snap.projection.messages);
        const lastAssistantSummary = rawAssistant
          ? truncateText(stripInjectedPromptNoise(rawAssistant), MAX_ASSISTANT_SUMMARY_CHARS)
          : null;
        const project = projectById.get(thread.projectId);
        digests.push({
          threadId: thread.id,
          projectId: thread.projectId,
          projectTitle: project?.title ?? thread.projectId,
          title: thread.title || "未命名会话",
          updatedAt: threadUpdatedIso,
          userMessages: selectedUserMessages,
          lastAssistantSummary,
        });
      }

      return { digests, nextWatermarks };
    },
  );

  const getOverview: FineSelfIterationService["Service"]["getOverview"] = Effect.fn(
    "FineSelfIterationService.getOverview",
  )(function* () {
    const cfg = yield* readConfig();
    const state = yield* lock.withPermit(syncInFlightThreads());
    return yield* buildOverviewFrom(cfg, state);
  });

  const updateConfig: FineSelfIterationService["Service"]["updateConfig"] = Effect.fn(
    "FineSelfIterationService.updateConfig",
  )(function* (input) {
    if (
      input.dailyTime !== undefined &&
      input.dailyTime.trim() !== "" &&
      !DAILY_TIME_PATTERN.test(input.dailyTime.trim())
    ) {
      return yield* new FineSelfIterationValidationError({
        field: "dailyTime",
        detail: "定时时间格式需为 HH:mm（例如 09:30），或留空按间隔轮询。",
      });
    }
    return yield* lock.withPermit(
      Effect.gen(function* () {
        const current = yield* readConfig();
        const next: StoredConfig = {
          version: 1,
          enabled: input.enabled ?? current.enabled,
          intervalHours: clampInt(
            input.intervalHours,
            current.intervalHours,
            MIN_INTERVAL_HOURS,
            MAX_INTERVAL_HOURS,
          ),
          dailyTime:
            input.dailyTime !== undefined
              ? normalizeDailyTime(input.dailyTime, current.dailyTime)
              : current.dailyTime,
          lookbackDays: clampInt(
            input.lookbackDays,
            current.lookbackDays,
            MIN_LOOKBACK_DAYS,
            MAX_LOOKBACK_DAYS,
          ),
          targetProjectId:
            input.targetProjectId !== undefined ? input.targetProjectId : current.targetProjectId,
          analysisModelSelection:
            input.analysisModelSelection !== undefined
              ? input.analysisModelSelection
              : current.analysisModelSelection,
          devModelSelection:
            input.devModelSelection !== undefined
              ? input.devModelSelection
              : current.devModelSelection,
        };
        yield* writeConfig(next);
        let state = yield* readState();
        const scheduleChanged =
          next.enabled !== current.enabled ||
          next.dailyTime !== current.dailyTime ||
          next.intervalHours !== current.intervalHours;
        if (scheduleChanged && state.lastScanAt === null) {
          state = { ...state, scheduleBaselineAt: yield* currentNowIso() };
          yield* writeState(state);
        }
        return yield* buildOverviewFrom(next, state);
      }),
    );
  });

  const scanNow: FineSelfIterationService["Service"]["scanNow"] = Effect.fn(
    "FineSelfIterationService.scanNow",
  )(function* (input, trigger = "manual") {
    const force = input?.force ?? trigger === "manual";
    return yield* lock.withPermit(
      Effect.gen(function* () {
        const cfg = yield* readConfig();
        const state = yield* syncInFlightThreads();
        const nowIso = yield* currentNowIso();

        if (state.recentScans.some((scan) => scan.status === "running")) {
          return {
            started: false,
            skippedReason: "已有历史会话分析正在进行中。",
            scanRun: state.recentScans.find((scan) => scan.status === "running") ?? null,
            overview: yield* buildOverviewFrom(cfg, state),
          } satisfies FineSelfIterationScanResult;
        }

        const { digests, nextWatermarks } = yield* collectHistoryDigests(cfg, state, force);
        const scanId = `scan-${(yield* randomUuidV4).slice(0, 10)}`;

        if (digests.length === 0) {
          const skippedRun: FineSelfIterationScanRun = {
            id: scanId,
            trigger,
            status: "skipped",
            startedAt: nowIso,
            completedAt: nowIso,
            scannedThreads: 0,
            newProposalsCount: 0,
            analysisThreadId: null,
            summary: force
              ? `近 ${cfg.lookbackDays} 天内暂无可分析的历史会话。`
              : "自上次扫描以来暂无新的历史会话变更。",
            error: null,
          };
          const nextState: StoredState = {
            ...state,
            recentScans: [skippedRun, ...state.recentScans],
            scannedThreadWatermarks: nextWatermarks,
            lastScanAt: nowIso,
            lastError: null,
          };
          yield* writeState(nextState);
          return {
            started: false,
            skippedReason: skippedRun.summary,
            scanRun: skippedRun,
            overview: yield* buildOverviewFrom(cfg, nextState),
          } satisfies FineSelfIterationScanResult;
        }

        if (Option.isNone(threadLaunchOpt)) {
          return yield* new FineSelfIterationOperationError({
            operation: "scanNow",
            detail: "ThreadLaunchService 未就绪，无法启动历史会话分析。",
          });
        }

        const availableProjects = yield* listAvailableProjects();
        const targetProject = resolveTargetProject(cfg, availableProjects);
        if (!targetProject) {
          return yield* new FineSelfIterationOperationError({
            operation: "scanNow",
            detail: "未找到可用项目，请先在 FineCode 中打开至少一个项目。",
          });
        }

        const modelSelection = yield* resolveModelSelection(cfg.analysisModelSelection);
        const prompt = buildAnalysisPrompt({
          scanRunId: scanId,
          lookbackDays: cfg.lookbackDays,
          digests,
          existingProposals: state.proposals,
        });
        const dateLabel = nowIso.slice(0, 10);
        const launched = yield* threadLaunchOpt.value
          .launch({
            commandId: CommandId.make(`self-iter-scan:${scanId}`),
            projectId: ProjectId.make(targetProject.id),
            title: `${SELF_ITERATION_TITLE_PREFIX}·历史归纳] ${dateLabel}`,
            titleRenamed: true,
            modelSelection,
            runtimeMode: "approval-required",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            initialMessage: {
              messageId: MessageId.make(`self-iter-scan-msg:${scanId}`),
              text: prompt,
              attachments: [],
            },
            createdBy: "system",
            creationSource: "server",
          })
          .pipe(Effect.mapError((cause) => toOperationError("launchAnalysisThread", cause)));

        const runningScan: FineSelfIterationScanRun = {
          id: scanId,
          trigger,
          status: "running",
          startedAt: nowIso,
          completedAt: null,
          scannedThreads: digests.length,
          newProposalsCount: 0,
          analysisThreadId: launched.threadId,
          summary: `正在分析近 ${cfg.lookbackDays} 天的 ${digests.length} 个历史会话…`,
          error: null,
        };
        const nextState: StoredState = {
          ...state,
          recentScans: [runningScan, ...state.recentScans],
          scannedThreadWatermarks: nextWatermarks,
          selfIterationThreadIds: [...state.selfIterationThreadIds, launched.threadId],
          lastScanAt: nowIso,
          lastError: null,
        };
        yield* writeState(nextState);
        return {
          started: true,
          skippedReason: null,
          scanRun: runningScan,
          overview: yield* buildOverviewFrom(cfg, nextState),
        } satisfies FineSelfIterationScanResult;
      }),
    );
  });

  const approveProposal: FineSelfIterationService["Service"]["approveProposal"] = Effect.fn(
    "FineSelfIterationService.approveProposal",
  )(function* (input) {
    return yield* lock.withPermit(
      Effect.gen(function* () {
        const cfg = yield* readConfig();
        const state = yield* readState();
        const existing = state.proposals.find((p) => p.id === input.proposalId);
        if (!existing) {
          return yield* new FineSelfIterationValidationError({
            field: "proposalId",
            detail: `未找到提案 ${input.proposalId}`,
          });
        }
        if (existing.status === "developing") {
          return yield* new FineSelfIterationValidationError({
            field: "proposalId",
            detail: "该提案已在自我开发中。",
          });
        }
        if (Option.isNone(threadLaunchOpt)) {
          return yield* new FineSelfIterationOperationError({
            operation: "approveProposal",
            detail: "ThreadLaunchService 未就绪，无法启动自我开发会话。",
          });
        }

        const availableProjects = yield* listAvailableProjects();
        const targetProject = resolveTargetProject(cfg, availableProjects);
        if (!targetProject) {
          return yield* new FineSelfIterationOperationError({
            operation: "approveProposal",
            detail: "未找到 FineCode 源码项目，请先在配置中指定自我开发目标项目。",
          });
        }

        const modelSelection = yield* resolveModelSelection(cfg.devModelSelection);
        const nowIso = yield* currentNowIso();
        const updatedDraft: FineSelfIterationProposal = {
          ...existing,
          kind: input.kind ?? existing.kind,
          userNotes:
            input.userNotes !== undefined ? input.userNotes.trim() || null : existing.userNotes,
        };
        const launchKey = (yield* randomUuidV4).slice(0, 8);
        const prompt = buildSelfDevPrompt({
          proposal: updatedDraft,
          targetWorkspaceRoot: targetProject.workspaceRoot,
        });

        const launched = yield* threadLaunchOpt.value
          .launch({
            commandId: CommandId.make(`self-iter-dev:${existing.id}:${launchKey}`),
            projectId: ProjectId.make(targetProject.id),
            title: `${SELF_ITERATION_TITLE_PREFIX}·开发] ${updatedDraft.title}`,
            titleRenamed: true,
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            initialMessage: {
              messageId: MessageId.make(`self-iter-dev-msg:${existing.id}:${launchKey}`),
              text: prompt,
              attachments: [],
            },
            createdBy: "system",
            creationSource: "server",
          })
          .pipe(Effect.mapError((cause) => toOperationError("launchDevThread", cause)));

        const developingProposal: FineSelfIterationProposal = {
          ...updatedDraft,
          status: "developing",
          devThreadId: launched.threadId,
          devStartedAt: nowIso,
          devCompletedAt: null,
          devSummary: null,
          devError: null,
          isUnread: false,
          updatedAt: nowIso,
        };
        const nextState: StoredState = {
          ...state,
          proposals: state.proposals.map((p) => (p.id === existing.id ? developingProposal : p)),
          selfIterationThreadIds: [...state.selfIterationThreadIds, launched.threadId],
        };
        yield* writeState(nextState);
        return {
          proposal: developingProposal,
          devThreadId: launched.threadId,
          overview: yield* buildOverviewFrom(cfg, nextState),
        } satisfies FineSelfIterationApproveResult;
      }),
    );
  });

  const updateProposalStatus: FineSelfIterationService["Service"]["updateProposalStatus"] =
    Effect.fn("FineSelfIterationService.updateProposalStatus")(function* (input) {
      return yield* lock.withPermit(
        Effect.gen(function* () {
          const cfg = yield* readConfig();
          const state = yield* readState();
          const existing = state.proposals.find((p) => p.id === input.proposalId);
          if (!existing) {
            return yield* new FineSelfIterationValidationError({
              field: "proposalId",
              detail: `未找到提案 ${input.proposalId}`,
            });
          }
          const nowIso = yield* currentNowIso();
          const nextProposal: FineSelfIterationProposal = {
            ...existing,
            status: input.status,
            ...(input.devSummary !== undefined ? { devSummary: input.devSummary } : {}),
            ...(input.devError !== undefined ? { devError: input.devError } : {}),
            ...(input.status === "ready" || input.status === "failed"
              ? { devCompletedAt: nowIso }
              : {}),
            isUnread: input.status === "ready" || input.status === "failed",
            updatedAt: nowIso,
          };
          const nextState: StoredState = {
            ...state,
            proposals: state.proposals.map((p) => (p.id === existing.id ? nextProposal : p)),
          };
          yield* writeState(nextState);
          return yield* buildOverviewFrom(cfg, nextState);
        }),
      );
    });

  const deleteProposal: FineSelfIterationService["Service"]["deleteProposal"] = Effect.fn(
    "FineSelfIterationService.deleteProposal",
  )(function* (input) {
    return yield* lock.withPermit(
      Effect.gen(function* () {
        const cfg = yield* readConfig();
        const state = yield* readState();
        const nextState: StoredState = {
          ...state,
          proposals: state.proposals.filter((p) => p.id !== input.proposalId),
        };
        yield* writeState(nextState);
        return yield* buildOverviewFrom(cfg, nextState);
      }),
    );
  });

  const markRead: FineSelfIterationService["Service"]["markRead"] = Effect.fn(
    "FineSelfIterationService.markRead",
  )(function* (input) {
    return yield* lock.withPermit(
      Effect.gen(function* () {
        const cfg = yield* readConfig();
        const state = yield* readState();
        const targetSet =
          input.proposalIds && input.proposalIds.length > 0 ? new Set(input.proposalIds) : null;
        const markAll = input.all === true || targetSet === null;
        const nextState: StoredState = {
          ...state,
          proposals: state.proposals.map((p) =>
            markAll || targetSet?.has(p.id) ? { ...p, isUnread: false } : p,
          ),
        };
        yield* writeState(nextState);
        return yield* buildOverviewFrom(cfg, nextState);
      }),
    );
  });

  const recordProposals: FineSelfIterationService["Service"]["recordProposals"] = Effect.fn(
    "FineSelfIterationService.recordProposals",
  )(function* (input) {
    return yield* lock.withPermit(
      Effect.gen(function* () {
        const state = yield* readState();
        const nowIso = yield* currentNowIso();
        const merged = yield* mergeDraftProposals(state, input.proposals, nowIso);
        const summaryText =
          input.summary?.trim() ||
          (merged.added.length > 0
            ? `发现 ${merged.added.length} 条可迭代工作流提案。`
            : "本次分析未发现需要新增的工作流提案。");

        const targetScanId =
          input.scanRunId ?? state.recentScans.find((scan) => scan.status === "running")?.id;
        const nextScans = state.recentScans.map((scan) =>
          scan.id === targetScanId
            ? {
                ...scan,
                status: "succeeded" as const,
                completedAt: nowIso,
                newProposalsCount: scan.newProposalsCount + merged.added.length,
                summary: summaryText,
                error: null,
              }
            : scan,
        );
        const nextState: StoredState = {
          ...state,
          proposals: merged.proposals,
          recentScans: nextScans,
          lastError: null,
        };
        yield* writeState(nextState);
        return {
          recordedCount: merged.added.length,
          skippedDuplicateCount: merged.skippedDuplicateCount,
          proposals: merged.added,
        } satisfies FineSelfIterationRecordProposalsResult;
      }),
    );
  });

  const completeDev: FineSelfIterationService["Service"]["completeDev"] = Effect.fn(
    "FineSelfIterationService.completeDev",
  )(function* (input) {
    return yield* updateProposalStatus({
      proposalId: input.proposalId,
      status: input.status,
      devSummary: input.summary,
      devError: input.error ?? null,
    });
  });

  const tickPoller: FineSelfIterationService["Service"]["tickPoller"] = Effect.fn(
    "FineSelfIterationService.tickPoller",
  )(function* () {
    yield* lock
      .withPermit(syncInFlightThreads())
      .pipe(
        Effect.catch((error) =>
          Effect.logWarning("FineSelfIterationService sync failed", { detail: error.detail }),
        ),
      );

    const cfg = yield* readConfig().pipe(Effect.orElseSucceed(() => DEFAULT_CONFIG));
    if (!cfg.enabled) return;
    let state = yield* readState().pipe(Effect.orElseSucceed(() => EMPTY_STATE));
    if (state.recentScans.some((scan) => scan.status === "running")) return;

    const nowMs = yield* currentNowMs();
    if (state.lastScanAt === null && state.scheduleBaselineAt === null) {
      const baselineIso = formatEpochIso(nowMs);
      state = { ...state, scheduleBaselineAt: baselineIso };
      yield* writeState(state).pipe(Effect.ignore);
    }
    const nextScanAtIso = computeNextScanAt(cfg, state.lastScanAt, nowMs, state.scheduleBaselineAt);
    if (!nextScanAtIso) return;
    const dueMs = Date.parse(nextScanAtIso);
    if (!Number.isFinite(dueMs) || nowMs < dueMs) return;

    yield* scanNow({ force: false }, "scheduled").pipe(
      Effect.asVoid,
      Effect.catch((error) =>
        Effect.gen(function* () {
          const detail = "detail" in error ? error.detail : String(error);
          yield* Effect.logWarning("FineSelfIterationService scheduled scan failed", { detail });
          const current = yield* readState().pipe(Effect.orElseSucceed(() => EMPTY_STATE));
          const nowIso = yield* currentNowIso();
          yield* writeState({
            ...current,
            lastScanAt: nowIso,
            lastError: detail,
          }).pipe(Effect.ignore);
        }),
      ),
    );
  });

  return FineSelfIterationService.of({
    getOverview,
    updateConfig,
    scanNow,
    approveProposal,
    updateProposalStatus,
    deleteProposal,
    markRead,
    recordProposals,
    completeDev,
    tickPoller,
  });
});

export const layer = Layer.effect(FineSelfIterationService, make());

export const startFineSelfIterationPoller = Effect.gen(function* () {
  const service = yield* FineSelfIterationService;
  yield* Effect.forkScoped(
    Effect.sleep(Duration.seconds(15)).pipe(
      Effect.andThen(
        service
          .tickPoller()
          .pipe(Effect.repeat(Schedule.spaced(Duration.seconds(POLLER_TICK_SECONDS)))),
      ),
      Effect.ignore,
    ),
  );
});
