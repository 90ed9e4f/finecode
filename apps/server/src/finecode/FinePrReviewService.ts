import {
  CommandId,
  MessageId,
  type FinePrReviewAccount,
  type FinePrReviewAccountUpsertInput,
  type FinePrReviewInspectInput,
  type FinePrReviewInspectResult,
  type FinePrReviewProcessedRecord,
  type FinePrReviewReplyInput,
  type FinePrReviewReplyResult,
  type FinePrReviewScannerCommentInfo,
  type FinePrReviewSeedInput,
  type FinePrReviewStatusResult,
  type FinePrReviewWatchRule,
  type FinePrReviewWatchRuleUpsertInput,
  type ProjectId,
  type PullRequestComment,
  type ThreadId,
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
import * as OrchestratorV2 from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStoreV2 from "../orchestration-v2/ProjectionStore.ts";
import { forkParked } from "../serverActivation.ts";
import {
  createFineBitbucketClient,
  type FineBitbucketClient,
  type FineBitbucketCommentNode,
  type FineBitbucketConnectionAuth,
  normalizeBitbucketBaseUrl,
  parseBitbucketDcPullRequestUrl,
} from "./FineBitbucketClient.ts";
import {
  buildPrReviewDedupeKey,
  buildScannerReviewWakePrompt,
  commitShasMatch,
  downloadScannerReport,
  ensureReplyMarker,
  extractReplyMarkerCommitSha,
  isFineCodeReviewReply,
  isScannerReviewComment,
  matchesBranchPatterns,
  normalizeCommitSha,
  parseScannerComment,
  sanitizeSignedUrlsInText,
  shortCommitSha,
  wrapUntrustedScannerReport,
  type DownloadedScannerReport,
} from "./finePrReviewParser.ts";

const MIN_POLL_INTERVAL_SECONDS = 30;
const MAX_POLL_INTERVAL_SECONDS = 3600;
const DEFAULT_POLL_INTERVAL_SECONDS = 90;
const POLLER_TICK_INTERVAL = Duration.seconds(30);
const MAX_PROCESSED_RECORDS = 500;
const MAX_SELF_REPLY_IDS = 1_000;
const JsonUnknownSchema = Schema.fromJsonString(Schema.Unknown);
const decodeJsonUnknown = Schema.decodeUnknownEffect(JsonUnknownSchema);
const encodeJsonUnknown = Schema.encodeUnknownEffect(JsonUnknownSchema);
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

interface StoredAccount {
  readonly id: string;
  readonly name: string;
  readonly baseUrl: string;
  readonly authType: "bearer" | "basic" | "cookie";
  readonly username: string;
  readonly viewerUsername: string | null;
  readonly status: FinePrReviewAccount["status"];
  readonly lastError: string | null;
  readonly lastCheckedAt: string | null;
}

interface StoredConfig {
  readonly version: 1;
  readonly autoWatchCreatedPrs: boolean;
  readonly pollIntervalSeconds: number;
  readonly accounts: ReadonlyArray<StoredAccount>;
  readonly watchRules: ReadonlyArray<FinePrReviewWatchRule>;
}

interface StoredState {
  readonly version: 1;
  readonly processedRecords: ReadonlyArray<FinePrReviewProcessedRecord>;
  readonly selfReplyCommentIds: ReadonlyArray<string>;
  readonly lastPollAt: string | null;
  readonly lastError: string | null;
  readonly lastRulePollMs: Readonly<Record<string, number>>;
}

const EMPTY_CONFIG: StoredConfig = {
  version: 1,
  autoWatchCreatedPrs: true,
  pollIntervalSeconds: DEFAULT_POLL_INTERVAL_SECONDS,
  accounts: [],
  watchRules: [],
};

const EMPTY_STATE: StoredState = {
  version: 1,
  processedRecords: [],
  selfReplyCommentIds: [],
  lastPollAt: null,
  lastError: null,
  lastRulePollMs: {},
};

export class FinePrReviewValidationError extends Schema.TaggedError<FinePrReviewValidationError>()(
  "FinePrReviewValidationError",
  {
    field: Schema.String,
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}

export class FinePrReviewOperationError extends Schema.TaggedError<FinePrReviewOperationError>()(
  "FinePrReviewOperationError",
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

export type FinePrReviewServiceError = FinePrReviewValidationError | FinePrReviewOperationError;

export interface EvaluateWatchScannerResult {
  readonly handled: boolean;
  readonly skippedDuplicate: boolean;
  readonly wakeText?: string;
  readonly summary?: string;
}

export interface FinePrReviewPollResult {
  readonly checkedRules: number;
  readonly inspectedPullRequests: number;
  readonly dispatchedScans: number;
  readonly skippedDuplicates: number;
  readonly errors: ReadonlyArray<string>;
}

export interface FinePrReviewServiceOptions {
  readonly fetchFn?: typeof fetch;
  readonly createClient?: (auth: FineBitbucketConnectionAuth) => FineBitbucketClient;
  readonly allowPrivateReportHosts?: boolean;
  readonly onDispatchWake?: (input: {
    readonly threadId: ThreadId;
    readonly text: string;
    readonly summary: string;
  }) => Effect.Effect<void, Error>;
}

function secretKeyForAccount(accountId: string): string {
  return `finecode-pr-review-secret-${Buffer.from(accountId, "utf8").toString("base64url")}`;
}

function normalizeRepositorySlug(projectKey: string, repoSlug: string): string {
  return `${projectKey.trim().toLowerCase()}/${repoSlug.trim().toLowerCase()}`;
}

function hostOfBaseUrl(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return baseUrl.trim().toLowerCase();
  }
}

function clampPollInterval(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_POLL_INTERVAL_SECONDS;
  }
  return Math.max(
    MIN_POLL_INTERVAL_SECONDS,
    Math.min(MAX_POLL_INTERVAL_SECONDS, Math.round(value)),
  );
}

function flattenReplies(node: FineBitbucketCommentNode): ReadonlyArray<FineBitbucketCommentNode> {
  const result: Array<FineBitbucketCommentNode> = [];
  const visit = (children: ReadonlyArray<FineBitbucketCommentNode>) => {
    for (const child of children) {
      result.push(child);
      if (child.replies.length > 0) visit(child.replies);
    }
  };
  visit(node.replies);
  return result;
}

function findLatestScannerCommentTree(
  trees: ReadonlyArray<FineBitbucketCommentNode>,
): FineBitbucketCommentNode | null {
  const matches = trees.filter((node) => isScannerReviewComment(node.text));
  if (matches.length === 0) return null;
  return matches.reduce((latest, candidate) => {
    const latestTs = Math.max(latest.updatedDateMs, latest.createdDateMs);
    const candidateTs = Math.max(candidate.updatedDateMs, candidate.createdDateMs);
    if (candidateTs !== latestTs) return candidateTs > latestTs ? candidate : latest;
    if (candidate.version !== latest.version)
      return candidate.version > latest.version ? candidate : latest;
    return Number(candidate.id) > Number(latest.id) ? candidate : latest;
  });
}

function findMatchingProcessedRecord(
  records: ReadonlyArray<FinePrReviewProcessedRecord>,
  input: {
    readonly host: string;
    readonly repository: string;
    readonly prNumber: number;
    readonly commitSha: string;
    readonly reportSha256: string | null;
    readonly commentId: string | null;
    readonly commentVersion: number | null;
  },
): FinePrReviewProcessedRecord | null {
  const host = input.host.toLowerCase();
  const repo = input.repository.toLowerCase();
  for (const record of records) {
    if (
      record.host.toLowerCase() !== host ||
      record.repository.toLowerCase() !== repo ||
      record.prNumber !== input.prNumber
    ) {
      continue;
    }
    if (!commitShasMatch(record.commitSha, input.commitSha)) continue;

    // A seeded or replied record for this commit SHA always deduplicates the same commit scan,
    // unless a brand-new report SHA differs from a previously recorded report SHA.
    if (record.status === "seeded" || record.status === "replied") {
      if (
        record.reportSha256 !== null &&
        input.reportSha256 !== null &&
        record.reportSha256 !== input.reportSha256
      ) {
        continue;
      }
      return record;
    }

    // Dispatched or fixed record: deduplicate if same report SHA or same comment revision.
    if (
      record.reportSha256 !== null &&
      input.reportSha256 !== null &&
      record.reportSha256 === input.reportSha256
    ) {
      return record;
    }
    if (
      record.commentId !== null &&
      input.commentId !== null &&
      record.commentId === input.commentId &&
      record.commentVersion !== null &&
      input.commentVersion !== null &&
      record.commentVersion === input.commentVersion
    ) {
      return record;
    }
    if (record.reportSha256 === null && input.reportSha256 === null) {
      return record;
    }
  }
  return null;
}

function hasExistingLiveReplyForCommit(
  replies: ReadonlyArray<FineBitbucketCommentNode>,
  input: {
    readonly commitSha: string;
    readonly viewer: string | null;
    readonly selfReplyCommentIds: ReadonlySet<string>;
    readonly matchingCommitReplyIds: ReadonlySet<string>;
    readonly otherCommitReplyIds: ReadonlySet<string>;
  },
): FineBitbucketCommentNode | null {
  const shortSha = shortCommitSha(input.commitSha);
  for (const reply of replies) {
    if (input.matchingCommitReplyIds.has(reply.id)) return reply;
    if (input.otherCommitReplyIds.has(reply.id)) continue;
    const markerSha = extractReplyMarkerCommitSha(reply.text);
    if (markerSha !== null) {
      if (commitShasMatch(markerSha, input.commitSha)) return reply;
      continue;
    }
    const authoredByViewer =
      input.viewer !== null &&
      reply.author !== null &&
      reply.author.toLowerCase() === input.viewer.toLowerCase();
    if (
      (authoredByViewer || input.selfReplyCommentIds.has(reply.id)) &&
      reply.text.toLowerCase().includes(shortSha.slice(0, 7))
    ) {
      return reply;
    }
  }
  return null;
}

const isFinePrReviewOperationError = Schema.is(FinePrReviewOperationError);

function toOperationError(operation: string, cause: unknown): FinePrReviewOperationError {
  if (isFinePrReviewOperationError(cause)) return cause;
  const message = cause instanceof Error ? cause.message : String(cause);
  return new FinePrReviewOperationError({
    operation,
    detail: sanitizeSignedUrlsInText(message),
    cause,
  });
}

export class FinePrReviewService extends Context.Service<
  FinePrReviewService,
  {
    readonly getStatus: (input?: {
      readonly pollNow?: boolean;
    }) => Effect.Effect<FinePrReviewStatusResult, FinePrReviewServiceError>;
    readonly upsertAccount: (
      input: FinePrReviewAccountUpsertInput,
    ) => Effect.Effect<FinePrReviewStatusResult, FinePrReviewServiceError>;
    readonly upsertWatchRule: (
      input: FinePrReviewWatchRuleUpsertInput,
    ) => Effect.Effect<FinePrReviewStatusResult, FinePrReviewServiceError>;
    readonly seedProcessedScan: (
      input: FinePrReviewSeedInput,
    ) => Effect.Effect<FinePrReviewStatusResult, FinePrReviewServiceError>;
    readonly inspectPullRequest: (
      input: FinePrReviewInspectInput,
    ) => Effect.Effect<FinePrReviewInspectResult, FinePrReviewServiceError>;
    readonly replyToScannerComment: (
      input: FinePrReviewReplyInput,
    ) => Effect.Effect<FinePrReviewReplyResult, FinePrReviewServiceError>;
    readonly registerCreatedPullRequest: (input: {
      readonly url: string;
      readonly host: string;
      readonly repository: string;
      readonly number: number;
      readonly sourceBranch?: string | undefined;
      readonly targetBranch?: string | undefined;
      readonly projectId?: ProjectId | undefined;
      readonly threadId?: ThreadId | undefined;
    }) => Effect.Effect<void, never>;
    readonly evaluateWatchRemarks: (input: {
      readonly host: string;
      readonly repository: string;
      readonly prNumber: number;
      readonly prUrl: string;
      readonly sourceBranch: string;
      readonly targetBranch: string;
      readonly headSha: string | null;
      readonly threadId: ThreadId;
      readonly remarks: ReadonlyArray<PullRequestComment>;
    }) => Effect.Effect<EvaluateWatchScannerResult, never>;
    readonly pollNow: (input?: {
      readonly force?: boolean;
    }) => Effect.Effect<FinePrReviewPollResult, FinePrReviewServiceError>;
  }
>()("t3/finecode/FinePrReviewService") {}

export const makeFinePrReviewService = Effect.fn("FinePrReviewService.make")(function* (
  options?: FinePrReviewServiceOptions,
) {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const random = yield* SecureRandom.SecureRandom;
  const orchestratorOpt = yield* Effect.serviceOption(OrchestratorV2.OrchestratorV2);
  const projectionsOpt = yield* Effect.serviceOption(ProjectionStoreV2.ProjectionStoreV2);
  const lock = yield* Semaphore.make(1);

  const finecodeDir = path.join(config.baseDir, "finecode");
  const configFilePath = path.join(finecodeDir, "pr-review-config.json");
  const stateFilePath = path.join(finecodeDir, "pr-review-state.json");
  const fetchFn = options?.fetchFn ?? fetch;
  const clientFactory =
    options?.createClient ??
    ((auth: FineBitbucketConnectionAuth) => createFineBitbucketClient(auth, fetchFn));

  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const readConfig = Effect.fn("FinePrReviewService.readConfig")(function* (): Effect.fn.Return<
    StoredConfig,
    FinePrReviewOperationError
  > {
    const exists = yield* fs.exists(configFilePath).pipe(Effect.orElseSucceed(() => false));
    if (!exists) return EMPTY_CONFIG;
    const raw = yield* fs
      .readFileString(configFilePath)
      .pipe(Effect.mapError((cause) => toOperationError("readConfig", cause)));
    const decoded = yield* decodeJsonUnknown(raw).pipe(Effect.orElseSucceed(() => null));
    if (!decoded || typeof decoded !== "object") return EMPTY_CONFIG;
    const parsed = decoded as Partial<StoredConfig>;
    return {
      version: 1,
      autoWatchCreatedPrs: parsed.autoWatchCreatedPrs !== false,
      pollIntervalSeconds: clampPollInterval(parsed.pollIntervalSeconds),
      accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
      watchRules: Array.isArray(parsed.watchRules) ? parsed.watchRules : [],
    };
  });

  const writeConfig = Effect.fn("FinePrReviewService.writeConfig")(
    function* (next: StoredConfig) {
      yield* fs.makeDirectory(finecodeDir, { recursive: true });
      const encoded = yield* encodeJsonUnknown(next);
      yield* fs.writeFileString(configFilePath, encoded);
    },
    Effect.mapError((cause) => toOperationError("writeConfig", cause)),
  );

  const readState = Effect.fn("FinePrReviewService.readState")(function* (): Effect.fn.Return<
    StoredState,
    FinePrReviewOperationError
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
      processedRecords: Array.isArray(parsed.processedRecords) ? parsed.processedRecords : [],
      selfReplyCommentIds: Array.isArray(parsed.selfReplyCommentIds)
        ? parsed.selfReplyCommentIds
        : [],
      lastPollAt: typeof parsed.lastPollAt === "string" ? parsed.lastPollAt : null,
      lastError: typeof parsed.lastError === "string" ? parsed.lastError : null,
      lastRulePollMs:
        parsed.lastRulePollMs && typeof parsed.lastRulePollMs === "object"
          ? parsed.lastRulePollMs
          : {},
    };
  });

  const writeState = Effect.fn("FinePrReviewService.writeState")(
    function* (next: StoredState) {
      yield* fs.makeDirectory(finecodeDir, { recursive: true });
      const trimmed: StoredState = {
        ...next,
        processedRecords: next.processedRecords.slice(-MAX_PROCESSED_RECORDS),
        selfReplyCommentIds: [...new Set(next.selfReplyCommentIds)].slice(-MAX_SELF_REPLY_IDS),
      };
      const encoded = yield* encodeJsonUnknown(trimmed);
      yield* fs.writeFileString(stateFilePath, encoded);
    },
    Effect.mapError((cause) => toOperationError("writeState", cause)),
  );

  const readAccountSecret = (accountId: string) =>
    secrets.get(secretKeyForAccount(accountId)).pipe(
      Effect.map((opt) => (Option.isSome(opt) ? textDecoder.decode(opt.value).trim() : "")),
      Effect.orElseSucceed(() => ""),
    );

  const hasAccountSecret = (accountId: string) =>
    readAccountSecret(accountId).pipe(Effect.map((secret) => secret.length > 0));

  const buildStatus = Effect.fn("FinePrReviewService.buildStatus")(function* () {
    const cfg = yield* readConfig();
    const st = yield* readState();
    const accounts = yield* Effect.forEach(cfg.accounts, (acc) =>
      hasAccountSecret(acc.id).pipe(
        Effect.map((hasSecret): FinePrReviewAccount => ({
          id: acc.id,
          name: acc.name,
          baseUrl: acc.baseUrl,
          authType: acc.authType,
          username: acc.username,
          hasSecret,
          viewerUsername: acc.viewerUsername,
          status: hasSecret ? acc.status : "not_configured",
          lastError: acc.lastError,
          lastCheckedAt: acc.lastCheckedAt,
        })),
      ),
    );
    return {
      autoWatchCreatedPrs: cfg.autoWatchCreatedPrs,
      pollIntervalSeconds: cfg.pollIntervalSeconds,
      accounts,
      watchRules: [...cfg.watchRules],
      processedRecords: [...st.processedRecords],
      selfReplyCount: st.selfReplyCommentIds.length,
      lastPollAt: st.lastPollAt,
      lastError: st.lastError,
    } satisfies FinePrReviewStatusResult;
  });

  const resolveAccountAndClient = Effect.fn("FinePrReviewService.resolveAccountAndClient")(
    function* (input: { readonly accountId?: string; readonly host?: string }) {
      const cfg = yield* readConfig();
      const targetHost = input.host?.trim().toLowerCase();
      const account =
        (input.accountId
          ? cfg.accounts.find((entry) => entry.id === input.accountId)
          : undefined) ??
        (targetHost
          ? cfg.accounts.find((entry) => hostOfBaseUrl(entry.baseUrl) === targetHost)
          : undefined) ??
        (cfg.accounts.length === 1 ? cfg.accounts[0] : undefined);
      if (!account) {
        return yield* new FinePrReviewValidationError({
          field: "accountId",
          detail: targetHost
            ? `No Bitbucket Data Center account configured for host ${targetHost}.`
            : "No Bitbucket Data Center account configured in FineCode PR Review config.",
        });
      }
      const secret = yield* readAccountSecret(account.id);
      if (!secret) {
        return yield* new FinePrReviewOperationError({
          operation: "authenticate",
          reason: "not_configured",
          detail: `Bitbucket Data Center account "${account.name}" (${account.baseUrl}) has no credentials stored yet. Configure an HTTP Access Token or Cookie in deployment config before polling or replying.`,
        });
      }
      const client = clientFactory({
        baseUrl: account.baseUrl,
        authType: account.authType,
        username: account.username,
        secret,
      });
      return { account, client };
    },
  );

  const resolvePrLocator = (input: {
    readonly url?: string;
    readonly host?: string;
    readonly projectKey?: string;
    readonly repoSlug?: string;
    readonly prNumber?: number;
  }): Effect.Effect<
    {
      readonly host: string;
      readonly projectKey: string;
      readonly repoSlug: string;
      readonly prNumber: number;
    },
    FinePrReviewValidationError
  > => {
    if (input.url) {
      const parsed = parseBitbucketDcPullRequestUrl(input.url);
      if (!parsed) {
        return Effect.fail(
          new FinePrReviewValidationError({
            field: "url",
            detail:
              "Unrecognized Bitbucket Data Center PR URL. Expected /projects/<KEY>/repos/<slug>/pull-requests/<number>.",
          }),
        );
      }
      return Effect.succeed({
        host: parsed.host,
        projectKey: parsed.projectKey,
        repoSlug: parsed.repoSlug,
        prNumber: parsed.prNumber,
      });
    }
    if (!input.projectKey?.trim() || !input.repoSlug?.trim() || !input.prNumber) {
      return Effect.fail(
        new FinePrReviewValidationError({
          field: "url",
          detail:
            "Provide either a Bitbucket Data Center PR url, or projectKey + repoSlug + prNumber.",
        }),
      );
    }
    return Effect.succeed({
      host: input.host?.trim().toLowerCase() ?? "",
      projectKey: input.projectKey.trim(),
      repoSlug: input.repoSlug.trim(),
      prNumber: input.prNumber,
    });
  };

  const upsertProcessedRecord = Effect.fn("FinePrReviewService.upsertProcessedRecord")(function* (
    record: FinePrReviewProcessedRecord,
    extraSelfReplyId?: string,
  ) {
    const st = yield* readState();
    const filtered = st.processedRecords.filter(
      (existing) => existing.dedupeKey !== record.dedupeKey,
    );
    const nextSelfReplies =
      extraSelfReplyId !== undefined
        ? [...st.selfReplyCommentIds, extraSelfReplyId]
        : st.selfReplyCommentIds;
    yield* writeState({
      ...st,
      processedRecords: [...filtered, record],
      selfReplyCommentIds: nextSelfReplies,
    });
  });

  const dispatchWakeToThread = Effect.fn("FinePrReviewService.dispatchWakeToThread")(function* (
    threadId: ThreadId,
    text: string,
    summary: string,
  ) {
    if (options?.onDispatchWake) {
      yield* options
        .onDispatchWake({ threadId, text, summary })
        .pipe(Effect.mapError((cause) => toOperationError("dispatchWake", cause)));
      return;
    }
    if (Option.isNone(orchestratorOpt)) return;
    const uuid = yield* random.uuidV4().pipe(Effect.orDie);
    yield* orchestratorOpt.value
      .dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`server:fine-pr-review:${threadId}:${uuid}`),
        threadId,
        messageId: MessageId.make(`message:fine-pr-review:${uuid}`),
        text,
        attachments: [],
        createdBy: "system",
        creationSource: "server",
        notification: {
          source: { kind: "monitor" },
          outcome: "updated",
          summary,
        },
        dispatchMode: { type: "queue_after_active" },
      })
      .pipe(Effect.mapError((cause) => toOperationError("dispatchWake", cause)));
  });

  const findLinkedThreadForPr = Effect.fn("FinePrReviewService.findLinkedThreadForPr")(function* (
    host: string,
    repository: string,
    prNumber: number,
  ): Effect.fn.Return<ThreadId | null, never> {
    if (Option.isNone(projectionsOpt)) return null;
    const threads = yield* projectionsOpt.value
      .getThreadsWithPullRequests()
      .pipe(Effect.orElseSucceed(() => []));
    const normalizedHost = host.toLowerCase();
    const normalizedRepo = repository.toLowerCase();
    for (const thread of threads) {
      const match = (thread.pullRequests ?? []).find(
        (link) =>
          link.source !== "stack-dismissed" &&
          link.host.toLowerCase() === normalizedHost &&
          link.repository.toLowerCase() === normalizedRepo &&
          link.number === prNumber,
      );
      if (match) return thread.id;
    }
    return null;
  });

  const inspectPullRequestInternal = Effect.fn("FinePrReviewService.inspectPullRequestInternal")(
    function* (input: {
      readonly account: StoredAccount;
      readonly client: FineBitbucketClient;
      readonly projectKey: string;
      readonly repoSlug: string;
      readonly prNumber: number;
      readonly downloadReport: boolean;
      readonly autoFixAndReply: boolean;
    }): Effect.fn.Return<
      FinePrReviewInspectResult & { readonly downloadedReport: DownloadedScannerReport | null },
      FinePrReviewServiceError
    > {
      const host = hostOfBaseUrl(input.account.baseUrl);
      const repository = normalizeRepositorySlug(input.projectKey, input.repoSlug);
      const [pr, trees, viewer] = yield* Effect.all(
        [
          input.client.getPullRequest({
            projectKey: input.projectKey,
            repoSlug: input.repoSlug,
            prNumber: input.prNumber,
          }),
          input.client.listPullRequestCommentTrees({
            projectKey: input.projectKey,
            repoSlug: input.repoSlug,
            prNumber: input.prNumber,
          }),
          input.client
            .probeViewer()
            .pipe(Effect.orElseSucceed(() => input.account.viewerUsername ?? null)),
        ],
        { concurrency: 3 },
      ).pipe(
        Effect.mapError(
          (err) =>
            new FinePrReviewOperationError({
              operation: "inspectPullRequest",
              reason: err.reason,
              detail: err.detail,
              cause: err,
            }),
        ),
      );

      const st = yield* readState();
      const scannerNode = findLatestScannerCommentTree(trees);
      if (!scannerNode) {
        return {
          host,
          projectKey: pr.targetProjectKey,
          repoSlug: pr.targetRepoSlug,
          repository,
          prNumber: pr.id,
          prUrl: pr.url,
          title: pr.title,
          state: pr.state,
          sourceBranch: pr.sourceBranch,
          targetBranch: pr.targetBranch,
          headSha: pr.headSha,
          viewer,
          scannerComment: null,
          dedupeStatus: "no_scanner_comment" as const,
          existingRecord: null,
          reportFormat: null,
          reportSha256: null,
          reportTruncated: false,
          reportUntrustedContent: null,
          recommendedPrompt: null,
          downloadedReport: null,
        };
      }

      const parsed = parseScannerComment(scannerNode.text);
      const replies = flattenReplies(scannerNode);
      const existingReplyIds = replies.map((reply) => reply.id);

      let downloaded: DownloadedScannerReport | null = null;
      if (input.downloadReport && (parsed.markdownUrl !== null || parsed.htmlUrl !== null)) {
        downloaded = yield* Effect.tryPromise({
          try: () =>
            downloadScannerReport(
              { markdownUrl: parsed.markdownUrl, htmlUrl: parsed.htmlUrl },
              {
                fetchFn,
                sameOriginAuthBaseUrl: input.account.baseUrl,
                sameOriginHeaders: input.client.getAuthHeaders(),
                allowPrivateHosts: options?.allowPrivateReportHosts === true,
              },
            ),
          catch: (error) => toOperationError("downloadScannerReport", error),
        });
      }

      const effectiveCommitSha =
        downloaded?.commitShaFromReport ?? parsed.commitSha ?? pr.headSha ?? null;
      const effectiveStatus = downloaded?.scanStatusFromReport ?? parsed.scanStatus;
      const effectiveSummary = downloaded?.severitySummary ?? parsed.severitySummary;

      const scannerComment: FinePrReviewScannerCommentInfo = {
        commentId: scannerNode.id,
        commentVersion: scannerNode.version,
        author: scannerNode.author,
        createdAt: scannerNode.createdAt,
        updatedAt: scannerNode.updatedAt,
        commitSha: effectiveCommitSha,
        scanStatus: effectiveStatus,
        hasMarkdownLink: parsed.markdownUrl !== null,
        hasHtmlLink: parsed.htmlUrl !== null,
        sanitizedReportUrl: downloaded?.sanitizedUrl ?? parsed.sanitizedReportUrl,
        severitySummary: effectiveSummary,
        existingReplyIds,
      };

      const isComplete =
        effectiveStatus === "complete" &&
        effectiveCommitSha !== null &&
        (parsed.markdownUrl !== null || parsed.htmlUrl !== null);

      if (!isComplete) {
        return {
          host,
          projectKey: pr.targetProjectKey,
          repoSlug: pr.targetRepoSlug,
          repository,
          prNumber: pr.id,
          prUrl: pr.url,
          title: pr.title,
          state: pr.state,
          sourceBranch: pr.sourceBranch,
          targetBranch: pr.targetBranch,
          headSha: pr.headSha,
          viewer,
          scannerComment,
          dedupeStatus: "scan_incomplete" as const,
          existingRecord: null,
          reportFormat: downloaded?.format ?? null,
          reportSha256: downloaded?.reportSha256 ?? null,
          reportTruncated: downloaded?.truncated ?? false,
          reportUntrustedContent: downloaded
            ? wrapUntrustedScannerReport(downloaded.content)
            : null,
          recommendedPrompt: null,
          downloadedReport: downloaded,
        };
      }

      const matchingCommitReplyIds = new Set<string>();
      const otherCommitReplyIds = new Set<string>();
      for (const record of st.processedRecords) {
        if (
          record.host.toLowerCase() !== host ||
          record.repository.toLowerCase() !== repository ||
          record.prNumber !== pr.id ||
          record.replyCommentId === null
        ) {
          continue;
        }
        if (commitShasMatch(record.commitSha, effectiveCommitSha)) {
          matchingCommitReplyIds.add(record.replyCommentId);
        } else {
          otherCommitReplyIds.add(record.replyCommentId);
        }
      }
      const selfReplySet = new Set(st.selfReplyCommentIds);

      const matchedRecord = findMatchingProcessedRecord(st.processedRecords, {
        host,
        repository,
        prNumber: pr.id,
        commitSha: effectiveCommitSha,
        reportSha256: downloaded?.reportSha256 ?? null,
        commentId: scannerNode.id,
        commentVersion: scannerNode.version,
      });

      const liveReply =
        matchedRecord !== null
          ? null
          : hasExistingLiveReplyForCommit(replies, {
              commitSha: effectiveCommitSha,
              viewer,
              selfReplyCommentIds: selfReplySet,
              matchingCommitReplyIds,
              otherCommitReplyIds,
            });

      const alreadyProcessed = matchedRecord !== null || liveReply !== null;
      const syntheticLiveRecord: FinePrReviewProcessedRecord | null =
        matchedRecord ??
        (liveReply
          ? {
              dedupeKey: buildPrReviewDedupeKey({
                host,
                repository,
                prNumber: pr.id,
                commitSha: effectiveCommitSha,
                reportFingerprint: downloaded?.reportSha256 ?? parsed.bodyHash,
              }),
              host,
              repository,
              prNumber: pr.id,
              commitSha: effectiveCommitSha,
              commentId: scannerNode.id,
              commentVersion: scannerNode.version,
              commentUpdatedAt: scannerNode.updatedAt,
              reportSha256: downloaded?.reportSha256 ?? null,
              status: "replied",
              replyCommentId: liveReply.id,
              fixCommitSha: null,
              threadId: null,
              updatedAt: liveReply.updatedAt,
            }
          : null);

      const recommendedPrompt = alreadyProcessed
        ? null
        : buildScannerReviewWakePrompt({
            prUrl: pr.url,
            prNumber: pr.id,
            repository,
            sourceBranch: pr.sourceBranch,
            targetBranch: pr.targetBranch,
            commitSha: effectiveCommitSha,
            scannerCommentId: scannerNode.id,
            scannerCommentVersion: scannerNode.version,
            reportFormat: downloaded?.format ?? null,
            reportSha256: downloaded?.reportSha256 ?? null,
            reportContent: downloaded?.content ?? null,
            autoFixAndReply: input.autoFixAndReply,
          });

      return {
        host,
        projectKey: pr.targetProjectKey,
        repoSlug: pr.targetRepoSlug,
        repository,
        prNumber: pr.id,
        prUrl: pr.url,
        title: pr.title,
        state: pr.state,
        sourceBranch: pr.sourceBranch,
        targetBranch: pr.targetBranch,
        headSha: pr.headSha,
        viewer,
        scannerComment,
        dedupeStatus: alreadyProcessed ? ("already_processed" as const) : ("new" as const),
        existingRecord: syntheticLiveRecord,
        reportFormat: downloaded?.format ?? null,
        reportSha256: downloaded?.reportSha256 ?? null,
        reportTruncated: downloaded?.truncated ?? false,
        reportUntrustedContent: downloaded ? wrapUntrustedScannerReport(downloaded.content) : null,
        recommendedPrompt,
        downloadedReport: downloaded,
      };
    },
  );

  const inspectPullRequest: FinePrReviewService["Service"]["inspectPullRequest"] = Effect.fn(
    "FinePrReviewService.inspectPullRequest",
  )(function* (input) {
    const locator = yield* resolvePrLocator(input);
    const { account, client } = yield* resolveAccountAndClient({
      ...(input.accountId ? { accountId: input.accountId } : {}),
      ...(locator.host ? { host: locator.host } : {}),
    });
    const inspected = yield* inspectPullRequestInternal({
      account,
      client,
      projectKey: locator.projectKey,
      repoSlug: locator.repoSlug,
      prNumber: locator.prNumber,
      downloadReport: input.downloadReport !== false,
      autoFixAndReply: true,
    });
    const { downloadedReport: _ignored, ...result } = inspected;
    return result;
  });

  const replyToScannerComment: FinePrReviewService["Service"]["replyToScannerComment"] = Effect.fn(
    "FinePrReviewService.replyToScannerComment",
  )(function* (input) {
    return yield* lock.withPermit(
      Effect.gen(function* () {
        const locator = yield* resolvePrLocator(input);
        const normalizedSha = normalizeCommitSha(input.commitSha);
        if (!normalizedSha) {
          return yield* new FinePrReviewValidationError({
            field: "commitSha",
            detail: "commitSha must be a 7-40 character hexadecimal Git commit hash.",
          });
        }
        const { account, client } = yield* resolveAccountAndClient({
          ...(input.accountId ? { accountId: input.accountId } : {}),
          ...(locator.host ? { host: locator.host } : {}),
        });
        const host = hostOfBaseUrl(account.baseUrl);
        const repository = normalizeRepositorySlug(locator.projectKey, locator.repoSlug);
        const dedupeKey = buildPrReviewDedupeKey({
          host,
          repository,
          prNumber: locator.prNumber,
          commitSha: normalizedSha,
          reportFingerprint: input.reportSha256 ?? null,
        });

        const [trees, viewer, st] = yield* Effect.all(
          [
            client.listPullRequestCommentTrees({
              projectKey: locator.projectKey,
              repoSlug: locator.repoSlug,
              prNumber: locator.prNumber,
            }),
            client.probeViewer().pipe(Effect.orElseSucceed(() => account.viewerUsername ?? null)),
            readState(),
          ],
          { concurrency: 3 },
        ).pipe(
          Effect.mapError((err) =>
            err._tag === "FinePrReviewOperationError"
              ? err
              : new FinePrReviewOperationError({
                  operation: "replyToScannerComment",
                  reason: err.reason,
                  detail: err.detail,
                  cause: err,
                }),
          ),
        );

        const scannerNode =
          (input.parentCommentId
            ? trees.find((node) => node.id === input.parentCommentId)
            : undefined) ?? findLatestScannerCommentTree(trees);
        const parentCommentId = input.parentCommentId ?? scannerNode?.id ?? null;

        if (!input.force) {
          const existing = findMatchingProcessedRecord(st.processedRecords, {
            host,
            repository,
            prNumber: locator.prNumber,
            commitSha: normalizedSha,
            reportSha256: input.reportSha256?.trim() || null,
            commentId: parentCommentId,
            commentVersion: scannerNode?.version ?? null,
          });
          if (existing && (existing.status === "replied" || existing.status === "seeded")) {
            return {
              ok: true,
              skippedDuplicate: true,
              reason: `Commit ${shortCommitSha(normalizedSha)} was already replied to (comment ID: ${existing.replyCommentId ?? "recorded"}).`,
              replyCommentId: existing.replyCommentId,
              parentCommentId,
              commitSha: normalizedSha,
              dedupeKey: existing.dedupeKey,
              verifiedReadBack: true,
            } satisfies FinePrReviewReplyResult;
          }
          if (scannerNode) {
            const matchingCommitReplyIds = new Set<string>();
            const otherCommitReplyIds = new Set<string>();
            for (const record of st.processedRecords) {
              if (
                record.host.toLowerCase() !== host ||
                record.repository.toLowerCase() !== repository ||
                record.prNumber !== locator.prNumber ||
                record.replyCommentId === null
              ) {
                continue;
              }
              if (commitShasMatch(record.commitSha, normalizedSha)) {
                matchingCommitReplyIds.add(record.replyCommentId);
              } else {
                otherCommitReplyIds.add(record.replyCommentId);
              }
            }
            const liveReply = hasExistingLiveReplyForCommit(flattenReplies(scannerNode), {
              commitSha: normalizedSha,
              viewer,
              selfReplyCommentIds: new Set(st.selfReplyCommentIds),
              matchingCommitReplyIds,
              otherCommitReplyIds,
            });
            if (liveReply) {
              return {
                ok: true,
                skippedDuplicate: true,
                reason: `Existing reply (comment ID: ${liveReply.id}) already covers commit ${shortCommitSha(normalizedSha)}.`,
                replyCommentId: liveReply.id,
                parentCommentId,
                commitSha: normalizedSha,
                dedupeKey,
                verifiedReadBack: true,
              } satisfies FinePrReviewReplyResult;
            }
          }
        }

        const sanitizedBody = ensureReplyMarker(
          sanitizeSignedUrlsInText(input.body),
          normalizedSha,
        );
        const created = yield* client
          .postPullRequestComment({
            projectKey: locator.projectKey,
            repoSlug: locator.repoSlug,
            prNumber: locator.prNumber,
            text: sanitizedBody,
            ...(parentCommentId !== null ? { parentCommentId } : {}),
          })
          .pipe(
            Effect.mapError(
              (err) =>
                new FinePrReviewOperationError({
                  operation: "replyToScannerComment",
                  reason: err.reason,
                  detail: err.detail,
                  cause: err,
                }),
            ),
          );

        const updatedAt = yield* nowIso;
        yield* upsertProcessedRecord(
          {
            dedupeKey,
            host,
            repository,
            prNumber: locator.prNumber,
            commitSha: normalizedSha,
            commentId: parentCommentId,
            commentVersion: scannerNode?.version ?? null,
            commentUpdatedAt: scannerNode?.updatedAt ?? null,
            reportSha256: input.reportSha256?.trim() || null,
            status: "replied",
            replyCommentId: created.id,
            fixCommitSha: input.fixCommitSha?.trim() || null,
            threadId: null,
            updatedAt,
          },
          created.id,
        );

        // Read back PR comments to confirm the reply is persisted on the server.
        const readBackTrees = yield* client
          .listPullRequestCommentTrees({
            projectKey: locator.projectKey,
            repoSlug: locator.repoSlug,
            prNumber: locator.prNumber,
          })
          .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<FineBitbucketCommentNode>));
        const verifiedReadBack = readBackTrees.some(
          (node) =>
            node.id === created.id || flattenReplies(node).some((child) => child.id === created.id),
        );

        return {
          ok: true,
          skippedDuplicate: false,
          reason: null,
          replyCommentId: created.id,
          parentCommentId,
          commitSha: normalizedSha,
          dedupeKey,
          verifiedReadBack,
        } satisfies FinePrReviewReplyResult;
      }),
    );
  });

  const pollNow: FinePrReviewService["Service"]["pollNow"] = Effect.fn(
    "FinePrReviewService.pollNow",
  )(function* (input) {
    return yield* lock.withPermit(
      Effect.gen(function* () {
        const cfg = yield* readConfig();
        const st = yield* readState();
        const nowMs = yield* Clock.currentTimeMillis;
        const now = yield* nowIso;
        const nextRulePollMs: Record<string, number> = { ...st.lastRulePollMs };
        const errors: Array<string> = [];
        let checkedRules = 0;
        let inspectedPullRequests = 0;
        let dispatchedScans = 0;
        let skippedDuplicates = 0;

        for (const rule of cfg.watchRules) {
          if (!rule.enabled) continue;
          const lastAt = nextRulePollMs[rule.id] ?? 0;
          const intervalMs = clampPollInterval(rule.pollIntervalSeconds) * 1000;
          if (!input?.force && nowMs - lastAt < intervalMs) continue;

          checkedRules += 1;
          nextRulePollMs[rule.id] = nowMs;

          const resolved = yield* resolveAccountAndClient({ accountId: rule.accountId }).pipe(
            Effect.result,
          );
          if (resolved._tag === "Failure") {
            errors.push(`Rule "${rule.name}": ${resolved.failure.message}`);
            continue;
          }
          const { account, client } = resolved.success;

          const openPrs = yield* client
            .listOpenPullRequests({
              projectKey: rule.projectKey,
              repoSlug: rule.repoSlug,
              targetBranch: rule.targetBranch,
            })
            .pipe(Effect.result);

          if (openPrs._tag === "Failure") {
            const err = openPrs.failure;
            errors.push(`Rule "${rule.name}": ${err.detail}`);
            // Persist account auth status so users get a clear hint on 401/403.
            const updatedAccounts = cfg.accounts.map((entry) =>
              entry.id === account.id
                ? {
                    ...entry,
                    status:
                      err.reason === "auth_expired"
                        ? ("auth_expired" as const)
                        : err.reason === "forbidden"
                          ? ("forbidden" as const)
                          : ("network_error" as const),
                    lastError: err.detail,
                    lastCheckedAt: now,
                  }
                : entry,
            );
            yield* writeConfig({ ...cfg, accounts: updatedAccounts });
            continue;
          }

          const prNumbers = new Set<number>(rule.knownPullRequestNumbers);
          for (const pr of openPrs.success) {
            if (matchesBranchPatterns(pr.sourceBranch, rule.sourceBranchPatterns)) {
              prNumbers.add(pr.id);
            }
          }

          for (const prNumber of prNumbers) {
            inspectedPullRequests += 1;
            const inspectedResult = yield* inspectPullRequestInternal({
              account,
              client,
              projectKey: rule.projectKey,
              repoSlug: rule.repoSlug,
              prNumber,
              downloadReport: true,
              autoFixAndReply: rule.autoFixAndReply,
            }).pipe(Effect.result);

            if (inspectedResult._tag === "Failure") {
              errors.push(`PR #${prNumber}: ${inspectedResult.failure.message}`);
              continue;
            }
            const inspected = inspectedResult.success;
            if (inspected.dedupeStatus === "already_processed") {
              skippedDuplicates += 1;
              continue;
            }
            if (
              inspected.dedupeStatus !== "new" ||
              !inspected.scannerComment ||
              !inspected.scannerComment.commitSha ||
              !inspected.recommendedPrompt
            ) {
              continue;
            }

            const targetThreadId =
              rule.threadId ??
              (yield* findLinkedThreadForPr(inspected.host, inspected.repository, prNumber));
            const dedupeKey = buildPrReviewDedupeKey({
              host: inspected.host,
              repository: inspected.repository,
              prNumber,
              commitSha: inspected.scannerComment.commitSha,
              reportFingerprint: inspected.reportSha256,
            });
            const summary = `PR #${prNumber} OCR scan (${shortCommitSha(inspected.scannerComment.commitSha)})`;
            if (targetThreadId !== null) {
              yield* dispatchWakeToThread(targetThreadId, inspected.recommendedPrompt, summary);
            }
            yield* upsertProcessedRecord({
              dedupeKey,
              host: inspected.host,
              repository: inspected.repository,
              prNumber,
              commitSha: inspected.scannerComment.commitSha,
              commentId: inspected.scannerComment.commentId,
              commentVersion: inspected.scannerComment.commentVersion,
              commentUpdatedAt: inspected.scannerComment.updatedAt,
              reportSha256: inspected.reportSha256,
              status: "dispatched",
              replyCommentId: null,
              fixCommitSha: null,
              threadId: targetThreadId,
              updatedAt: now,
            });
            dispatchedScans += 1;
          }
        }

        const latestState = yield* readState();
        yield* writeState({
          ...latestState,
          lastPollAt: now,
          lastError: errors.length > 0 ? errors.join("; ") : null,
          lastRulePollMs: nextRulePollMs,
        });

        return {
          checkedRules,
          inspectedPullRequests,
          dispatchedScans,
          skippedDuplicates,
          errors,
        } satisfies FinePrReviewPollResult;
      }),
    );
  });

  const evaluateWatchRemarks: FinePrReviewService["Service"]["evaluateWatchRemarks"] = Effect.fn(
    "FinePrReviewService.evaluateWatchRemarks",
  )(function* (input) {
    const scannerRemarks = input.remarks.filter(
      (remark) => !isFineCodeReviewReply(remark.body) && isScannerReviewComment(remark.body),
    );
    if (scannerRemarks.length === 0) {
      return { handled: false, skippedDuplicate: false } satisfies EvaluateWatchScannerResult;
    }

    const latest = scannerRemarks.reduce((acc, item) => {
      const accTs = Date.parse(acc.editedAt ?? acc.createdAt);
      const itemTs = Date.parse(item.editedAt ?? item.createdAt);
      return itemTs >= accTs ? item : acc;
    });

    const parsed = parseScannerComment(latest.body);
    const cfg = yield* readConfig().pipe(Effect.orElseSucceed(() => EMPTY_CONFIG));
    const account = cfg.accounts.find(
      (entry) => hostOfBaseUrl(entry.baseUrl) === input.host.toLowerCase(),
    );
    const sameOriginHeaders =
      account !== undefined
        ? yield* readAccountSecret(account.id).pipe(
            Effect.map((secret) =>
              secret
                ? clientFactory({
                    baseUrl: account.baseUrl,
                    authType: account.authType,
                    username: account.username,
                    secret,
                  }).getAuthHeaders()
                : undefined,
            ),
          )
        : undefined;

    const downloaded =
      parsed.markdownUrl !== null || parsed.htmlUrl !== null
        ? yield* Effect.tryPromise({
            try: () =>
              downloadScannerReport(
                { markdownUrl: parsed.markdownUrl, htmlUrl: parsed.htmlUrl },
                {
                  fetchFn,
                  sameOriginAuthBaseUrl: account?.baseUrl ?? null,
                  ...(sameOriginHeaders ? { sameOriginHeaders } : {}),
                  allowPrivateHosts: options?.allowPrivateReportHosts === true,
                },
              ),
            catch: () => null,
          }).pipe(Effect.orElseSucceed(() => null))
        : null;

    const effectiveSha = downloaded?.commitShaFromReport ?? parsed.commitSha ?? input.headSha;
    if (!effectiveSha) {
      return { handled: false, skippedDuplicate: false } satisfies EvaluateWatchScannerResult;
    }

    const st = yield* readState().pipe(Effect.orElseSucceed(() => EMPTY_STATE));
    const existing = findMatchingProcessedRecord(st.processedRecords, {
      host: input.host,
      repository: input.repository,
      prNumber: input.prNumber,
      commitSha: effectiveSha,
      reportSha256: downloaded?.reportSha256 ?? parsed.bodyHash,
      commentId: latest.id,
      commentVersion: null,
    });
    if (existing !== null) {
      return { handled: true, skippedDuplicate: true } satisfies EvaluateWatchScannerResult;
    }

    const updatedAt = yield* nowIso;
    const dedupeKey = buildPrReviewDedupeKey({
      host: input.host,
      repository: input.repository,
      prNumber: input.prNumber,
      commitSha: effectiveSha,
      reportFingerprint: downloaded?.reportSha256 ?? parsed.bodyHash,
    });
    yield* upsertProcessedRecord({
      dedupeKey,
      host: input.host.toLowerCase(),
      repository: input.repository.toLowerCase(),
      prNumber: input.prNumber,
      commitSha: effectiveSha,
      commentId: latest.id,
      commentVersion: null,
      commentUpdatedAt: latest.editedAt ?? latest.createdAt,
      reportSha256: downloaded?.reportSha256 ?? parsed.bodyHash,
      status: "dispatched",
      replyCommentId: null,
      fixCommitSha: null,
      threadId: input.threadId,
      updatedAt,
    }).pipe(Effect.ignore);

    const wakeText = buildScannerReviewWakePrompt({
      prUrl: input.prUrl,
      prNumber: input.prNumber,
      repository: input.repository,
      sourceBranch: input.sourceBranch,
      targetBranch: input.targetBranch,
      commitSha: effectiveSha,
      scannerCommentId: latest.id,
      scannerCommentVersion: 0,
      reportFormat: downloaded?.format ?? null,
      reportSha256: downloaded?.reportSha256 ?? parsed.bodyHash,
      reportContent: downloaded?.content ?? null,
      autoFixAndReply: true,
    });

    return {
      handled: true,
      skippedDuplicate: false,
      wakeText,
      summary: `#${input.prNumber}: OCR scan ready (${shortCommitSha(effectiveSha)})`,
    } satisfies EvaluateWatchScannerResult;
  });

  const registerCreatedPullRequest: FinePrReviewService["Service"]["registerCreatedPullRequest"] =
    Effect.fn("FinePrReviewService.registerCreatedPullRequest")(function* (input) {
      const cfg = yield* readConfig().pipe(Effect.orElseSucceed(() => EMPTY_CONFIG));
      if (!cfg.autoWatchCreatedPrs) return;
      const parsed = parseBitbucketDcPullRequestUrl(input.url);
      if (!parsed) return;
      const account = cfg.accounts.find(
        (entry) => hostOfBaseUrl(entry.baseUrl) === parsed.host.toLowerCase(),
      );
      if (!account) return;

      const repoLower = normalizeRepositorySlug(parsed.projectKey, parsed.repoSlug);
      const matchingIndex = cfg.watchRules.findIndex(
        (rule) =>
          rule.accountId === account.id &&
          normalizeRepositorySlug(rule.projectKey, rule.repoSlug) === repoLower &&
          (!input.targetBranch || rule.targetBranch === input.targetBranch),
      );
      if (matchingIndex >= 0) {
        const existing = cfg.watchRules[matchingIndex]!;
        if (existing.knownPullRequestNumbers.includes(parsed.prNumber)) return;
        const updatedRules = cfg.watchRules.map((rule, index) =>
          index === matchingIndex
            ? {
                ...rule,
                knownPullRequestNumbers: [...rule.knownPullRequestNumbers, parsed.prNumber],
                ...(rule.threadId === null && input.threadId ? { threadId: input.threadId } : {}),
              }
            : rule,
        );
        yield* writeConfig({ ...cfg, watchRules: updatedRules }).pipe(Effect.ignore);
        return;
      }

      const ruleId = `auto-pr-${parsed.projectKey.toLowerCase()}-${parsed.repoSlug.toLowerCase()}-${parsed.prNumber}`;
      const nextRule: FinePrReviewWatchRule = {
        id: ruleId,
        enabled: true,
        name: `Auto-review ${parsed.projectKey}/${parsed.repoSlug} #${parsed.prNumber}`,
        accountId: account.id,
        projectKey: parsed.projectKey,
        repoSlug: parsed.repoSlug,
        targetBranch: input.targetBranch ?? "feature",
        sourceBranchPatterns: input.sourceBranch ? [input.sourceBranch] : [],
        knownPullRequestNumbers: [parsed.prNumber],
        projectId: input.projectId ?? null,
        workspaceRoot: null,
        threadId: input.threadId ?? null,
        autoFixAndReply: true,
        pollIntervalSeconds: cfg.pollIntervalSeconds,
      };
      yield* writeConfig({ ...cfg, watchRules: [...cfg.watchRules, nextRule] }).pipe(Effect.ignore);
    });

  const upsertAccount: FinePrReviewService["Service"]["upsertAccount"] = Effect.fn(
    "FinePrReviewService.upsertAccount",
  )(function* (input) {
    const normalizedUrl = normalizeBitbucketBaseUrl(input.baseUrl);
    if (!normalizedUrl) {
      return yield* new FinePrReviewValidationError({
        field: "baseUrl",
        detail: "Invalid Bitbucket Data Center server URL.",
      });
    }
    return yield* lock.withPermit(
      Effect.gen(function* () {
        const cfg = yield* readConfig();
        const id =
          input.id?.trim() || `bb-${hostOfBaseUrl(normalizedUrl).replace(/[^a-z0-9-]+/gu, "-")}`;
        if (input.secret !== undefined && input.secret.trim().length > 0) {
          yield* secrets
            .set(secretKeyForAccount(id), textEncoder.encode(input.secret.trim()))
            .pipe(Effect.mapError((cause) => toOperationError("storeSecret", cause)));
        }
        const existing = cfg.accounts.find((entry) => entry.id === id);
        const nextAccount: StoredAccount = {
          id,
          name: input.name.trim(),
          baseUrl: normalizedUrl,
          authType: input.authType,
          username: input.username?.trim() ?? existing?.username ?? "",
          viewerUsername: existing?.viewerUsername ?? null,
          status: existing?.status ?? "ok",
          lastError: null,
          lastCheckedAt: existing?.lastCheckedAt ?? null,
        };
        const nextAccounts = [...cfg.accounts.filter((entry) => entry.id !== id), nextAccount];
        yield* writeConfig({ ...cfg, accounts: nextAccounts });
        return yield* buildStatus();
      }),
    );
  });

  const upsertWatchRule: FinePrReviewService["Service"]["upsertWatchRule"] = Effect.fn(
    "FinePrReviewService.upsertWatchRule",
  )(function* (input) {
    return yield* lock.withPermit(
      Effect.gen(function* () {
        const cfg = yield* readConfig();
        if (!cfg.accounts.some((acc) => acc.id === input.accountId)) {
          return yield* new FinePrReviewValidationError({
            field: "accountId",
            detail: `Account "${input.accountId}" does not exist.`,
          });
        }
        const id =
          input.id?.trim() ||
          `rule-${input.projectKey.toLowerCase()}-${input.repoSlug.toLowerCase()}-${input.targetBranch.toLowerCase()}`;
        const existing = cfg.watchRules.find((entry) => entry.id === id);
        const nextRule: FinePrReviewWatchRule = {
          id,
          enabled: input.enabled ?? existing?.enabled ?? true,
          name: input.name.trim(),
          accountId: input.accountId,
          projectKey: input.projectKey.trim(),
          repoSlug: input.repoSlug.trim(),
          targetBranch: input.targetBranch.trim(),
          sourceBranchPatterns: [...input.sourceBranchPatterns],
          knownPullRequestNumbers: [
            ...new Set(input.knownPullRequestNumbers ?? existing?.knownPullRequestNumbers ?? []),
          ],
          projectId:
            input.projectId !== undefined ? input.projectId : (existing?.projectId ?? null),
          workspaceRoot:
            input.workspaceRoot !== undefined
              ? input.workspaceRoot
              : (existing?.workspaceRoot ?? null),
          threadId: input.threadId !== undefined ? input.threadId : (existing?.threadId ?? null),
          autoFixAndReply: input.autoFixAndReply ?? existing?.autoFixAndReply ?? true,
          pollIntervalSeconds: clampPollInterval(
            input.pollIntervalSeconds ?? existing?.pollIntervalSeconds ?? cfg.pollIntervalSeconds,
          ),
        };
        const nextRules = [...cfg.watchRules.filter((entry) => entry.id !== id), nextRule];
        yield* writeConfig({ ...cfg, watchRules: nextRules });
        return yield* buildStatus();
      }),
    );
  });

  const seedProcessedScan: FinePrReviewService["Service"]["seedProcessedScan"] = Effect.fn(
    "FinePrReviewService.seedProcessedScan",
  )(function* (input) {
    const normalizedSha = normalizeCommitSha(input.commitSha);
    if (!normalizedSha) {
      return yield* new FinePrReviewValidationError({
        field: "commitSha",
        detail: "commitSha must be a 7-40 character hexadecimal Git commit hash.",
      });
    }
    return yield* lock.withPermit(
      Effect.gen(function* () {
        const repository = normalizeRepositorySlug(input.projectKey, input.repoSlug);
        const dedupeKey = buildPrReviewDedupeKey({
          host: input.host,
          repository,
          prNumber: input.prNumber,
          commitSha: normalizedSha,
        });
        const updatedAt = yield* nowIso;
        yield* upsertProcessedRecord(
          {
            dedupeKey,
            host: input.host.trim().toLowerCase(),
            repository,
            prNumber: input.prNumber,
            commitSha: normalizedSha,
            commentId: input.commentId?.trim() || null,
            commentVersion: null,
            commentUpdatedAt: null,
            reportSha256: null,
            status: input.status ?? "seeded",
            replyCommentId: input.replyCommentId?.trim() || null,
            fixCommitSha: input.fixCommitSha?.trim() || null,
            threadId: null,
            updatedAt,
          },
          input.replyCommentId?.trim() || undefined,
        );
        return yield* buildStatus();
      }),
    );
  });

  const getStatus: FinePrReviewService["Service"]["getStatus"] = Effect.fn(
    "FinePrReviewService.getStatus",
  )(function* (input) {
    if (input?.pollNow) {
      yield* pollNow({ force: true }).pipe(Effect.ignore);
    }
    return yield* buildStatus();
  });

  return FinePrReviewService.of({
    getStatus,
    upsertAccount,
    upsertWatchRule,
    seedProcessedScan,
    inspectPullRequest,
    replyToScannerComment,
    registerCreatedPullRequest,
    evaluateWatchRemarks,
    pollNow,
  });
});

export const layer = Layer.effect(FinePrReviewService, makeFinePrReviewService());

export const startFinePrReviewPoller = Effect.gen(function* () {
  const service = yield* FinePrReviewService;
  yield* forkParked(
    service.pollNow().pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("FinePrReviewService poll tick failed", { cause }),
      ),
      Effect.repeat(Schedule.spaced(POLLER_TICK_INTERVAL)),
      Effect.asVoid,
    ),
  );
});
