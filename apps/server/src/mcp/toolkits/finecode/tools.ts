import {
  FineCrmBiApiQueryResult,
  FineCrmBiDashboardInspectResult,
  FineCrmBiDatasetCatalogResult,
  FineCrmBiDatasetPreviewResult,
  FineCrmBiOverviewResult,
  FineCrmBiReportCatalogResult,
  FineDockerStackActionResult,
  FineDockerStackStatusResult,
  FineDockerUpgradeDoraResult,
  FineDockerUpgradeJarsResult,
  FineHostLogSource,
  FineHostLogsResult,
  FineJiraActionOk,
  FineJiraAddWorklogResult,
  FineJiraBugRound,
  FineJiraCreateIssueResult,
  FineJiraCreateMetaResult,
  FineJiraIssueDetail,
  FineJiraListWorklogsResult,
  FineJiraOverviewResult,
  FineJiraRoundGate,
  FineJiraRoundStatus,
  FineJiraRoundStepId,
  FineJiraRunWorklogOverrideItem,
  FineJiraRunWorklogResult,
  FineJiraTaskCategory,
  FineJiraUpdateRoundStepInput,
  FineJiraUploadAttachmentsResult,
  FineJiraWorkflowKind,
  FineKnowledgeDomain,
  FineKnowledgeSearchResult,
  FinePluginDeployResult,
  FinePluginManifestSummary,
  FinePluginVerifyBuildResult,
  FinePrReviewInspectResult,
  FinePrReviewReplyResult,
  FinePrReviewStatusResult,
  FineSelfIterationOverviewResult,
  FineSelfIterationProposalDraft,
  FineSelfIterationRecordProposalsResult,
  OrchestratorMcpFailure,
  ProjectId,
  TrimmedNonEmptyString,
  TrimmedString,
} from "@t3tools/contracts";
import { Tool, Toolkit } from "effect/ai";
import * as Schema from "effect/Schema";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
};

const FinePluginInspectTool = Tool.make("fine_plugin_inspect", {
  ...shared,
  description:
    "Inspect the active FanRuan plugin workspace (`plugin.xml`, plugin id, registered SPI extension points, Java package prefix, and frontend directories).",
  parameters: Schema.Struct({
    projectId: Schema.optionalKey(ProjectId),
  }),
  success: FinePluginManifestSummary,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false);

const FineSearchKnowledgeTool = Tool.make("fine_search_knowledge", {
  ...shared,
  description:
    "Search FanRuan / FineBI / FineReport plugin extension points (`Provider` / `plugin.xml` sections), platform Java APIs, and FineUI frontend `@model`/`BI.config`/`point()` hooks.",
  parameters: Schema.Struct({
    query: TrimmedNonEmptyString,
    domain: Schema.optionalKey(FineKnowledgeDomain),
    limit: Schema.optionalKey(Schema.Number),
  }),
  success: FineKnowledgeSearchResult,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false);

const FinePluginVerifyBuildTool = Tool.make("fine_plugin_verify_and_build", {
  ...shared,
  description:
    "Run FineCode static redline checks (`plugin.xml` schema, logging redlines, i18n checks) and optionally build the plugin `.zip` package in the current thread workspace.",
  parameters: Schema.Struct({
    projectId: Schema.optionalKey(ProjectId),
    skipGradleBuild: Schema.optionalKey(Schema.Boolean),
    buildCommand: Schema.optionalKey(TrimmedString),
  }),
  success: FinePluginVerifyBuildResult,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false);

const FinePluginDeployTool = Tool.make("fine_plugin_deploy", {
  ...shared,
  description:
    "Hot-deploy the plugin `.zip` package to the thread's selected (or project default) Docker/local/remote FineBI host via SSO login and plugin installation APIs.",
  parameters: Schema.Struct({
    projectId: Schema.optionalKey(ProjectId),
    environmentId: Schema.optionalKey(TrimmedNonEmptyString),
    rebuildFirst: Schema.optionalKey(Schema.Boolean),
  }),
  success: FinePluginDeployResult,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

const FineHostLogsTool = Tool.make("fine_host_logs", {
  ...shared,
  description:
    "Read and filter recent logs or stack traces from the thread's selected FineBI host (`fanruan.log` inside Docker/local webroot, or container stdout for `finebi`/`ai`/`parser`).",
  parameters: Schema.Struct({
    projectId: Schema.optionalKey(ProjectId),
    environmentId: Schema.optionalKey(TrimmedNonEmptyString),
    source: Schema.optionalKey(FineHostLogSource),
    maxEntries: Schema.optionalKey(Schema.Number),
    filterOverride: Schema.optionalKey(TrimmedString),
  }),
  success: FineHostLogsResult,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false);

const FineDockerStatusTool = Tool.make("fine_docker_status", {
  ...shared,
  description:
    "Inspect Docker Compose container status and FineBI / FineAI / Parser health checks for the thread's selected (or project default) Docker debug environment.",
  parameters: Schema.Struct({
    projectId: Schema.optionalKey(ProjectId),
    environmentId: Schema.optionalKey(TrimmedNonEmptyString),
  }),
  success: FineDockerStackStatusResult,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

const FineDockerDeployTool = Tool.make("fine_docker_deploy", {
  ...shared,
  description:
    "Deploy/start (`action='deploy'`, ensuring shared PostgreSQL is ready first and running `up -d --pull never`) or safely stop (`action='stop'`, never `down -v` and never stopping shared PG) the project/thread's configured Docker Compose debug environment.",
  parameters: Schema.Struct({
    projectId: Schema.optionalKey(ProjectId),
    environmentId: Schema.optionalKey(TrimmedNonEmptyString),
    action: Schema.optionalKey(Schema.Literals(["deploy", "stop"])),
    includeSharedInfra: Schema.optionalKey(Schema.Boolean),
  }),
  success: FineDockerStackActionResult,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

const FineDockerUpgradeJarsTool = Tool.make("fine_docker_upgrade_jars", {
  ...shared,
  description:
    "Upgrade FineBI product `fine-*.jar` files inside the target Docker environment's webroot volume: audits source JARs, backs up existing JARs outside `WEB-INF/lib`, replaces JARs while preserving third-party/plugin JARs, verifies 100% SHA-256 match, and restarts FineBI.",
  parameters: Schema.Struct({
    projectId: Schema.optionalKey(ProjectId),
    environmentId: Schema.optionalKey(TrimmedNonEmptyString),
    sourceJarDir: TrimmedNonEmptyString,
    allowExtra: Schema.optionalKey(Schema.Boolean),
    restartAfter: Schema.optionalKey(Schema.Boolean),
  }),
  success: FineDockerUpgradeJarsResult,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

const FineDockerUpgradeDoraTool = Tool.make("fine_docker_upgrade_dora", {
  ...shared,
  description:
    "Upgrade Dora (`ai` / `parser` Docker images and optional Data Agent `.zip` plugin) in the target Docker environment: backs up `compose.yaml`, optionally loads `.tar` archives, updates image tags, restarts `ai`/`parser`, hot-updates plugin, and verifies `/v1/alive`, `/api/v1/alive`, and authenticated `/dora/config/finebi/address/test` callback.",
  parameters: Schema.Struct({
    projectId: Schema.optionalKey(ProjectId),
    environmentId: Schema.optionalKey(TrimmedNonEmptyString),
    aiImage: Schema.optionalKey(TrimmedString),
    parserImage: Schema.optionalKey(TrimmedString),
    aiArchivePath: Schema.optionalKey(TrimmedString),
    parserArchivePath: Schema.optionalKey(TrimmedString),
    dataAgentPluginZipPath: Schema.optionalKey(TrimmedString),
    verifyCallback: Schema.optionalKey(Schema.Boolean),
  }),
  success: FineDockerUpgradeDoraResult,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

const FineJiraListTasksTool = Tool.make("fine_jira_list_tasks", {
  ...shared,
  description:
    "List cached Jira tasks and unread counts matched by this project's (or all projects') configured FanRuan Jira filter rules, with an optional immediate poll.",
  parameters: Schema.Struct({
    projectId: Schema.optionalKey(ProjectId),
    allProjects: Schema.optionalKey(Schema.Boolean),
    refresh: Schema.optionalKey(Schema.Boolean),
  }),
  success: FineJiraOverviewResult,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

const FineJiraGetIssueTool = Tool.make("fine_jira_get_issue", {
  ...shared,
  description:
    "Read full details of a Jira issue from a configured FanRuan Jira Server account, including description, comments, attachments, custom fields, and available workflow transitions with required fields.",
  parameters: Schema.Struct({
    accountId: TrimmedNonEmptyString,
    issueKey: TrimmedNonEmptyString,
  }),
  success: FineJiraIssueDetail,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

const FineJiraCommentTool = Tool.make("fine_jira_comment", {
  ...shared,
  description: "Post a comment on a Jira issue in a configured FanRuan Jira Server account.",
  parameters: Schema.Struct({
    accountId: TrimmedNonEmptyString,
    issueKey: TrimmedNonEmptyString,
    body: TrimmedNonEmptyString,
  }),
  success: FineJiraActionOk,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

const FineJiraUploadAttachmentsTool = Tool.make("fine_jira_upload_attachments", {
  ...shared,
  description:
    "Upload one or more local files (such as verification screenshots or logs) as attachments to a Jira issue using a configured FanRuan Jira Server account. By default skips files whose filename and byte size already match an existing attachment on the issue (safe for retrying after partial success), reads back the issue to verify attachment filenames and IDs, and does not post a comment.",
  parameters: Schema.Struct({
    accountId: TrimmedNonEmptyString,
    issueKey: TrimmedNonEmptyString,
    filePaths: Schema.Array(TrimmedNonEmptyString),
    skipExisting: Schema.optionalKey(Schema.Boolean),
  }),
  success: FineJiraUploadAttachmentsResult,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

const FineJiraTransitionTool = Tool.make("fine_jira_transition", {
  ...shared,
  description:
    "Execute a workflow transition on a Jira issue (use `fine_jira_get_issue` first to inspect available transition IDs and required fields), optionally adding a comment and field values.",
  parameters: Schema.Struct({
    accountId: TrimmedNonEmptyString,
    issueKey: TrimmedNonEmptyString,
    transitionId: TrimmedNonEmptyString,
    comment: Schema.optionalKey(Schema.String),
    fields: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  }),
  success: FineJiraActionOk,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

const FineJiraCreateMetaTool = Tool.make("fine_jira_create_meta", {
  ...shared,
  description:
    "Inspect available projects, issue types, priorities, and required fields on a configured Jira site before creating a feature/refactor issue.",
  parameters: Schema.Struct({
    accountId: TrimmedNonEmptyString,
    projectKey: Schema.optionalKey(TrimmedString),
  }),
  success: FineJiraCreateMetaResult,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

const FineJiraCreateIssueTool = Tool.make("fine_jira_create_issue", {
  ...shared,
  description: [
    "Create a Jira sub-task or issue from the current chat session (e.g. under the project's bound parent task such as `PROJ-100`).",
    "When called inside a project thread with a bound parent task, `accountId`, `projectKey`, `parentKey`, `issueType` (automatically matched to the parent's existing sub-tasks), and `docDir` are auto-inherited when omitted.",
    "Keep `summary` concise (6-14 chars; formatted `[类型] 主题：具体任务内容` must be <= 28 chars, hard max 32 chars) and keep `description` ultra-brief (1-line goal + KMS design doc URL or repo doc path; never paste long specs).",
    "Set `adoptCurrentThread: true` to immediately bind this chat session and worktree into Workflow 02 and daily 17:30 auto-worklog.",
    "Post-create assignee restoration runs automatically in the background if a Jira automation bot temporarily reassigns the issue.",
  ].join(" "),
  parameters: Schema.Struct({
    accountId: Schema.optionalKey(TrimmedNonEmptyString),
    projectKey: Schema.optionalKey(TrimmedNonEmptyString),
    issueType: Schema.optionalKey(TrimmedNonEmptyString),
    summary: TrimmedNonEmptyString,
    description: Schema.optionalKey(Schema.String),
    priority: Schema.optionalKey(TrimmedString),
    assigneeUsername: Schema.optionalKey(Schema.NullOr(TrimmedString)),
    parentKey: Schema.optionalKey(TrimmedString),
    taskCategory: Schema.optionalKey(FineJiraTaskCategory),
    topic: Schema.optionalKey(TrimmedString),
    labels: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
    customFields: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
    projectId: Schema.optionalKey(ProjectId),
    workflowKind: Schema.optionalKey(FineJiraWorkflowKind),
    docDir: Schema.optionalKey(TrimmedString),
    adoptCurrentThread: Schema.optionalKey(Schema.Boolean),
  }),
  success: FineJiraCreateIssueResult,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

const FineJiraListWorklogsTool = Tool.make("fine_jira_list_worklogs", {
  ...shared,
  description:
    "List existing worklogs on a Jira issue and report total seconds already logged today by the configured viewer.",
  parameters: Schema.Struct({
    accountId: TrimmedNonEmptyString,
    issueKey: TrimmedNonEmptyString,
  }),
  success: FineJiraListWorklogsResult,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

const FineJiraAddWorklogTool = Tool.make("fine_jira_add_worklog", {
  ...shared,
  description:
    "Log work hours on a Jira issue (with optional `skipIfLoggedToday: true` to avoid duplicate entries on the same day).",
  parameters: Schema.Struct({
    accountId: TrimmedNonEmptyString,
    issueKey: TrimmedNonEmptyString,
    timeSpentSeconds: Schema.Number,
    comment: TrimmedNonEmptyString,
    started: Schema.optionalKey(TrimmedString),
    skipIfLoggedToday: Schema.optionalKey(Schema.Boolean),
  }),
  success: FineJiraAddWorklogResult,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

const FineJiraRunDailyWorklogTool = Tool.make("fine_jira_run_daily_worklog", {
  ...shared,
  description:
    "Preview (`dryRun: true`), execute, retry a pending draft, or submit edited `overrideItems` for the daily 8-hour normalized worklog run across bound Jira tasks and unbound miscellaneous threads (routed to the project/global fallback issue key). Strictly add-only (never deletes Jira worklogs; skips duplicates).",
  parameters: Schema.Struct({
    accountId: Schema.optionalKey(TrimmedNonEmptyString),
    dryRun: Schema.optionalKey(Schema.Boolean),
    retryPendingDraft: Schema.optionalKey(Schema.Boolean),
    overrideItems: Schema.optionalKey(Schema.Array(FineJiraRunWorklogOverrideItem)),
  }),
  success: FineJiraRunWorklogResult,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

const FineJiraRoundUpdateTool = Tool.make("fine_jira_round_update", {
  ...shared,
  description: [
    "Report progress, rewind to an earlier step (`rewindToStep` + optional `rewindReason`, automatically resetting all downstream steps to `todo` and clearing gates), update document paths, verification evidence, human-gate pauses (`confirm_merge_feature`, `dirty_release`, `dirty_feature`, `cannot_reproduce`), experiment branch tracking, or archival for the active Jira bug or feature workflow round.",
    "`accountId` and `issueKey` may be omitted when called from a thread already bound to a Jira task.",
  ].join(" "),
  parameters: Schema.Struct({
    accountId: Schema.optionalKey(TrimmedNonEmptyString),
    issueKey: Schema.optionalKey(TrimmedNonEmptyString),
    roundNumber: Schema.optionalKey(Schema.Number),
    workflowKind: Schema.optionalKey(FineJiraWorkflowKind),
    status: Schema.optionalKey(FineJiraRoundStatus),
    currentStep: Schema.optionalKey(Schema.NullOr(FineJiraRoundStepId)),
    rewindToStep: Schema.optionalKey(FineJiraRoundStepId),
    rewindReason: Schema.optionalKey(Schema.NullOr(Schema.String)),
    stepUpdates: Schema.optionalKey(Schema.Array(FineJiraUpdateRoundStepInput)),
    gate: Schema.optionalKey(Schema.NullOr(FineJiraRoundGate)),
    clearGate: Schema.optionalKey(Schema.Boolean),
    docDir: Schema.optionalKey(Schema.NullOr(Schema.String)),
    docPaths: Schema.optionalKey(Schema.Array(Schema.String)),
    experimentBranch: Schema.optionalKey(Schema.NullOr(Schema.String)),
    worklogActive: Schema.optionalKey(Schema.Boolean),
    handedOffTo: Schema.optionalKey(Schema.NullOr(Schema.String)),
    commitSha: Schema.optionalKey(Schema.NullOr(Schema.String)),
    commentId: Schema.optionalKey(Schema.NullOr(Schema.String)),
    attachmentNames: Schema.optionalKey(Schema.Array(Schema.String)),
    highRiskCount: Schema.optionalKey(Schema.NullOr(Schema.Number)),
    archive: Schema.optionalKey(Schema.Boolean),
  }),
  success: FineJiraBugRound,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false);

const FineJiraBindThreadTool = Tool.make("fine_jira_bind_thread", {
  ...shared,
  description:
    "Bind the current chat thread to a single Jira issue (by key such as `PROJ-101` or browse URL; replaces any previous binding and automatically prefixes the thread title with the issue key), or set `unbind: true` to clear the binding and remove the prefix.",
  parameters: Schema.Struct({
    issueKey: Schema.optionalKey(TrimmedNonEmptyString),
    accountId: Schema.optionalKey(TrimmedNonEmptyString),
    unbind: Schema.optionalKey(Schema.Boolean),
  }),
  success: FineJiraActionOk,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false);

const FineCrmBiStatusTool = Tool.make("fine_crmbi_status", {
  ...shared,
  description:
    "Check CRM-BI connector status, authenticated user, token expiration countdown, server baseUrl, and saved/bookmarked dashboards (e.g. attendance or business trip dashboards). Call this first before querying CRM-BI.",
  parameters: Schema.Struct({
    probe: Schema.optionalKey(Schema.Boolean),
  }),
  success: FineCrmBiOverviewResult,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false);

const FineCrmBiListReportsTool = Tool.make("fine_crmbi_list_reports", {
  ...shared,
  description:
    "Browse or search the CRM-BI report directory (报表目录) using FineCode's stored token. Returns folder paths, report names, reportIds, and view URLs.",
  parameters: Schema.Struct({
    keyword: Schema.optionalKey(TrimmedString),
    parentId: Schema.optionalKey(TrimmedString),
    limit: Schema.optionalKey(Schema.Number),
  }),
  success: FineCrmBiReportCatalogResult,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false);

const FineCrmBiListDatasetsTool = Tool.make("fine_crmbi_list_datasets", {
  ...shared,
  description:
    "Browse or search the CRM-BI public data / dataset directory (数据目录 / 业务包与数据表) using FineCode's stored token.",
  parameters: Schema.Struct({
    keyword: Schema.optionalKey(TrimmedString),
    packId: Schema.optionalKey(TrimmedString),
    limit: Schema.optionalKey(Schema.Number),
  }),
  success: FineCrmBiDatasetCatalogResult,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false);

const FineCrmBiInspectDashboardTool = Tool.make("fine_crmbi_inspect_dashboard", {
  ...shared,
  description:
    "Inspect a CRM-BI dashboard by reportId or view URL, returning its reportName, sessionId, filter controls (with field names), and chart/table widgets.",
  parameters: Schema.Struct({
    reportIdOrUrl: TrimmedNonEmptyString,
  }),
  success: FineCrmBiDashboardInspectResult,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false);

const FineCrmBiPreviewDatasetTool = Tool.make("fine_crmbi_preview_dataset", {
  ...shared,
  description:
    "Preview schema fields and sample rows of a CRM-BI dataset table from the data directory (数据目录) by tableId.",
  parameters: Schema.Struct({
    tableId: TrimmedNonEmptyString,
    packId: Schema.optionalKey(TrimmedString),
    limit: Schema.optionalKey(Schema.Number),
  }),
  success: FineCrmBiDatasetPreviewResult,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false);

const FineCrmBiQueryApiTool = Tool.make("fine_crmbi_query_api", {
  ...shared,
  description:
    "Execute an authenticated read/query request against the configured CRM-BI FineBI decision API (relative path starting with `/v5/`, `/v10/`, or `/directory`) using FineCode's stored token without exposing the token.",
  parameters: Schema.Struct({
    path: TrimmedNonEmptyString,
    method: Schema.optionalKey(Schema.Literals(["GET", "POST"])),
    body: Schema.optionalKey(Schema.Unknown),
  }),
  success: FineCrmBiApiQueryResult,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false);

const FinePrReviewInspectTool = Tool.make("fine_pr_review_inspect", {
  ...shared,
  description:
    "Inspect a Bitbucket Data Center pull request for automated scanner review comments (`<!-- plugin-builder-pr-review:v1 -->`), check deduplication status against processed/replied scans, and safely download its Markdown (or HTML fallback) report framed as untrusted data without exposing signed URLs.",
  parameters: Schema.Struct({
    accountId: Schema.optionalKey(TrimmedNonEmptyString),
    url: Schema.optionalKey(TrimmedNonEmptyString),
    host: Schema.optionalKey(TrimmedNonEmptyString),
    projectKey: Schema.optionalKey(TrimmedNonEmptyString),
    repoSlug: Schema.optionalKey(TrimmedNonEmptyString),
    prNumber: Schema.optionalKey(Schema.Number),
    downloadReport: Schema.optionalKey(Schema.Boolean),
  }),
  success: FinePrReviewInspectResult,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

const FinePrReviewReplyTool = Tool.make("fine_pr_review_reply", {
  ...shared,
  description:
    "Post a consolidated threaded reply directly under a Bitbucket Data Center PR scanner review comment (with commit SHA, fix results, and per-finding false-positive evidence). Enforces persistent and live-reply deduplication so already-replied commits are skipped safely, adds a self-reply marker to prevent loops, and reads back the PR comments to verify.",
  parameters: Schema.Struct({
    accountId: Schema.optionalKey(TrimmedNonEmptyString),
    url: Schema.optionalKey(TrimmedNonEmptyString),
    host: Schema.optionalKey(TrimmedNonEmptyString),
    projectKey: Schema.optionalKey(TrimmedNonEmptyString),
    repoSlug: Schema.optionalKey(TrimmedNonEmptyString),
    prNumber: Schema.optionalKey(Schema.Number),
    parentCommentId: Schema.optionalKey(TrimmedNonEmptyString),
    commitSha: TrimmedNonEmptyString,
    body: TrimmedNonEmptyString,
    fixCommitSha: Schema.optionalKey(TrimmedString),
    reportSha256: Schema.optionalKey(TrimmedString),
    force: Schema.optionalKey(Schema.Boolean),
  }),
  success: FinePrReviewReplyResult,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

const FinePrReviewStatusTool = Tool.make("fine_pr_review_status", {
  ...shared,
  description:
    "Inspect configured Bitbucket Data Center PR review accounts, deployment-side watch rules, and processed/seeded scan deduplication records, with an optional immediate poll (`pollNow: true`).",
  parameters: Schema.Struct({
    pollNow: Schema.optionalKey(Schema.Boolean),
  }),
  success: FinePrReviewStatusResult,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

const FineSelfIterationOverviewTool = Tool.make("fine_self_iteration_overview", {
  ...shared,
  description:
    "Inspect FineCode self-iteration schedule config, discovered workflow/habit proposals, recent history scans, and active self-development runs.",
  // Omit `parameters` so Tool.make uses Tool.EmptyParams (`type: "object"` JSON Schema); Schema.Struct({}) breaks MCP registration.
  success: FineSelfIterationOverviewResult,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false);

const FineSelfIterationRecordProposalsTool = Tool.make("fine_self_iteration_record_proposals", {
  ...shared,
  description:
    "Record structured workflow/habit improvement proposals discovered from historical sessions, deduplicated by fingerprint, and settle the active scan run.",
  parameters: Schema.Struct({
    scanRunId: Schema.optionalKey(TrimmedNonEmptyString),
    summary: Schema.optionalKey(TrimmedString),
    proposals: Schema.Array(FineSelfIterationProposalDraft),
  }),
  success: FineSelfIterationRecordProposalsResult,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false);

const FineSelfIterationCompleteDevTool = Tool.make("fine_self_iteration_complete_dev", {
  ...shared,
  description:
    "Report completion (or failure) of an approved FineCode self-iteration development run after verification and desktop build.",
  parameters: Schema.Struct({
    proposalId: TrimmedNonEmptyString,
    status: Schema.Literals(["ready", "failed"]),
    summary: TrimmedNonEmptyString,
    error: Schema.optionalKey(TrimmedString),
  }),
  success: FineSelfIterationOverviewResult,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false);

export const FineCodeToolkit = Toolkit.make(
  FinePluginInspectTool,
  FineSearchKnowledgeTool,
  FinePluginVerifyBuildTool,
  FinePluginDeployTool,
  FineHostLogsTool,
  FineDockerStatusTool,
  FineDockerDeployTool,
  FineDockerUpgradeJarsTool,
  FineDockerUpgradeDoraTool,
  FineJiraListTasksTool,
  FineJiraGetIssueTool,
  FineJiraCreateMetaTool,
  FineJiraCreateIssueTool,
  FineJiraCommentTool,
  FineJiraUploadAttachmentsTool,
  FineJiraTransitionTool,
  FineJiraListWorklogsTool,
  FineJiraAddWorklogTool,
  FineJiraRunDailyWorklogTool,
  FineJiraRoundUpdateTool,
  FineJiraBindThreadTool,
  FineCrmBiStatusTool,
  FineCrmBiListReportsTool,
  FineCrmBiListDatasetsTool,
  FineCrmBiInspectDashboardTool,
  FineCrmBiPreviewDatasetTool,
  FineCrmBiQueryApiTool,
  FinePrReviewInspectTool,
  FinePrReviewReplyTool,
  FinePrReviewStatusTool,
  FineSelfIterationOverviewTool,
  FineSelfIterationRecordProposalsTool,
  FineSelfIterationCompleteDevTool,
);
