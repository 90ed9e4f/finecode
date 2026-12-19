import * as Schema from "effect/Schema";

import { ProjectId, ThreadId, TrimmedNonEmptyString, TrimmedString } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";

export const FinePluginProductKind = Schema.Literals(["finebi-7.0", "finereport-11.0", "fdl-5.0"]);
export type FinePluginProductKind = typeof FinePluginProductKind.Type;

export const FinePluginTemplateKind = Schema.Literals([
  "bi-fullstack",
  "bi-chart",
  "bi-open-api",
  "backend-spi",
]);
export type FinePluginTemplateKind = typeof FinePluginTemplateKind.Type;

export const FinePluginPersistenceKind = Schema.Literals(["none", "finedb", "both"]);
export type FinePluginPersistenceKind = typeof FinePluginPersistenceKind.Type;

export const FineToolchainCheckItem = Schema.Struct({
  name: Schema.String,
  available: Schema.Boolean,
  version: Schema.NullOr(Schema.String),
  hint: Schema.NullOr(Schema.String),
});
export type FineToolchainCheckItem = typeof FineToolchainCheckItem.Type;

export const FineToolchainDoctorResult = Schema.Struct({
  items: Schema.Array(FineToolchainCheckItem),
  defaultProjectsRoot: Schema.NullOr(Schema.String),
});
export type FineToolchainDoctorResult = typeof FineToolchainDoctorResult.Type;

export const FinePluginScaffoldInput = Schema.Struct({
  template: FinePluginTemplateKind,
  product: FinePluginProductKind,
  moduleName: TrimmedNonEmptyString,
  pluginId: TrimmedNonEmptyString,
  displayName: TrimmedNonEmptyString,
  javaPackage: TrimmedNonEmptyString,
  parentDirectory: Schema.optionalKey(TrimmedString),
  includeConfigClass: Schema.Boolean,
  includePersistence: FinePluginPersistenceKind,
  includeLocale: Schema.Boolean,
});
export type FinePluginScaffoldInput = typeof FinePluginScaffoldInput.Type;

export const FinePluginScaffoldResult = Schema.Struct({
  projectId: ProjectId,
  workspaceRoot: TrimmedNonEmptyString,
  pluginId: TrimmedNonEmptyString,
  createdFiles: Schema.Array(Schema.String),
});
export type FinePluginScaffoldResult = typeof FinePluginScaffoldResult.Type;

export const FinePluginExtensionPoint = Schema.Struct({
  section: Schema.String,
  tag: Schema.String,
  className: Schema.String,
});
export type FinePluginExtensionPoint = typeof FinePluginExtensionPoint.Type;

export const FinePluginManifestSummary = Schema.Struct({
  isPluginProject: Schema.Boolean,
  pluginXmlPath: Schema.NullOr(Schema.String),
  pluginId: Schema.NullOr(Schema.String),
  name: Schema.NullOr(Schema.String),
  version: Schema.NullOr(Schema.String),
  envVersion: Schema.NullOr(Schema.String),
  javaPackagePrefix: Schema.NullOr(Schema.String),
  extensionPoints: Schema.Array(FinePluginExtensionPoint),
  frontendDirs: Schema.Array(Schema.String),
  hasT3Json: Schema.Boolean,
  hasFineCodeChecks: Schema.Boolean,
});
export type FinePluginManifestSummary = typeof FinePluginManifestSummary.Type;

export const FineHostMode = Schema.Literals(["docker", "local", "remote"]);
export type FineHostMode = typeof FineHostMode.Type;

export const FineHostLogSource = Schema.Literals(["app", "finebi", "ai", "parser"]);
export type FineHostLogSource = typeof FineHostLogSource.Type;

export const FineDockerConfig = Schema.Struct({
  composeFilePath: TrimmedString,
  composeProjectName: TrimmedString,
  sharedInfraComposePath: TrimmedString,
  finebiServiceName: TrimmedString,
  finebiContainerName: TrimmedString,
  finebiImage: TrimmedString,
  webrootVolumeName: TrimmedString,
  containerWebrootPath: TrimmedString,
  aiServiceName: TrimmedString,
  aiContainerName: TrimmedString,
  aiHealthUrl: TrimmedString,
  aiImage: TrimmedString,
  parserServiceName: TrimmedString,
  parserContainerName: TrimmedString,
  parserHealthUrl: TrimmedString,
  parserImage: TrimmedString,
  doraCallbackAddress: TrimmedString,
});
export type FineDockerConfig = typeof FineDockerConfig.Type;

export const FineHostEnvironment = Schema.Struct({
  id: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  mode: FineHostMode,
  serverUrl: TrimmedString,
  localWebrootPath: TrimmedString,
  testDashboardPath: TrimmedString,
  username: TrimmedString,
  hasPassword: Schema.Boolean,
  logPackageFilter: TrimmedString,
  docker: FineDockerConfig,
});
export type FineHostEnvironment = typeof FineHostEnvironment.Type;

export const FineHostProfile = Schema.Struct({
  mode: FineHostMode,
  serverUrl: TrimmedString,
  localWebrootPath: TrimmedString,
  testDashboardPath: TrimmedString,
  username: TrimmedString,
  hasPassword: Schema.Boolean,
  logPackageFilter: TrimmedString,
});
export type FineHostProfile = typeof FineHostProfile.Type;

export const FineHarnessStatus = Schema.Struct({
  managedDir: Schema.String,
  remoteGitUrl: Schema.String,
  lastSyncedAt: Schema.NullOr(Schema.String),
  commitSha: Schema.NullOr(Schema.String),
  skillCount: Schema.Number,
  ruleCount: Schema.Number,
  knowledgeEntryCount: Schema.Number,
});
export type FineHarnessStatus = typeof FineHarnessStatus.Type;

export const FineProjectStatusInput = Schema.Struct({
  projectId: ProjectId,
  cwd: Schema.optionalKey(TrimmedString),
  threadId: Schema.optionalKey(ThreadId),
  environmentId: Schema.optionalKey(TrimmedNonEmptyString),
});
export type FineProjectStatusInput = typeof FineProjectStatusInput.Type;

export const FineProjectStatusResult = Schema.Struct({
  manifest: FinePluginManifestSummary,
  hostProfile: FineHostProfile,
  environments: Schema.Array(FineHostEnvironment),
  defaultEnvironmentId: Schema.NullOr(Schema.String),
  activeEnvironmentId: Schema.NullOr(Schema.String),
  buildCommand: Schema.optionalKey(TrimmedString),
  harness: FineHarnessStatus,
});
export type FineProjectStatusResult = typeof FineProjectStatusResult.Type;

export const FineProjectBuildConfigUpdateInput = Schema.Struct({
  projectId: ProjectId,
  buildCommand: TrimmedString,
});
export type FineProjectBuildConfigUpdateInput = typeof FineProjectBuildConfigUpdateInput.Type;

export const FineProjectBuildConfigResult = Schema.Struct({
  buildCommand: TrimmedString,
});
export type FineProjectBuildConfigResult = typeof FineProjectBuildConfigResult.Type;

export const FineHostProfileUpdateInput = Schema.Struct({
  projectId: ProjectId,
  environmentId: Schema.optionalKey(TrimmedNonEmptyString),
  mode: FineHostMode,
  serverUrl: TrimmedString,
  localWebrootPath: TrimmedString,
  testDashboardPath: TrimmedString,
  username: TrimmedString,
  password: Schema.optionalKey(Schema.String),
  clearPassword: Schema.optionalKey(Schema.Boolean),
  logPackageFilter: TrimmedString,
});
export type FineHostProfileUpdateInput = typeof FineHostProfileUpdateInput.Type;

export const FineHostEnvironmentUpsertInput = Schema.Struct({
  projectId: ProjectId,
  id: Schema.optionalKey(TrimmedNonEmptyString),
  name: TrimmedNonEmptyString,
  mode: FineHostMode,
  serverUrl: TrimmedString,
  localWebrootPath: TrimmedString,
  testDashboardPath: TrimmedString,
  username: TrimmedString,
  password: Schema.optionalKey(Schema.String),
  clearPassword: Schema.optionalKey(Schema.Boolean),
  logPackageFilter: TrimmedString,
  setAsDefault: Schema.optionalKey(Schema.Boolean),
  docker: FineDockerConfig,
});
export type FineHostEnvironmentUpsertInput = typeof FineHostEnvironmentUpsertInput.Type;

export const FineHostEnvironmentDeleteInput = Schema.Struct({
  projectId: ProjectId,
  environmentId: TrimmedNonEmptyString,
});
export type FineHostEnvironmentDeleteInput = typeof FineHostEnvironmentDeleteInput.Type;

export const FineHostEnvironmentSetDefaultInput = Schema.Struct({
  projectId: ProjectId,
  environmentId: TrimmedNonEmptyString,
});
export type FineHostEnvironmentSetDefaultInput = typeof FineHostEnvironmentSetDefaultInput.Type;

export const FineHostThreadSelectInput = Schema.Struct({
  projectId: ProjectId,
  threadId: ThreadId,
  environmentId: Schema.NullOr(TrimmedNonEmptyString),
});
export type FineHostThreadSelectInput = typeof FineHostThreadSelectInput.Type;

export const FineHostEnvironmentListResult = Schema.Struct({
  environments: Schema.Array(FineHostEnvironment),
  defaultEnvironmentId: Schema.NullOr(Schema.String),
  activeEnvironmentId: Schema.NullOr(Schema.String),
});
export type FineHostEnvironmentListResult = typeof FineHostEnvironmentListResult.Type;

export const FineHostParseComposeInput = Schema.Struct({
  composeFilePath: TrimmedNonEmptyString,
});
export type FineHostParseComposeInput = typeof FineHostParseComposeInput.Type;

export const FineHostParseComposeResult = Schema.Struct({
  suggestedName: Schema.String,
  serverUrl: Schema.String,
  docker: FineDockerConfig,
  detectedServices: Schema.Array(Schema.String),
});
export type FineHostParseComposeResult = typeof FineHostParseComposeResult.Type;

export const FineDockerServiceRuntime = Schema.Struct({
  service: Schema.String,
  containerName: Schema.String,
  state: Schema.String,
  health: Schema.NullOr(Schema.String),
  image: Schema.String,
  ports: Schema.String,
});
export type FineDockerServiceRuntime = typeof FineDockerServiceRuntime.Type;

export const FineDockerStackStatusInput = Schema.Struct({
  projectId: ProjectId,
  environmentId: Schema.optionalKey(TrimmedNonEmptyString),
  threadId: Schema.optionalKey(ThreadId),
});
export type FineDockerStackStatusInput = typeof FineDockerStackStatusInput.Type;

export const FineDockerStackStatusResult = Schema.Struct({
  environmentId: Schema.String,
  environmentName: Schema.String,
  dockerAvailable: Schema.Boolean,
  composeFileExists: Schema.Boolean,
  services: Schema.Array(FineDockerServiceRuntime),
  finebiHealthy: Schema.Boolean,
  aiHealthy: Schema.NullOr(Schema.Boolean),
  parserHealthy: Schema.NullOr(Schema.Boolean),
  summary: Schema.String,
});
export type FineDockerStackStatusResult = typeof FineDockerStackStatusResult.Type;

export const FineDockerStackActionInput = Schema.Struct({
  projectId: ProjectId,
  environmentId: Schema.optionalKey(TrimmedNonEmptyString),
  threadId: Schema.optionalKey(ThreadId),
  includeSharedInfra: Schema.optionalKey(Schema.Boolean),
});
export type FineDockerStackActionInput = typeof FineDockerStackActionInput.Type;

export const FineDockerStackActionResult = Schema.Struct({
  ok: Schema.Boolean,
  action: Schema.Literals(["deploy", "stop", "restart"]),
  steps: Schema.Array(Schema.String),
  status: FineDockerStackStatusResult,
  errorMessage: Schema.NullOr(Schema.String),
});
export type FineDockerStackActionResult = typeof FineDockerStackActionResult.Type;

export const FineDockerUpgradeJarsInput = Schema.Struct({
  projectId: ProjectId,
  environmentId: Schema.optionalKey(TrimmedNonEmptyString),
  threadId: Schema.optionalKey(ThreadId),
  sourceJarDir: TrimmedNonEmptyString,
  allowExtra: Schema.optionalKey(Schema.Boolean),
  restartAfter: Schema.optionalKey(Schema.Boolean),
});
export type FineDockerUpgradeJarsInput = typeof FineDockerUpgradeJarsInput.Type;

export const FineDockerUpgradeJarsResult = Schema.Struct({
  ok: Schema.Boolean,
  versionBi: Schema.NullOr(Schema.String),
  jarCount: Schema.Number,
  backupDir: Schema.NullOr(Schema.String),
  sha256Verified: Schema.Boolean,
  steps: Schema.Array(Schema.String),
  errorMessage: Schema.NullOr(Schema.String),
});
export type FineDockerUpgradeJarsResult = typeof FineDockerUpgradeJarsResult.Type;

export const FineDockerUpgradeDoraInput = Schema.Struct({
  projectId: ProjectId,
  environmentId: Schema.optionalKey(TrimmedNonEmptyString),
  threadId: Schema.optionalKey(ThreadId),
  aiImage: Schema.optionalKey(TrimmedString),
  parserImage: Schema.optionalKey(TrimmedString),
  aiArchivePath: Schema.optionalKey(TrimmedString),
  parserArchivePath: Schema.optionalKey(TrimmedString),
  dataAgentPluginZipPath: Schema.optionalKey(TrimmedString),
  verifyCallback: Schema.optionalKey(Schema.Boolean),
});
export type FineDockerUpgradeDoraInput = typeof FineDockerUpgradeDoraInput.Type;

export const FineDockerUpgradeDoraResult = Schema.Struct({
  ok: Schema.Boolean,
  backupComposePath: Schema.NullOr(Schema.String),
  aiImage: Schema.NullOr(Schema.String),
  parserImage: Schema.NullOr(Schema.String),
  pluginVersion: Schema.NullOr(Schema.String),
  fineAiVersion: Schema.NullOr(Schema.String),
  versionMatched: Schema.NullOr(Schema.Boolean),
  steps: Schema.Array(Schema.String),
  errorMessage: Schema.NullOr(Schema.String),
});
export type FineDockerUpgradeDoraResult = typeof FineDockerUpgradeDoraResult.Type;

export const FineHostProbeInput = Schema.Struct({
  projectId: ProjectId,
  environmentId: Schema.optionalKey(TrimmedNonEmptyString),
  threadId: Schema.optionalKey(ThreadId),
});
export type FineHostProbeInput = typeof FineHostProbeInput.Type;

export const FineHostProbeResult = Schema.Struct({
  reachable: Schema.Boolean,
  statusCode: Schema.NullOr(Schema.Number),
  latencyMs: Schema.Number,
  localLogFileFound: Schema.Boolean,
  aiReachable: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  parserReachable: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  summary: Schema.String,
});
export type FineHostProbeResult = typeof FineHostProbeResult.Type;

export const FinePluginBootstrapInput = Schema.Struct({
  projectId: ProjectId,
  cwd: Schema.optionalKey(TrimmedString),
});
export type FinePluginBootstrapInput = typeof FinePluginBootstrapInput.Type;

export const FinePluginBootstrapResult = Schema.Struct({
  writtenFiles: Schema.Array(Schema.String),
  manifest: FinePluginManifestSummary,
});
export type FinePluginBootstrapResult = typeof FinePluginBootstrapResult.Type;

export const FinePluginVerifyIssue = Schema.Struct({
  severity: Schema.Literals(["error", "warning"]),
  rule: Schema.String,
  file: Schema.String,
  message: Schema.String,
});
export type FinePluginVerifyIssue = typeof FinePluginVerifyIssue.Type;

export const FinePluginVerifyBuildInput = Schema.Struct({
  projectId: ProjectId,
  cwd: Schema.optionalKey(TrimmedString),
  skipGradleBuild: Schema.optionalKey(Schema.Boolean),
  buildCommand: Schema.optionalKey(TrimmedString),
});
export type FinePluginVerifyBuildInput = typeof FinePluginVerifyBuildInput.Type;

export const FinePluginVerifyBuildResult = Schema.Struct({
  ok: Schema.Boolean,
  issues: Schema.Array(FinePluginVerifyIssue),
  artifactZipPath: Schema.NullOr(Schema.String),
  buildOutputTail: Schema.String,
  durationMs: Schema.Number,
});
export type FinePluginVerifyBuildResult = typeof FinePluginVerifyBuildResult.Type;

export const FinePluginDeployInput = Schema.Struct({
  projectId: ProjectId,
  cwd: Schema.optionalKey(TrimmedString),
  environmentId: Schema.optionalKey(TrimmedNonEmptyString),
  threadId: Schema.optionalKey(ThreadId),
  rebuildFirst: Schema.Boolean,
});
export type FinePluginDeployInput = typeof FinePluginDeployInput.Type;

export const FinePluginDeployResult = Schema.Struct({
  ok: Schema.Boolean,
  mode: FineHostMode,
  artifactZipPath: Schema.NullOr(Schema.String),
  previewUrl: Schema.NullOr(Schema.String),
  steps: Schema.Array(Schema.String),
  errorMessage: Schema.NullOr(Schema.String),
});
export type FinePluginDeployResult = typeof FinePluginDeployResult.Type;

export const FineHostLogsInput = Schema.Struct({
  projectId: ProjectId,
  environmentId: Schema.optionalKey(TrimmedNonEmptyString),
  threadId: Schema.optionalKey(ThreadId),
  source: Schema.optionalKey(FineHostLogSource),
  maxEntries: Schema.optionalKey(Schema.Number),
  filterOverride: Schema.optionalKey(TrimmedString),
});
export type FineHostLogsInput = typeof FineHostLogsInput.Type;

export const FineHostLogEntry = Schema.Struct({
  timestamp: Schema.String,
  level: Schema.String,
  summary: Schema.String,
  stackTrace: Schema.String,
});
export type FineHostLogEntry = typeof FineHostLogEntry.Type;

export const FineHostLogsResult = Schema.Struct({
  logPath: Schema.NullOr(Schema.String),
  source: Schema.optionalKey(FineHostLogSource),
  packageFilter: Schema.String,
  entries: Schema.Array(FineHostLogEntry),
});
export type FineHostLogsResult = typeof FineHostLogsResult.Type;

export const FineHarnessSyncInput = Schema.Struct({
  remoteGitUrl: Schema.optionalKey(TrimmedString),
  projectId: Schema.optionalKey(ProjectId),
});
export type FineHarnessSyncInput = typeof FineHarnessSyncInput.Type;

export const FineKnowledgeDomain = Schema.Literals(["all", "extension", "api", "frontend"]);
export type FineKnowledgeDomain = typeof FineKnowledgeDomain.Type;

export const FineKnowledgeSearchInput = Schema.Struct({
  query: TrimmedNonEmptyString,
  domain: FineKnowledgeDomain,
  limit: Schema.optionalKey(Schema.Number),
});
export type FineKnowledgeSearchInput = typeof FineKnowledgeSearchInput.Type;

export const FineKnowledgeHit = Schema.Struct({
  domain: Schema.Literals(["extension", "api", "frontend"]),
  title: Schema.String,
  subtitle: Schema.String,
  snippet: Schema.String,
});
export type FineKnowledgeHit = typeof FineKnowledgeHit.Type;

export const FineKnowledgeSearchResult = Schema.Struct({
  hits: Schema.Array(FineKnowledgeHit),
});
export type FineKnowledgeSearchResult = typeof FineKnowledgeSearchResult.Type;

export const FineJiraAuthType = Schema.Literals(["basic", "cookie"]);
export type FineJiraAuthType = typeof FineJiraAuthType.Type;

export const FineJiraAccountStatus = Schema.Literals([
  "unverified",
  "connected",
  "auth_expired",
  "error",
]);
export type FineJiraAccountStatus = typeof FineJiraAccountStatus.Type;

export const FineJiraStatusCategory = Schema.Literals(["todo", "in_progress", "done"]);
export type FineJiraStatusCategory = typeof FineJiraStatusCategory.Type;

export const FineJiraWorkflowKind = Schema.Literals(["bug", "feature"]);
export type FineJiraWorkflowKind = typeof FineJiraWorkflowKind.Type;

export const FineJiraTaskCategory = Schema.Literals([
  "feature",
  "refactor",
  "enhancement",
  "spike",
  "experiment",
]);
export type FineJiraTaskCategory = typeof FineJiraTaskCategory.Type;

export const FineJiraAccount = Schema.Struct({
  id: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  baseUrl: TrimmedNonEmptyString,
  authType: FineJiraAuthType,
  username: TrimmedString,
  hasSecret: Schema.Boolean,
  status: FineJiraAccountStatus,
  viewerUsername: Schema.NullOr(Schema.String),
  viewerDisplayName: Schema.NullOr(Schema.String),
  lastCheckedAt: Schema.NullOr(Schema.String),
  lastError: Schema.NullOr(Schema.String),
});
export type FineJiraAccount = typeof FineJiraAccount.Type;

export const FineJiraAccountUpsertInput = Schema.Struct({
  id: Schema.optionalKey(TrimmedNonEmptyString),
  name: TrimmedNonEmptyString,
  baseUrl: TrimmedNonEmptyString,
  authType: FineJiraAuthType,
  username: TrimmedString,
  secret: Schema.optionalKey(Schema.String),
  clearSecret: Schema.optionalKey(Schema.Boolean),
});
export type FineJiraAccountUpsertInput = typeof FineJiraAccountUpsertInput.Type;

export const FineJiraAccountIdInput = Schema.Struct({
  accountId: TrimmedNonEmptyString,
});
export type FineJiraAccountIdInput = typeof FineJiraAccountIdInput.Type;

export const FineJiraFavouriteFilter = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  jql: Schema.String,
  viewUrl: Schema.NullOr(Schema.String),
});
export type FineJiraFavouriteFilter = typeof FineJiraFavouriteFilter.Type;

export const FineJiraFavouriteFiltersResult = Schema.Struct({
  filters: Schema.Array(FineJiraFavouriteFilter),
});
export type FineJiraFavouriteFiltersResult = typeof FineJiraFavouriteFiltersResult.Type;

export const FineJiraProjectRule = Schema.Struct({
  id: TrimmedNonEmptyString,
  projectId: ProjectId,
  accountId: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  jql: TrimmedNonEmptyString,
  enabled: Schema.Boolean,
  pollIntervalSeconds: Schema.Number,
  notifyOnNew: Schema.Boolean,
  autoTransitionName: Schema.NullOr(Schema.String),
  workflowKind: Schema.optionalKey(FineJiraWorkflowKind),
  docDir: Schema.optionalKey(TrimmedString),
  lastPolledAt: Schema.NullOr(Schema.String),
  lastError: Schema.NullOr(Schema.String),
  matchCount: Schema.Number,
});
export type FineJiraProjectRule = typeof FineJiraProjectRule.Type;

export const FineJiraRuleUpsertInput = Schema.Struct({
  id: Schema.optionalKey(TrimmedNonEmptyString),
  projectId: ProjectId,
  accountId: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  jql: TrimmedNonEmptyString,
  enabled: Schema.Boolean,
  pollIntervalSeconds: Schema.Number,
  notifyOnNew: Schema.Boolean,
  autoTransitionName: Schema.NullOr(Schema.String),
  workflowKind: Schema.optionalKey(FineJiraWorkflowKind),
  docDir: Schema.optionalKey(TrimmedString),
});
export type FineJiraRuleUpsertInput = typeof FineJiraRuleUpsertInput.Type;

export const FineJiraRuleIdInput = Schema.Struct({
  ruleId: TrimmedNonEmptyString,
});
export type FineJiraRuleIdInput = typeof FineJiraRuleIdInput.Type;

export const FineJiraTaskSummary = Schema.Struct({
  key: Schema.String,
  summary: Schema.String,
  status: Schema.String,
  statusCategory: FineJiraStatusCategory,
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
export type FineJiraTaskSummary = typeof FineJiraTaskSummary.Type;

export const FineJiraTestJqlInput = Schema.Struct({
  accountId: TrimmedNonEmptyString,
  jql: TrimmedNonEmptyString,
  maxResults: Schema.optionalKey(Schema.Number),
});
export type FineJiraTestJqlInput = typeof FineJiraTestJqlInput.Type;

export const FineJiraTestJqlResult = Schema.Struct({
  total: Schema.Number,
  items: Schema.Array(FineJiraTaskSummary),
});
export type FineJiraTestJqlResult = typeof FineJiraTestJqlResult.Type;

export const FineJiraRoundStepId = Schema.Literals([
  "worktree",
  "reproduce",
  "fix",
  "feature_design",
  "dev_doc",
  "implement",
  "verify",
  "report",
  "user_doc",
  "scan",
  "confirm_merge",
  "check_release",
  "check_feature",
  "merge_push",
  "transition",
  "cleanup",
]);
export type FineJiraRoundStepId = typeof FineJiraRoundStepId.Type;

export const FineJiraRoundStepStatus = Schema.Literals([
  "todo",
  "running",
  "done",
  "paused",
  "failed",
  "skipped",
]);
export type FineJiraRoundStepStatus = typeof FineJiraRoundStepStatus.Type;

export const FineJiraRoundStatus = Schema.Literals([
  "pending",
  "running",
  "paused",
  "failed",
  "completed",
  "archived",
]);
export type FineJiraRoundStatus = typeof FineJiraRoundStatus.Type;

export const FineJiraRoundTrigger = Schema.Literals(["new", "reopened"]);
export type FineJiraRoundTrigger = typeof FineJiraRoundTrigger.Type;

export const FineJiraRoundGateKind = Schema.Literals([
  "dirty_release",
  "dirty_feature",
  "confirm_merge_feature",
  "cannot_reproduce",
  "push_or_transition_failed",
  "manual_confirm",
]);
export type FineJiraRoundGateKind = typeof FineJiraRoundGateKind.Type;

export const FineJiraDirtyFile = Schema.Struct({
  status: Schema.Literals(["staged", "unstaged", "untracked"]),
  path: Schema.String,
});
export type FineJiraDirtyFile = typeof FineJiraDirtyFile.Type;

export const FineJiraRoundGate = Schema.Struct({
  kind: FineJiraRoundGateKind,
  title: Schema.String,
  detail: Schema.NullOr(Schema.String),
  stepId: Schema.NullOr(FineJiraRoundStepId),
  dirtyFiles: Schema.Array(FineJiraDirtyFile),
});
export type FineJiraRoundGate = typeof FineJiraRoundGate.Type;

export const FineJiraRoundStepState = Schema.Struct({
  id: FineJiraRoundStepId,
  status: FineJiraRoundStepStatus,
  meta: Schema.NullOr(Schema.String),
  detail: Schema.NullOr(Schema.String),
});
export type FineJiraRoundStepState = typeof FineJiraRoundStepState.Type;

export const FineJiraBugRound = Schema.Struct({
  roundNumber: Schema.Number,
  workflowKind: Schema.optionalKey(FineJiraWorkflowKind),
  trigger: FineJiraRoundTrigger,
  status: FineJiraRoundStatus,
  baseBranch: Schema.String,
  docDir: Schema.optionalKey(Schema.NullOr(Schema.String)),
  docPaths: Schema.optionalKey(Schema.Array(Schema.String)),
  experimentBranch: Schema.optionalKey(Schema.NullOr(Schema.String)),
  worklogActive: Schema.optionalKey(Schema.Boolean),
  handedOffTo: Schema.optionalKey(Schema.NullOr(Schema.String)),
  worktreePath: Schema.NullOr(Schema.String),
  threadId: Schema.NullOr(ThreadId),
  threadTitle: Schema.NullOr(Schema.String),
  currentStep: Schema.NullOr(FineJiraRoundStepId),
  steps: Schema.Array(FineJiraRoundStepState),
  gate: Schema.NullOr(FineJiraRoundGate),
  commitSha: Schema.NullOr(Schema.String),
  commentId: Schema.NullOr(Schema.String),
  attachmentNames: Schema.Array(Schema.String),
  highRiskCount: Schema.NullOr(Schema.Number),
  startedAt: Schema.String,
  updatedAt: Schema.String,
  archivedAt: Schema.NullOr(Schema.String),
});
export type FineJiraBugRound = typeof FineJiraBugRound.Type;

export const FineJiraStartRoundInput = Schema.Struct({
  accountId: TrimmedNonEmptyString,
  issueKey: TrimmedNonEmptyString,
  workflowKind: Schema.optionalKey(FineJiraWorkflowKind),
  baseBranch: Schema.optionalKey(TrimmedString),
  docDir: Schema.optionalKey(TrimmedString),
  trigger: Schema.optionalKey(FineJiraRoundTrigger),
  threadId: Schema.optionalKey(ThreadId),
  threadTitle: Schema.optionalKey(TrimmedString),
  worktreePath: Schema.optionalKey(TrimmedString),
});
export type FineJiraStartRoundInput = typeof FineJiraStartRoundInput.Type;

export const FineJiraUpdateRoundStepInput = Schema.Struct({
  id: FineJiraRoundStepId,
  status: FineJiraRoundStepStatus,
  meta: Schema.optionalKey(Schema.NullOr(Schema.String)),
  detail: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
export type FineJiraUpdateRoundStepInput = typeof FineJiraUpdateRoundStepInput.Type;

export const FineJiraUpdateRoundInput = Schema.Struct({
  accountId: TrimmedNonEmptyString,
  issueKey: TrimmedNonEmptyString,
  roundNumber: Schema.optionalKey(Schema.Number),
  workflowKind: Schema.optionalKey(FineJiraWorkflowKind),
  status: Schema.optionalKey(FineJiraRoundStatus),
  currentStep: Schema.optionalKey(Schema.NullOr(FineJiraRoundStepId)),
  rewindToStep: Schema.optionalKey(FineJiraRoundStepId),
  rewindReason: Schema.optionalKey(Schema.NullOr(Schema.String)),
  stepUpdates: Schema.optionalKey(Schema.Array(FineJiraUpdateRoundStepInput)),
  gate: Schema.optionalKey(Schema.NullOr(FineJiraRoundGate)),
  clearGate: Schema.optionalKey(Schema.Boolean),
  worktreePath: Schema.optionalKey(Schema.NullOr(Schema.String)),
  threadId: Schema.optionalKey(Schema.NullOr(ThreadId)),
  threadTitle: Schema.optionalKey(Schema.NullOr(Schema.String)),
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
});
export type FineJiraUpdateRoundInput = typeof FineJiraUpdateRoundInput.Type;

export const FineJiraWorklogConfig = Schema.Struct({
  enabled: Schema.Boolean,
  accountId: TrimmedNonEmptyString,
  hour: Schema.Number,
  minute: Schema.Number,
  workdaysOnly: Schema.Boolean,
  targetDailyHours: Schema.Number,
  granularityMinutes: Schema.Number,
  fallbackIssueKey: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
export type FineJiraWorklogConfig = typeof FineJiraWorklogConfig.Type;

export const FineJiraWorklogDraftItem = Schema.Struct({
  issueKey: Schema.String,
  summary: Schema.String,
  timeSpentSeconds: Schema.Number,
  comment: Schema.String,
  status: Schema.Literals(["pending", "posted", "failed"]),
  error: Schema.NullOr(Schema.String),
});
export type FineJiraWorklogDraftItem = typeof FineJiraWorklogDraftItem.Type;

export const FineJiraWorklogPendingDraft = Schema.Struct({
  dateKey: Schema.String,
  accountId: Schema.String,
  createdAt: Schema.String,
  error: Schema.NullOr(Schema.String),
  items: Schema.Array(FineJiraWorklogDraftItem),
});
export type FineJiraWorklogPendingDraft = typeof FineJiraWorklogPendingDraft.Type;

export const FineJiraWorklogStatus = Schema.Struct({
  config: FineJiraWorklogConfig,
  lastRunDate: Schema.NullOr(Schema.String),
  lastRunAt: Schema.NullOr(Schema.String),
  lastRunStatus: Schema.Literals(["idle", "ok", "skipped_full", "skipped_no_tasks", "failed"]),
  lastRunSummary: Schema.NullOr(Schema.String),
  loggedTodaySeconds: Schema.Number,
  pendingDraft: Schema.NullOr(FineJiraWorklogPendingDraft),
});
export type FineJiraWorklogStatus = typeof FineJiraWorklogStatus.Type;

export const FineJiraInboxItem = Schema.Struct({
  ...FineJiraTaskSummary.fields,
  accountId: Schema.String,
  accountName: Schema.String,
  siteHost: Schema.String,
  ruleId: Schema.String,
  ruleName: Schema.String,
  projectId: ProjectId,
  workflowKind: Schema.optionalKey(FineJiraWorkflowKind),
  docDir: Schema.optionalKey(Schema.NullOr(Schema.String)),
  isUnread: Schema.Boolean,
  unreadReason: Schema.NullOr(Schema.Literals(["new", "updated"])),
  linkedThreadIds: Schema.Array(ThreadId),
  rounds: Schema.optionalKey(Schema.Array(FineJiraBugRound)),
});
export type FineJiraInboxItem = typeof FineJiraInboxItem.Type;

export const FineJiraOverviewInput = Schema.Struct({
  projectId: Schema.optionalKey(ProjectId),
});
export type FineJiraOverviewInput = typeof FineJiraOverviewInput.Type;

export const FineJiraProjectFeatureProfile = Schema.Struct({
  projectId: ProjectId,
  accountId: TrimmedNonEmptyString,
  parentIssueKey: Schema.NullOr(Schema.String),
  parentIssueSummary: Schema.NullOr(Schema.String),
  projectKey: Schema.NullOr(Schema.String),
  subtaskIssueType: Schema.NullOr(Schema.String),
  baseBranch: TrimmedNonEmptyString,
  docDir: TrimmedNonEmptyString,
  recentTopics: Schema.Array(Schema.String),
  fallbackWorklogIssueKey: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
export type FineJiraProjectFeatureProfile = typeof FineJiraProjectFeatureProfile.Type;

export const FineJiraUpsertFeatureProfileInput = Schema.Struct({
  projectId: ProjectId,
  accountId: TrimmedNonEmptyString,
  parentIssueKey: Schema.NullOr(TrimmedString),
  parentIssueSummary: Schema.optionalKey(Schema.NullOr(TrimmedString)),
  projectKey: Schema.optionalKey(Schema.NullOr(TrimmedString)),
  subtaskIssueType: Schema.optionalKey(Schema.NullOr(TrimmedString)),
  baseBranch: Schema.optionalKey(TrimmedString),
  docDir: Schema.optionalKey(TrimmedString),
  fallbackWorklogIssueKey: Schema.optionalKey(Schema.NullOr(TrimmedString)),
});
export type FineJiraUpsertFeatureProfileInput = typeof FineJiraUpsertFeatureProfileInput.Type;

export const FineJiraDeleteFeatureProfileInput = Schema.Struct({
  projectId: ProjectId,
});
export type FineJiraDeleteFeatureProfileInput = typeof FineJiraDeleteFeatureProfileInput.Type;

export const FineJiraThreadBinding = Schema.Struct({
  threadId: ThreadId,
  accountId: TrimmedNonEmptyString,
  issueKey: TrimmedNonEmptyString,
  summary: Schema.NullOr(Schema.String),
  url: Schema.NullOr(Schema.String),
  workflowKind: FineJiraWorkflowKind,
});
export type FineJiraThreadBinding = typeof FineJiraThreadBinding.Type;

export const FineJiraOverviewResult = Schema.Struct({
  accounts: Schema.Array(FineJiraAccount),
  rules: Schema.Array(FineJiraProjectRule),
  items: Schema.Array(FineJiraInboxItem),
  unreadCount: Schema.Number,
  lastPollCycleAt: Schema.NullOr(Schema.String),
  worklog: Schema.optionalKey(FineJiraWorklogStatus),
  featureProfiles: Schema.optionalKey(Schema.Array(FineJiraProjectFeatureProfile)),
  threadBindings: Schema.optionalKey(Schema.Array(FineJiraThreadBinding)),
});
export type FineJiraOverviewResult = typeof FineJiraOverviewResult.Type;

export const FineJiraPollNowInput = Schema.Struct({
  projectId: Schema.optionalKey(ProjectId),
  ruleId: Schema.optionalKey(TrimmedNonEmptyString),
});
export type FineJiraPollNowInput = typeof FineJiraPollNowInput.Type;

export const FineJiraMarkReadInput = Schema.Struct({
  accountId: Schema.optionalKey(TrimmedNonEmptyString),
  issueKey: Schema.optionalKey(TrimmedNonEmptyString),
  projectId: Schema.optionalKey(ProjectId),
  all: Schema.optionalKey(Schema.Boolean),
});
export type FineJiraMarkReadInput = typeof FineJiraMarkReadInput.Type;

export const FineJiraAttachment = Schema.Struct({
  id: Schema.String,
  filename: Schema.String,
  mimeType: Schema.String,
  size: Schema.Number,
  contentUrl: Schema.String,
  isImage: Schema.Boolean,
  author: Schema.NullOr(Schema.String),
  created: Schema.NullOr(Schema.String),
});
export type FineJiraAttachment = typeof FineJiraAttachment.Type;

export const FineJiraComment = Schema.Struct({
  id: Schema.String,
  author: Schema.NullOr(Schema.String),
  bodyMarkdown: Schema.String,
  created: Schema.String,
  updated: Schema.NullOr(Schema.String),
});
export type FineJiraComment = typeof FineJiraComment.Type;

export const FineJiraTransitionFieldOption = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
});
export type FineJiraTransitionFieldOption = typeof FineJiraTransitionFieldOption.Type;

export const FineJiraTransitionField = Schema.Struct({
  key: Schema.String,
  name: Schema.String,
  required: Schema.Boolean,
  schemaType: Schema.String,
  allowedValues: Schema.Array(FineJiraTransitionFieldOption),
  hasDefaultValue: Schema.Boolean,
});
export type FineJiraTransitionField = typeof FineJiraTransitionField.Type;

export const FineJiraTransition = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  toStatus: Schema.String,
  toCategory: FineJiraStatusCategory,
  fields: Schema.Array(FineJiraTransitionField),
});
export type FineJiraTransition = typeof FineJiraTransition.Type;

export const FineJiraCustomField = Schema.Struct({
  key: Schema.String,
  name: Schema.String,
  value: Schema.String,
});
export type FineJiraCustomField = typeof FineJiraCustomField.Type;

export const FineJiraIssueDetailInput = Schema.Struct({
  accountId: TrimmedNonEmptyString,
  issueKey: TrimmedNonEmptyString,
});
export type FineJiraIssueDetailInput = typeof FineJiraIssueDetailInput.Type;

export const FineJiraIssueDetail = Schema.Struct({
  ...FineJiraTaskSummary.fields,
  accountId: Schema.String,
  accountName: Schema.String,
  projectKey: Schema.String,
  descriptionMarkdown: Schema.String,
  descriptionRaw: Schema.String,
  comments: Schema.Array(FineJiraComment),
  attachments: Schema.Array(FineJiraAttachment),
  transitions: Schema.Array(FineJiraTransition),
  customFields: Schema.Array(FineJiraCustomField),
  linkedThreadIds: Schema.Array(ThreadId),
  rounds: Schema.optionalKey(Schema.Array(FineJiraBugRound)),
});
export type FineJiraIssueDetail = typeof FineJiraIssueDetail.Type;

export const FineJiraAttachmentDataInput = Schema.Struct({
  accountId: TrimmedNonEmptyString,
  contentUrl: TrimmedNonEmptyString,
  filename: Schema.optionalKey(Schema.String),
  mimeType: Schema.optionalKey(Schema.String),
});
export type FineJiraAttachmentDataInput = typeof FineJiraAttachmentDataInput.Type;

export const FineJiraAttachmentDataResult = Schema.Struct({
  filename: Schema.String,
  mimeType: Schema.String,
  dataUrl: Schema.String,
  size: Schema.Number,
});
export type FineJiraAttachmentDataResult = typeof FineJiraAttachmentDataResult.Type;

export const FineJiraUploadAttachmentStatus = Schema.Literals([
  "uploaded",
  "skipped_duplicate",
  "failed",
]);
export type FineJiraUploadAttachmentStatus = typeof FineJiraUploadAttachmentStatus.Type;

export const FineJiraUploadAttachmentItem = Schema.Struct({
  filePath: Schema.String,
  filename: Schema.String,
  status: FineJiraUploadAttachmentStatus,
  attachment: Schema.NullOr(FineJiraAttachment),
  error: Schema.NullOr(Schema.String),
  errorReason: Schema.NullOr(Schema.String),
});
export type FineJiraUploadAttachmentItem = typeof FineJiraUploadAttachmentItem.Type;

export const FineJiraUploadAttachmentsInput = Schema.Struct({
  accountId: TrimmedNonEmptyString,
  issueKey: TrimmedNonEmptyString,
  filePaths: Schema.Array(TrimmedNonEmptyString),
  cwd: Schema.optionalKey(TrimmedString),
  skipExisting: Schema.optionalKey(Schema.Boolean),
});
export type FineJiraUploadAttachmentsInput = typeof FineJiraUploadAttachmentsInput.Type;

export const FineJiraUploadAttachmentsResult = Schema.Struct({
  ok: Schema.Boolean,
  issueKey: Schema.String,
  verified: Schema.Boolean,
  uploadedCount: Schema.Number,
  skippedCount: Schema.Number,
  failedCount: Schema.Number,
  results: Schema.Array(FineJiraUploadAttachmentItem),
  attachments: Schema.Array(FineJiraAttachment),
});
export type FineJiraUploadAttachmentsResult = typeof FineJiraUploadAttachmentsResult.Type;

export const FineJiraAddCommentInput = Schema.Struct({
  accountId: TrimmedNonEmptyString,
  issueKey: TrimmedNonEmptyString,
  body: TrimmedNonEmptyString,
});
export type FineJiraAddCommentInput = typeof FineJiraAddCommentInput.Type;

export const FineJiraTransitionInput = Schema.Struct({
  accountId: TrimmedNonEmptyString,
  issueKey: TrimmedNonEmptyString,
  transitionId: TrimmedNonEmptyString,
  comment: Schema.optionalKey(Schema.String),
  fields: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
});
export type FineJiraTransitionInput = typeof FineJiraTransitionInput.Type;

export const FineJiraAssignInput = Schema.Struct({
  accountId: TrimmedNonEmptyString,
  issueKey: TrimmedNonEmptyString,
  username: Schema.NullOr(Schema.String),
});
export type FineJiraAssignInput = typeof FineJiraAssignInput.Type;

export const FineJiraAssignableUsersInput = Schema.Struct({
  accountId: TrimmedNonEmptyString,
  projectKey: TrimmedNonEmptyString,
  query: Schema.optionalKey(Schema.String),
});
export type FineJiraAssignableUsersInput = typeof FineJiraAssignableUsersInput.Type;

export const FineJiraUserOption = Schema.Struct({
  username: Schema.String,
  displayName: Schema.String,
  emailAddress: Schema.NullOr(Schema.String),
});
export type FineJiraUserOption = typeof FineJiraUserOption.Type;

export const FineJiraAssignableUsersResult = Schema.Struct({
  users: Schema.Array(FineJiraUserOption),
});
export type FineJiraAssignableUsersResult = typeof FineJiraAssignableUsersResult.Type;

export const FineJiraLinkThreadInput = Schema.Struct({
  accountId: Schema.optionalKey(TrimmedNonEmptyString),
  issueKey: TrimmedNonEmptyString,
  threadId: ThreadId,
});
export type FineJiraLinkThreadInput = typeof FineJiraLinkThreadInput.Type;

export const FineJiraUnbindThreadInput = Schema.Struct({
  threadId: ThreadId,
});
export type FineJiraUnbindThreadInput = typeof FineJiraUnbindThreadInput.Type;

export const FineJiraActionOk = Schema.Struct({
  ok: Schema.Boolean,
});
export type FineJiraActionOk = typeof FineJiraActionOk.Type;

export const FineJiraCreateMetaIssueType = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  subtask: Schema.optionalKey(Schema.Boolean),
  fields: Schema.Array(FineJiraTransitionField),
});
export type FineJiraCreateMetaIssueType = typeof FineJiraCreateMetaIssueType.Type;

export const FineJiraCreateMetaProject = Schema.Struct({
  key: Schema.String,
  name: Schema.String,
  issueTypes: Schema.Array(FineJiraCreateMetaIssueType),
});
export type FineJiraCreateMetaProject = typeof FineJiraCreateMetaProject.Type;

export const FineJiraCreateMetaInput = Schema.Struct({
  accountId: TrimmedNonEmptyString,
  projectKey: Schema.optionalKey(TrimmedString),
});
export type FineJiraCreateMetaInput = typeof FineJiraCreateMetaInput.Type;

export const FineJiraCreateMetaResult = Schema.Struct({
  projects: Schema.Array(FineJiraCreateMetaProject),
  priorities: Schema.Array(FineJiraTransitionFieldOption),
});
export type FineJiraCreateMetaResult = typeof FineJiraCreateMetaResult.Type;

export const FineJiraCreateIssueInput = Schema.Struct({
  accountId: TrimmedNonEmptyString,
  projectKey: TrimmedNonEmptyString,
  issueType: TrimmedNonEmptyString,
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
});
export type FineJiraCreateIssueInput = typeof FineJiraCreateIssueInput.Type;

export const FineJiraCreateIssueResult = Schema.Struct({
  key: Schema.String,
  id: Schema.String,
  url: Schema.String,
  summary: Schema.String,
  accountId: Schema.String,
  assigneeUsername: Schema.NullOr(Schema.String),
  parentKey: Schema.optionalKey(Schema.NullOr(Schema.String)),
  status: Schema.String,
});
export type FineJiraCreateIssueResult = typeof FineJiraCreateIssueResult.Type;

export const FineJiraWorklogEntry = Schema.Struct({
  id: Schema.String,
  issueKey: Schema.String,
  authorUsername: Schema.NullOr(Schema.String),
  authorDisplayName: Schema.NullOr(Schema.String),
  started: Schema.String,
  timeSpent: Schema.String,
  timeSpentSeconds: Schema.Number,
  comment: Schema.String,
});
export type FineJiraWorklogEntry = typeof FineJiraWorklogEntry.Type;

export const FineJiraListWorklogsInput = Schema.Struct({
  accountId: TrimmedNonEmptyString,
  issueKey: TrimmedNonEmptyString,
});
export type FineJiraListWorklogsInput = typeof FineJiraListWorklogsInput.Type;

export const FineJiraListWorklogsResult = Schema.Struct({
  issueKey: Schema.String,
  entries: Schema.Array(FineJiraWorklogEntry),
  totalSecondsToday: Schema.Number,
});
export type FineJiraListWorklogsResult = typeof FineJiraListWorklogsResult.Type;

export const FineJiraAddWorklogInput = Schema.Struct({
  accountId: TrimmedNonEmptyString,
  issueKey: TrimmedNonEmptyString,
  timeSpentSeconds: Schema.Number,
  comment: TrimmedNonEmptyString,
  started: Schema.optionalKey(TrimmedString),
  skipIfLoggedToday: Schema.optionalKey(Schema.Boolean),
});
export type FineJiraAddWorklogInput = typeof FineJiraAddWorklogInput.Type;

export const FineJiraAddWorklogResult = Schema.Struct({
  ok: Schema.Boolean,
  entry: Schema.NullOr(FineJiraWorklogEntry),
  skippedDuplicate: Schema.Boolean,
});
export type FineJiraAddWorklogResult = typeof FineJiraAddWorklogResult.Type;

export const FineJiraUpdateWorklogConfigInput = Schema.Struct({
  enabled: Schema.Boolean,
  accountId: TrimmedNonEmptyString,
  hour: Schema.Number,
  minute: Schema.Number,
  workdaysOnly: Schema.Boolean,
  targetDailyHours: Schema.Number,
  granularityMinutes: Schema.optionalKey(Schema.Number),
  fallbackIssueKey: Schema.optionalKey(Schema.NullOr(TrimmedString)),
});
export type FineJiraUpdateWorklogConfigInput = typeof FineJiraUpdateWorklogConfigInput.Type;

export const FineJiraRunWorklogOverrideItem = Schema.Struct({
  issueKey: TrimmedNonEmptyString,
  summary: Schema.optionalKey(Schema.String),
  timeSpentSeconds: Schema.Number,
  comment: TrimmedNonEmptyString,
});
export type FineJiraRunWorklogOverrideItem = typeof FineJiraRunWorklogOverrideItem.Type;

export const FineJiraRunWorklogInput = Schema.Struct({
  accountId: Schema.optionalKey(TrimmedNonEmptyString),
  dryRun: Schema.optionalKey(Schema.Boolean),
  retryPendingDraft: Schema.optionalKey(Schema.Boolean),
  force: Schema.optionalKey(Schema.Boolean),
  overrideItems: Schema.optionalKey(Schema.Array(FineJiraRunWorklogOverrideItem)),
});
export type FineJiraRunWorklogInput = typeof FineJiraRunWorklogInput.Type;

export const FineJiraRunWorklogItemResult = Schema.Struct({
  issueKey: Schema.String,
  summary: Schema.String,
  timeSpentSeconds: Schema.Number,
  comment: Schema.String,
  status: Schema.Literals(["posted", "skipped_duplicate", "planned", "failed"]),
  error: Schema.NullOr(Schema.String),
});
export type FineJiraRunWorklogItemResult = typeof FineJiraRunWorklogItemResult.Type;

export const FineJiraRunWorklogResult = Schema.Struct({
  ok: Schema.Boolean,
  dateKey: Schema.String,
  dryRun: Schema.Boolean,
  loggedBeforeSeconds: Schema.Number,
  allocatedSeconds: Schema.Number,
  entries: Schema.Array(FineJiraRunWorklogItemResult),
  error: Schema.NullOr(Schema.String),
});
export type FineJiraRunWorklogResult = typeof FineJiraRunWorklogResult.Type;

export const FineSkillScope = Schema.Literals(["user", "project"]);
export type FineSkillScope = typeof FineSkillScope.Type;

export const FineSkillSyncMode = Schema.Literals(["symlink", "copy"]);
export type FineSkillSyncMode = typeof FineSkillSyncMode.Type;

export const FineSkillOrigin = Schema.Literals(["managed", "unmanaged", "builtin"]);
export type FineSkillOrigin = typeof FineSkillOrigin.Type;

export const FineSkillBindingKind = Schema.Literals([
  "symlink",
  "copy",
  "external",
  "broken-symlink",
  "inherited",
  "absent",
]);
export type FineSkillBindingKind = typeof FineSkillBindingKind.Type;

export const FineSkillCustomTargetConfig = Schema.Struct({
  id: TrimmedNonEmptyString,
  label: TrimmedNonEmptyString,
  userDir: TrimmedNonEmptyString,
  projectRelativeDir: TrimmedString,
  followsSymlinks: Schema.Boolean,
});
export type FineSkillCustomTargetConfig = typeof FineSkillCustomTargetConfig.Type;

export const FineSkillsConfig = Schema.Struct({
  storeDir: Schema.String,
  defaultStoreDir: Schema.String,
  defaultSyncMode: FineSkillSyncMode,
  customTargets: Schema.Array(FineSkillCustomTargetConfig),
});
export type FineSkillsConfig = typeof FineSkillsConfig.Type;

export const FineSkillTarget = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  isBuiltin: Schema.Boolean,
  isUniversal: Schema.Boolean,
  followsSymlinks: Schema.Boolean,
  compatibleTargetIds: Schema.Array(Schema.String),
  userDir: Schema.String,
  projectRelativeDir: Schema.String,
  resolvedDir: Schema.String,
  detected: Schema.Boolean,
});
export type FineSkillTarget = typeof FineSkillTarget.Type;

export const FineSkillTargetBinding = Schema.Struct({
  targetId: Schema.String,
  kind: FineSkillBindingKind,
  path: Schema.String,
  linkTarget: Schema.NullOr(Schema.String),
  pointsToStore: Schema.Boolean,
  drifted: Schema.Boolean,
  inheritedFromTargetId: Schema.NullOr(Schema.String),
  contentHash: Schema.NullOr(Schema.String),
  updatedAt: Schema.NullOr(Schema.String),
});
export type FineSkillTargetBinding = typeof FineSkillTargetBinding.Type;

export const FineSkillCategory = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
});
export type FineSkillCategory = typeof FineSkillCategory.Type;

export const FineSkillSourceKind = Schema.Literals([
  "github",
  "local",
  "builtin",
  "agent",
  "other",
]);
export type FineSkillSourceKind = typeof FineSkillSourceKind.Type;

export const FineSkillSourceInfo = Schema.Struct({
  kind: FineSkillSourceKind,
  label: Schema.NullOr(Schema.String),
  url: Schema.NullOr(Schema.String),
  subpath: Schema.NullOr(Schema.String),
  ref: Schema.NullOr(Schema.String),
  commit: Schema.NullOr(Schema.String),
  updatedAt: Schema.NullOr(Schema.String),
  detected: Schema.Boolean,
  canUpdate: Schema.Boolean,
});
export type FineSkillSourceInfo = typeof FineSkillSourceInfo.Type;

export const FineSkillRecord = Schema.Struct({
  slug: Schema.String,
  name: Schema.String,
  description: Schema.String,
  displayName: Schema.NullOr(Schema.String),
  note: Schema.NullOr(Schema.String),
  categoryId: Schema.NullOr(Schema.String),
  source: FineSkillSourceInfo,
  origin: FineSkillOrigin,
  canonicalPath: Schema.NullOr(Schema.String),
  contentHash: Schema.NullOr(Schema.String),
  fileCount: Schema.Number,
  updatedAt: Schema.NullOr(Schema.String),
  userInvocable: Schema.Boolean,
  userInvocationOnly: Schema.Boolean,
  frontmatterValid: Schema.Boolean,
  frontmatterError: Schema.NullOr(Schema.String),
  duplicateCount: Schema.Number,
  hasConflict: Schema.Boolean,
  bindings: Schema.Array(FineSkillTargetBinding),
});
export type FineSkillRecord = typeof FineSkillRecord.Type;

export const FineSkillDuplicateInstance = Schema.Struct({
  targetId: Schema.String,
  targetLabel: Schema.String,
  path: Schema.String,
  contentHash: Schema.String,
  updatedAt: Schema.NullOr(Schema.String),
  fileCount: Schema.Number,
});
export type FineSkillDuplicateInstance = typeof FineSkillDuplicateInstance.Type;

export const FineSkillDuplicateGroup = Schema.Struct({
  slug: Schema.String,
  name: Schema.String,
  alreadyInStore: Schema.Boolean,
  identical: Schema.Boolean,
  instances: Schema.Array(FineSkillDuplicateInstance),
});
export type FineSkillDuplicateGroup = typeof FineSkillDuplicateGroup.Type;

export const FineSkillDoctorIssueKind = Schema.Literals([
  "broken-symlink",
  "duplicate-copy",
  "copy-drift",
  "malformed-skill",
  "shadowed-duplicate",
]);
export type FineSkillDoctorIssueKind = typeof FineSkillDoctorIssueKind.Type;

export const FineSkillDoctorIssue = Schema.Struct({
  id: Schema.String,
  kind: FineSkillDoctorIssueKind,
  severity: Schema.Literals(["warning", "error"]),
  slug: Schema.String,
  targetId: Schema.NullOr(Schema.String),
  path: Schema.String,
  message: Schema.String,
  fixable: Schema.Boolean,
});
export type FineSkillDoctorIssue = typeof FineSkillDoctorIssue.Type;

export const FineSkillsOverviewInput = Schema.Struct({
  scope: Schema.optionalKey(FineSkillScope),
  workspaceRoot: Schema.optionalKey(TrimmedString),
});
export type FineSkillsOverviewInput = typeof FineSkillsOverviewInput.Type;

export const FineSkillsOverviewResult = Schema.Struct({
  scope: FineSkillScope,
  workspaceRoot: Schema.NullOr(Schema.String),
  config: FineSkillsConfig,
  builtinHarnessDir: Schema.String,
  targets: Schema.Array(FineSkillTarget),
  categories: Schema.Array(FineSkillCategory),
  skills: Schema.Array(FineSkillRecord),
  duplicateGroups: Schema.Array(FineSkillDuplicateGroup),
  doctorIssues: Schema.Array(FineSkillDoctorIssue),
  backupDir: Schema.String,
});
export type FineSkillsOverviewResult = typeof FineSkillsOverviewResult.Type;

export const FineSkillDetailInput = Schema.Struct({
  slug: TrimmedNonEmptyString,
  scope: Schema.optionalKey(FineSkillScope),
  workspaceRoot: Schema.optionalKey(TrimmedString),
  sourcePath: Schema.optionalKey(TrimmedString),
});
export type FineSkillDetailInput = typeof FineSkillDetailInput.Type;

export const FineSkillFileEntry = Schema.Struct({
  relativePath: Schema.String,
  sizeBytes: Schema.Number,
});
export type FineSkillFileEntry = typeof FineSkillFileEntry.Type;

export const FineSkillDetailResult = Schema.Struct({
  slug: Schema.String,
  name: Schema.String,
  description: Schema.String,
  sourcePath: Schema.String,
  skillMdPath: Schema.NullOr(Schema.String),
  content: Schema.String,
  files: Schema.Array(FineSkillFileEntry),
  frontmatterValid: Schema.Boolean,
  frontmatterError: Schema.NullOr(Schema.String),
});
export type FineSkillDetailResult = typeof FineSkillDetailResult.Type;

export const FineSkillsConfigUpdateInput = Schema.Struct({
  storeDir: Schema.optionalKey(TrimmedString),
  defaultSyncMode: Schema.optionalKey(FineSkillSyncMode),
  scope: Schema.optionalKey(FineSkillScope),
  workspaceRoot: Schema.optionalKey(TrimmedString),
});
export type FineSkillsConfigUpdateInput = typeof FineSkillsConfigUpdateInput.Type;

export const FineSkillsTargetUpsertInput = Schema.Struct({
  id: Schema.optionalKey(TrimmedNonEmptyString),
  label: TrimmedNonEmptyString,
  userDir: TrimmedNonEmptyString,
  projectRelativeDir: TrimmedString,
  followsSymlinks: Schema.optionalKey(Schema.Boolean),
  scope: Schema.optionalKey(FineSkillScope),
  workspaceRoot: Schema.optionalKey(TrimmedString),
});
export type FineSkillsTargetUpsertInput = typeof FineSkillsTargetUpsertInput.Type;

export const FineSkillsTargetDeleteInput = Schema.Struct({
  targetId: TrimmedNonEmptyString,
  scope: Schema.optionalKey(FineSkillScope),
  workspaceRoot: Schema.optionalKey(TrimmedString),
});
export type FineSkillsTargetDeleteInput = typeof FineSkillsTargetDeleteInput.Type;

export const FineSkillToggleTargetInput = Schema.Struct({
  slug: TrimmedNonEmptyString,
  targetIds: Schema.Array(TrimmedNonEmptyString),
  enabled: Schema.Boolean,
  scope: Schema.optionalKey(FineSkillScope),
  workspaceRoot: Schema.optionalKey(TrimmedString),
  syncMode: Schema.optionalKey(FineSkillSyncMode),
});
export type FineSkillToggleTargetInput = typeof FineSkillToggleTargetInput.Type;

export const FineSkillAdoptInput = Schema.Struct({
  slug: Schema.optionalKey(TrimmedNonEmptyString),
  slugs: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
  preferredSourcePath: Schema.optionalKey(TrimmedString),
  scope: Schema.optionalKey(FineSkillScope),
  workspaceRoot: Schema.optionalKey(TrimmedString),
  syncAllDetectedTargets: Schema.optionalKey(Schema.Boolean),
  convertDuplicatesToSymlink: Schema.optionalKey(Schema.Boolean),
});
export type FineSkillAdoptInput = typeof FineSkillAdoptInput.Type;

export const FineSkillAdoptResult = Schema.Struct({
  adoptedSlugs: Schema.Array(Schema.String),
  replacedCopies: Schema.Number,
  backupPath: Schema.NullOr(Schema.String),
  overview: FineSkillsOverviewResult,
});
export type FineSkillAdoptResult = typeof FineSkillAdoptResult.Type;

export const FineSkillDeleteInput = Schema.Struct({
  slug: TrimmedNonEmptyString,
  scope: Schema.optionalKey(FineSkillScope),
  workspaceRoot: Schema.optionalKey(TrimmedString),
  removeTargetLinks: Schema.optionalKey(Schema.Boolean),
});
export type FineSkillDeleteInput = typeof FineSkillDeleteInput.Type;

export const FineSkillDoctorFixInput = Schema.Struct({
  issueId: Schema.optionalKey(TrimmedNonEmptyString),
  kind: Schema.optionalKey(FineSkillDoctorIssueKind),
  scope: Schema.optionalKey(FineSkillScope),
  workspaceRoot: Schema.optionalKey(TrimmedString),
});
export type FineSkillDoctorFixInput = typeof FineSkillDoctorFixInput.Type;

export const FineSkillDoctorFixResult = Schema.Struct({
  fixedCount: Schema.Number,
  backupPath: Schema.NullOr(Schema.String),
  overview: FineSkillsOverviewResult,
});
export type FineSkillDoctorFixResult = typeof FineSkillDoctorFixResult.Type;

export const FineSkillMetadataUpdateInput = Schema.Struct({
  slug: TrimmedNonEmptyString,
  displayName: Schema.optionalKey(Schema.NullOr(TrimmedString)),
  note: Schema.optionalKey(Schema.NullOr(TrimmedString)),
  categoryId: Schema.optionalKey(Schema.NullOr(TrimmedString)),
  sourceKind: Schema.optionalKey(Schema.NullOr(FineSkillSourceKind)),
  sourceLabel: Schema.optionalKey(Schema.NullOr(TrimmedString)),
  sourceUrl: Schema.optionalKey(Schema.NullOr(TrimmedString)),
  sourceSubpath: Schema.optionalKey(Schema.NullOr(TrimmedString)),
  sourceRef: Schema.optionalKey(Schema.NullOr(TrimmedString)),
  scope: Schema.optionalKey(FineSkillScope),
  workspaceRoot: Schema.optionalKey(TrimmedString),
});
export type FineSkillMetadataUpdateInput = typeof FineSkillMetadataUpdateInput.Type;

export const FineSkillUpdateFromSourceInput = Schema.Struct({
  slug: TrimmedNonEmptyString,
  scope: Schema.optionalKey(FineSkillScope),
  workspaceRoot: Schema.optionalKey(TrimmedString),
});
export type FineSkillUpdateFromSourceInput = typeof FineSkillUpdateFromSourceInput.Type;

export const FineSkillUpdateFromSourceResult = Schema.Struct({
  slug: Schema.String,
  updated: Schema.Boolean,
  previousHash: Schema.NullOr(Schema.String),
  newHash: Schema.String,
  commitSha: Schema.NullOr(Schema.String),
  backupPath: Schema.NullOr(Schema.String),
  overview: FineSkillsOverviewResult,
});
export type FineSkillUpdateFromSourceResult = typeof FineSkillUpdateFromSourceResult.Type;

export const FineSkillsCategoriesUpdateInput = Schema.Struct({
  categories: Schema.Array(
    Schema.Struct({
      id: Schema.optionalKey(TrimmedNonEmptyString),
      name: TrimmedNonEmptyString,
    }),
  ),
  scope: Schema.optionalKey(FineSkillScope),
  workspaceRoot: Schema.optionalKey(TrimmedString),
});
export type FineSkillsCategoriesUpdateInput = typeof FineSkillsCategoriesUpdateInput.Type;

export const FineKmsConnectionStatus = Schema.Literals([
  "unconfigured",
  "unverified",
  "connected",
  "auth_expired",
  "error",
]);
export type FineKmsConnectionStatus = typeof FineKmsConnectionStatus.Type;

export const FineKmsWatchedUser = Schema.Struct({
  username: TrimmedNonEmptyString,
  userKey: Schema.NullOr(Schema.String),
  displayName: TrimmedNonEmptyString,
});
export type FineKmsWatchedUser = typeof FineKmsWatchedUser.Type;

export const FineKmsPageChangeKind = Schema.Literals(["created", "updated", "commented"]);
export type FineKmsPageChangeKind = typeof FineKmsPageChangeKind.Type;

export const FineKmsChangeItem = Schema.Struct({
  id: Schema.String,
  kind: FineKmsPageChangeKind,
  title: Schema.String,
  spaceKey: Schema.String,
  spaceName: Schema.String,
  fromVersion: Schema.NullOr(Schema.Number),
  toVersion: Schema.NullOr(Schema.Number),
  editCount: Schema.Number,
  versionMessages: Schema.Array(Schema.String),
  commentExcerpt: Schema.NullOr(Schema.String),
  lastEditedAt: Schema.String,
  pageUrl: Schema.String,
  diffUrl: Schema.NullOr(Schema.String),
});
export type FineKmsChangeItem = typeof FineKmsChangeItem.Type;

export const FineKmsUserDigest = Schema.Struct({
  username: Schema.String,
  displayName: Schema.String,
  changes: Schema.Array(FineKmsChangeItem),
});
export type FineKmsUserDigest = typeof FineKmsUserDigest.Type;

export const FineKmsDailyDigest = Schema.Struct({
  dateKey: Schema.String,
  endDateKey: Schema.optionalKey(Schema.NullOr(Schema.String)),
  scannedAt: Schema.String,
  totalChanges: Schema.Number,
  pageCreatedCount: Schema.Number,
  pageUpdatedCount: Schema.Number,
  commentCount: Schema.Number,
  isUnread: Schema.Boolean,
  users: Schema.Array(FineKmsUserDigest),
  error: Schema.NullOr(Schema.String),
});
export type FineKmsDailyDigest = typeof FineKmsDailyDigest.Type;

export const FineKmsConfigView = Schema.Struct({
  baseUrl: Schema.String,
  hasToken: Schema.Boolean,
  enabled: Schema.Boolean,
  scanTime: Schema.String,
  includeComments: Schema.Boolean,
  status: FineKmsConnectionStatus,
  viewerUsername: Schema.NullOr(Schema.String),
  viewerDisplayName: Schema.NullOr(Schema.String),
  lastError: Schema.NullOr(Schema.String),
  lastCheckedAt: Schema.NullOr(Schema.String),
  watchedUsers: Schema.Array(FineKmsWatchedUser),
});
export type FineKmsConfigView = typeof FineKmsConfigView.Type;

export const FineKmsOverviewInput = Schema.Struct({});
export type FineKmsOverviewInput = typeof FineKmsOverviewInput.Type;

export const FineKmsOverviewResult = Schema.Struct({
  config: FineKmsConfigView,
  digests: Schema.Array(FineKmsDailyDigest),
  unreadCount: Schema.Number,
  scanning: Schema.Boolean,
  todayDateKey: Schema.String,
  yesterdayDateKey: Schema.String,
});
export type FineKmsOverviewResult = typeof FineKmsOverviewResult.Type;

export const FineKmsConfigUpdateInput = Schema.Struct({
  baseUrl: Schema.optionalKey(TrimmedString),
  token: Schema.optionalKey(Schema.String),
  clearToken: Schema.optionalKey(Schema.Boolean),
  enabled: Schema.optionalKey(Schema.Boolean),
  scanTime: Schema.optionalKey(TrimmedString),
  includeComments: Schema.optionalKey(Schema.Boolean),
  watchedUsers: Schema.optionalKey(Schema.Array(FineKmsWatchedUser)),
});
export type FineKmsConfigUpdateInput = typeof FineKmsConfigUpdateInput.Type;

export const FineKmsProbeInput = Schema.Struct({
  baseUrl: Schema.optionalKey(TrimmedString),
  token: Schema.optionalKey(Schema.String),
});
export type FineKmsProbeInput = typeof FineKmsProbeInput.Type;

export const FineKmsProbeResult = Schema.Struct({
  ok: Schema.Boolean,
  status: FineKmsConnectionStatus,
  viewerUsername: Schema.NullOr(Schema.String),
  viewerDisplayName: Schema.NullOr(Schema.String),
  message: Schema.NullOr(Schema.String),
});
export type FineKmsProbeResult = typeof FineKmsProbeResult.Type;

export const FineKmsSearchUsersInput = Schema.Struct({
  query: TrimmedNonEmptyString,
});
export type FineKmsSearchUsersInput = typeof FineKmsSearchUsersInput.Type;

export const FineKmsSearchUsersResult = Schema.Struct({
  users: Schema.Array(FineKmsWatchedUser),
});
export type FineKmsSearchUsersResult = typeof FineKmsSearchUsersResult.Type;

export const FineKmsScanNowInput = Schema.Struct({
  dateKey: Schema.optionalKey(TrimmedString),
  endDateKey: Schema.optionalKey(TrimmedString),
  toNow: Schema.optionalKey(Schema.Boolean),
});
export type FineKmsScanNowInput = typeof FineKmsScanNowInput.Type;

export const FineKmsMarkReadInput = Schema.Struct({
  dateKey: Schema.optionalKey(TrimmedString),
  markAll: Schema.optionalKey(Schema.Boolean),
});
export type FineKmsMarkReadInput = typeof FineKmsMarkReadInput.Type;

export const FineDailyWorkflowStatus = Schema.Literals([
  "draft",
  "designed",
  "implemented",
  "self-iterating",
]);
export type FineDailyWorkflowStatus = typeof FineDailyWorkflowStatus.Type;

export const FineDailyWorkflowSourceKind = Schema.Literals(["env", "user", "workspace", "bundled"]);
export type FineDailyWorkflowSourceKind = typeof FineDailyWorkflowSourceKind.Type;

export const FineDailyWorkflowMetaEntry = Schema.Struct({
  key: Schema.String,
  value: Schema.String,
});
export type FineDailyWorkflowMetaEntry = typeof FineDailyWorkflowMetaEntry.Type;

export const FineDailyWorkflowFileEntry = Schema.Struct({
  relativePath: Schema.String,
  absolutePath: Schema.String,
  sizeBytes: Schema.Number,
});
export type FineDailyWorkflowFileEntry = typeof FineDailyWorkflowFileEntry.Type;

export const FineDailyWorkflowSummary = Schema.Struct({
  id: Schema.String,
  slug: Schema.String,
  order: Schema.NullOr(Schema.String),
  name: Schema.String,
  status: FineDailyWorkflowStatus,
  version: Schema.NullOr(Schema.Number),
  category: Schema.NullOr(Schema.String),
  summary: Schema.NullOr(Schema.String),
  triggers: Schema.Array(Schema.String),
  baseBranch: Schema.NullOr(Schema.String),
  deployTarget: Schema.NullOr(Schema.String),
  modules: Schema.Array(Schema.String),
  mcpTools: Schema.Array(Schema.String),
  extraMeta: Schema.Array(FineDailyWorkflowMetaEntry),
  hasFlowchart: Schema.Boolean,
  sourceKind: FineDailyWorkflowSourceKind,
  dirPath: Schema.String,
  workflowFilePath: Schema.String,
  flowchartFilePath: Schema.NullOr(Schema.String),
  updatedAt: Schema.NullOr(Schema.String),
});
export type FineDailyWorkflowSummary = typeof FineDailyWorkflowSummary.Type;

export const FineDailyWorkflowSourceDir = Schema.Struct({
  kind: FineDailyWorkflowSourceKind,
  path: Schema.String,
  exists: Schema.Boolean,
});
export type FineDailyWorkflowSourceDir = typeof FineDailyWorkflowSourceDir.Type;

export const FineDailyWorkflowListInput = Schema.Struct({});
export type FineDailyWorkflowListInput = typeof FineDailyWorkflowListInput.Type;

export const FineDailyWorkflowListResult = Schema.Struct({
  workflows: Schema.Array(FineDailyWorkflowSummary),
  sourceDirs: Schema.Array(FineDailyWorkflowSourceDir),
  primaryDirPath: Schema.NullOr(Schema.String),
  readmeMarkdown: Schema.NullOr(Schema.String),
});
export type FineDailyWorkflowListResult = typeof FineDailyWorkflowListResult.Type;

export const FineDailyWorkflowDetailInput = Schema.Struct({
  id: TrimmedNonEmptyString,
});
export type FineDailyWorkflowDetailInput = typeof FineDailyWorkflowDetailInput.Type;

export const FineDailyWorkflowDetailResult = Schema.Struct({
  workflow: FineDailyWorkflowSummary,
  markdown: Schema.String,
  rawMarkdown: Schema.String,
  flowchartSvg: Schema.NullOr(Schema.String),
  flowchartDesc: Schema.NullOr(Schema.String),
  files: Schema.Array(FineDailyWorkflowFileEntry),
});
export type FineDailyWorkflowDetailResult = typeof FineDailyWorkflowDetailResult.Type;

export const FineCrmBiConnectionStatus = Schema.Literals([
  "unconfigured",
  "connected",
  "auth_expired",
  "error",
]);
export type FineCrmBiConnectionStatus = typeof FineCrmBiConnectionStatus.Type;

export const FineCrmBiSavedDashboard = Schema.Struct({
  id: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  reportId: TrimmedNonEmptyString,
  url: TrimmedNonEmptyString,
  description: Schema.optionalKey(Schema.NullOr(Schema.String)),
  tags: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type FineCrmBiSavedDashboard = typeof FineCrmBiSavedDashboard.Type;

export const FineCrmBiConfigView = Schema.Struct({
  baseUrl: Schema.String,
  hasToken: Schema.Boolean,
  status: FineCrmBiConnectionStatus,
  viewerUsername: Schema.NullOr(Schema.String),
  viewerDescription: Schema.NullOr(Schema.String),
  tokenExpiresAt: Schema.NullOr(Schema.String),
  tokenRemainingSeconds: Schema.NullOr(Schema.Number),
  lastError: Schema.NullOr(Schema.String),
  lastCheckedAt: Schema.NullOr(Schema.String),
  savedDashboards: Schema.Array(FineCrmBiSavedDashboard),
});
export type FineCrmBiConfigView = typeof FineCrmBiConfigView.Type;

export const FineCrmBiOverviewInput = Schema.Struct({});
export type FineCrmBiOverviewInput = typeof FineCrmBiOverviewInput.Type;

export const FineCrmBiOverviewResult = Schema.Struct({
  config: FineCrmBiConfigView,
});
export type FineCrmBiOverviewResult = typeof FineCrmBiOverviewResult.Type;

export const FineCrmBiConfigUpdateInput = Schema.Struct({
  baseUrl: Schema.optionalKey(TrimmedString),
  token: Schema.optionalKey(Schema.String),
  clearToken: Schema.optionalKey(Schema.Boolean),
  savedDashboards: Schema.optionalKey(Schema.Array(FineCrmBiSavedDashboard)),
});
export type FineCrmBiConfigUpdateInput = typeof FineCrmBiConfigUpdateInput.Type;

export const FineCrmBiProbeInput = Schema.Struct({
  baseUrl: Schema.optionalKey(TrimmedString),
  token: Schema.optionalKey(Schema.String),
});
export type FineCrmBiProbeInput = typeof FineCrmBiProbeInput.Type;

export const FineCrmBiProbeResult = Schema.Struct({
  ok: Schema.Boolean,
  status: FineCrmBiConnectionStatus,
  viewerUsername: Schema.NullOr(Schema.String),
  viewerDescription: Schema.NullOr(Schema.String),
  tokenExpiresAt: Schema.NullOr(Schema.String),
  tokenRemainingSeconds: Schema.NullOr(Schema.Number),
  message: Schema.NullOr(Schema.String),
});
export type FineCrmBiProbeResult = typeof FineCrmBiProbeResult.Type;

export const FineCrmBiCatalogNodeKind = Schema.Literals([
  "folder",
  "dashboard",
  "report",
  "link",
  "package",
  "table",
  "other",
]);
export type FineCrmBiCatalogNodeKind = typeof FineCrmBiCatalogNodeKind.Type;

export const FineCrmBiCatalogNode = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  parentId: Schema.NullOr(Schema.String),
  path: Schema.String,
  kind: FineCrmBiCatalogNodeKind,
  reportId: Schema.NullOr(Schema.String),
  viewUrl: Schema.NullOr(Schema.String),
  description: Schema.NullOr(Schema.String),
});
export type FineCrmBiCatalogNode = typeof FineCrmBiCatalogNode.Type;

export const FineCrmBiReportCatalogInput = Schema.Struct({
  keyword: Schema.optionalKey(TrimmedString),
  parentId: Schema.optionalKey(TrimmedString),
  limit: Schema.optionalKey(Schema.Number),
});
export type FineCrmBiReportCatalogInput = typeof FineCrmBiReportCatalogInput.Type;

export const FineCrmBiReportCatalogResult = Schema.Struct({
  items: Schema.Array(FineCrmBiCatalogNode),
  totalCount: Schema.Number,
  sourceEndpoint: Schema.NullOr(Schema.String),
});
export type FineCrmBiReportCatalogResult = typeof FineCrmBiReportCatalogResult.Type;

export const FineCrmBiDatasetCatalogInput = Schema.Struct({
  keyword: Schema.optionalKey(TrimmedString),
  packId: Schema.optionalKey(TrimmedString),
  limit: Schema.optionalKey(Schema.Number),
});
export type FineCrmBiDatasetCatalogInput = typeof FineCrmBiDatasetCatalogInput.Type;

export const FineCrmBiDatasetCatalogResult = Schema.Struct({
  items: Schema.Array(FineCrmBiCatalogNode),
  totalCount: Schema.Number,
  sourceEndpoint: Schema.NullOr(Schema.String),
});
export type FineCrmBiDatasetCatalogResult = typeof FineCrmBiDatasetCatalogResult.Type;

export const FineCrmBiDashboardWidgetKind = Schema.Literals([
  "filter",
  "chart_or_table",
  "text",
  "tab",
  "other",
]);
export type FineCrmBiDashboardWidgetKind = typeof FineCrmBiDashboardWidgetKind.Type;

export const FineCrmBiDashboardWidgetInfo = Schema.Struct({
  widgetId: Schema.String,
  realWidgetId: Schema.NullOr(Schema.String),
  title: Schema.String,
  kind: FineCrmBiDashboardWidgetKind,
  filterType: Schema.NullOr(Schema.String),
  fields: Schema.Array(Schema.String),
});
export type FineCrmBiDashboardWidgetInfo = typeof FineCrmBiDashboardWidgetInfo.Type;

export const FineCrmBiDashboardInspectInput = Schema.Struct({
  reportIdOrUrl: TrimmedNonEmptyString,
});
export type FineCrmBiDashboardInspectInput = typeof FineCrmBiDashboardInspectInput.Type;

export const FineCrmBiDashboardInspectResult = Schema.Struct({
  reportId: Schema.String,
  reportName: Schema.String,
  viewUrl: Schema.String,
  sessionId: Schema.NullOr(Schema.String),
  filters: Schema.Array(FineCrmBiDashboardWidgetInfo),
  widgets: Schema.Array(FineCrmBiDashboardWidgetInfo),
});
export type FineCrmBiDashboardInspectResult = typeof FineCrmBiDashboardInspectResult.Type;

export const FineCrmBiDatasetField = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  type: Schema.NullOr(Schema.String),
});
export type FineCrmBiDatasetField = typeof FineCrmBiDatasetField.Type;

export const FineCrmBiDatasetPreviewInput = Schema.Struct({
  tableId: TrimmedNonEmptyString,
  packId: Schema.optionalKey(TrimmedString),
  limit: Schema.optionalKey(Schema.Number),
});
export type FineCrmBiDatasetPreviewInput = typeof FineCrmBiDatasetPreviewInput.Type;

export const FineCrmBiDatasetPreviewResult = Schema.Struct({
  tableId: Schema.String,
  tableName: Schema.NullOr(Schema.String),
  fields: Schema.Array(FineCrmBiDatasetField),
  rows: Schema.Array(Schema.Array(Schema.NullOr(Schema.String))),
  totalRows: Schema.NullOr(Schema.Number),
  sourceEndpoint: Schema.NullOr(Schema.String),
});
export type FineCrmBiDatasetPreviewResult = typeof FineCrmBiDatasetPreviewResult.Type;

export const FineCrmBiApiQueryInput = Schema.Struct({
  path: TrimmedNonEmptyString,
  method: Schema.optionalKey(Schema.Literals(["GET", "POST"])),
  body: Schema.optionalKey(Schema.Unknown),
});
export type FineCrmBiApiQueryInput = typeof FineCrmBiApiQueryInput.Type;

export const FineCrmBiApiQueryResult = Schema.Struct({
  status: Schema.Number,
  contentType: Schema.NullOr(Schema.String),
  data: Schema.Unknown,
  textPreview: Schema.NullOr(Schema.String),
});
export type FineCrmBiApiQueryResult = typeof FineCrmBiApiQueryResult.Type;

export const FineBitbucketAuthType = Schema.Literals(["bearer", "basic", "cookie"]);
export type FineBitbucketAuthType = typeof FineBitbucketAuthType.Type;

export const FinePrReviewAccountStatus = Schema.Literals([
  "ok",
  "auth_expired",
  "forbidden",
  "network_error",
  "not_configured",
]);
export type FinePrReviewAccountStatus = typeof FinePrReviewAccountStatus.Type;

export const FinePrReviewAccount = Schema.Struct({
  id: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  baseUrl: TrimmedNonEmptyString,
  authType: FineBitbucketAuthType,
  username: TrimmedString,
  hasSecret: Schema.Boolean,
  viewerUsername: Schema.NullOr(Schema.String),
  status: FinePrReviewAccountStatus,
  lastError: Schema.NullOr(Schema.String),
  lastCheckedAt: Schema.NullOr(Schema.String),
});
export type FinePrReviewAccount = typeof FinePrReviewAccount.Type;

export const FinePrReviewAccountUpsertInput = Schema.Struct({
  id: Schema.optionalKey(TrimmedNonEmptyString),
  name: TrimmedNonEmptyString,
  baseUrl: TrimmedNonEmptyString,
  authType: FineBitbucketAuthType,
  username: Schema.optionalKey(TrimmedString),
  secret: Schema.optionalKey(TrimmedString),
});
export type FinePrReviewAccountUpsertInput = typeof FinePrReviewAccountUpsertInput.Type;

export const FinePrReviewWatchRule = Schema.Struct({
  id: TrimmedNonEmptyString,
  enabled: Schema.Boolean,
  name: TrimmedNonEmptyString,
  accountId: TrimmedNonEmptyString,
  projectKey: TrimmedNonEmptyString,
  repoSlug: TrimmedNonEmptyString,
  targetBranch: TrimmedNonEmptyString,
  sourceBranchPatterns: Schema.Array(TrimmedNonEmptyString),
  knownPullRequestNumbers: Schema.Array(Schema.Number),
  projectId: Schema.NullOr(ProjectId),
  workspaceRoot: Schema.NullOr(Schema.String),
  threadId: Schema.NullOr(ThreadId),
  autoFixAndReply: Schema.Boolean,
  pollIntervalSeconds: Schema.Number,
});
export type FinePrReviewWatchRule = typeof FinePrReviewWatchRule.Type;

export const FinePrReviewWatchRuleUpsertInput = Schema.Struct({
  id: Schema.optionalKey(TrimmedNonEmptyString),
  enabled: Schema.optionalKey(Schema.Boolean),
  name: TrimmedNonEmptyString,
  accountId: TrimmedNonEmptyString,
  projectKey: TrimmedNonEmptyString,
  repoSlug: TrimmedNonEmptyString,
  targetBranch: TrimmedNonEmptyString,
  sourceBranchPatterns: Schema.Array(TrimmedNonEmptyString),
  knownPullRequestNumbers: Schema.optionalKey(Schema.Array(Schema.Number)),
  projectId: Schema.optionalKey(Schema.NullOr(ProjectId)),
  workspaceRoot: Schema.optionalKey(Schema.NullOr(Schema.String)),
  threadId: Schema.optionalKey(Schema.NullOr(ThreadId)),
  autoFixAndReply: Schema.optionalKey(Schema.Boolean),
  pollIntervalSeconds: Schema.optionalKey(Schema.Number),
});
export type FinePrReviewWatchRuleUpsertInput = typeof FinePrReviewWatchRuleUpsertInput.Type;

export const FinePrReviewProcessedStatus = Schema.Literals([
  "dispatched",
  "fixed",
  "replied",
  "seeded",
]);
export type FinePrReviewProcessedStatus = typeof FinePrReviewProcessedStatus.Type;

export const FinePrReviewProcessedRecord = Schema.Struct({
  dedupeKey: TrimmedNonEmptyString,
  host: TrimmedNonEmptyString,
  repository: TrimmedNonEmptyString,
  prNumber: Schema.Number,
  commitSha: TrimmedNonEmptyString,
  commentId: Schema.NullOr(Schema.String),
  commentVersion: Schema.NullOr(Schema.Number),
  commentUpdatedAt: Schema.NullOr(Schema.String),
  reportSha256: Schema.NullOr(Schema.String),
  status: FinePrReviewProcessedStatus,
  replyCommentId: Schema.NullOr(Schema.String),
  fixCommitSha: Schema.NullOr(Schema.String),
  threadId: Schema.NullOr(ThreadId),
  updatedAt: Schema.String,
});
export type FinePrReviewProcessedRecord = typeof FinePrReviewProcessedRecord.Type;

export const FinePrReviewSeveritySummary = Schema.Struct({
  critical: Schema.Number,
  high: Schema.Number,
  medium: Schema.Number,
  low: Schema.Number,
  info: Schema.Number,
  total: Schema.Number,
});
export type FinePrReviewSeveritySummary = typeof FinePrReviewSeveritySummary.Type;

export const FinePrReviewScanStatus = Schema.Literals([
  "complete",
  "in_progress",
  "failed",
  "unknown",
]);
export type FinePrReviewScanStatus = typeof FinePrReviewScanStatus.Type;

export const FinePrReviewScannerCommentInfo = Schema.Struct({
  commentId: TrimmedNonEmptyString,
  commentVersion: Schema.Number,
  author: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  commitSha: Schema.NullOr(Schema.String),
  scanStatus: FinePrReviewScanStatus,
  hasMarkdownLink: Schema.Boolean,
  hasHtmlLink: Schema.Boolean,
  sanitizedReportUrl: Schema.NullOr(Schema.String),
  severitySummary: Schema.NullOr(FinePrReviewSeveritySummary),
  existingReplyIds: Schema.Array(Schema.String),
});
export type FinePrReviewScannerCommentInfo = typeof FinePrReviewScannerCommentInfo.Type;

export const FinePrReviewInspectInput = Schema.Struct({
  accountId: Schema.optionalKey(TrimmedNonEmptyString),
  url: Schema.optionalKey(TrimmedNonEmptyString),
  host: Schema.optionalKey(TrimmedNonEmptyString),
  projectKey: Schema.optionalKey(TrimmedNonEmptyString),
  repoSlug: Schema.optionalKey(TrimmedNonEmptyString),
  prNumber: Schema.optionalKey(Schema.Number),
  downloadReport: Schema.optionalKey(Schema.Boolean),
});
export type FinePrReviewInspectInput = typeof FinePrReviewInspectInput.Type;

export const FinePrReviewInspectResult = Schema.Struct({
  host: Schema.String,
  projectKey: Schema.String,
  repoSlug: Schema.String,
  repository: Schema.String,
  prNumber: Schema.Number,
  prUrl: Schema.String,
  title: Schema.String,
  state: Schema.String,
  sourceBranch: Schema.String,
  targetBranch: Schema.String,
  headSha: Schema.NullOr(Schema.String),
  viewer: Schema.NullOr(Schema.String),
  scannerComment: Schema.NullOr(FinePrReviewScannerCommentInfo),
  dedupeStatus: Schema.Literals([
    "new",
    "already_processed",
    "no_scanner_comment",
    "scan_incomplete",
  ]),
  existingRecord: Schema.NullOr(FinePrReviewProcessedRecord),
  reportFormat: Schema.NullOr(Schema.Literals(["markdown", "html"])),
  reportSha256: Schema.NullOr(Schema.String),
  reportTruncated: Schema.Boolean,
  reportUntrustedContent: Schema.NullOr(Schema.String),
  recommendedPrompt: Schema.NullOr(Schema.String),
});
export type FinePrReviewInspectResult = typeof FinePrReviewInspectResult.Type;

export const FinePrReviewReplyInput = Schema.Struct({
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
});
export type FinePrReviewReplyInput = typeof FinePrReviewReplyInput.Type;

export const FinePrReviewReplyResult = Schema.Struct({
  ok: Schema.Boolean,
  skippedDuplicate: Schema.Boolean,
  reason: Schema.NullOr(Schema.String),
  replyCommentId: Schema.NullOr(Schema.String),
  parentCommentId: Schema.NullOr(Schema.String),
  commitSha: Schema.String,
  dedupeKey: Schema.String,
  verifiedReadBack: Schema.Boolean,
});
export type FinePrReviewReplyResult = typeof FinePrReviewReplyResult.Type;

export const FinePrReviewStatusInput = Schema.Struct({
  pollNow: Schema.optionalKey(Schema.Boolean),
});
export type FinePrReviewStatusInput = typeof FinePrReviewStatusInput.Type;

export const FinePrReviewStatusResult = Schema.Struct({
  autoWatchCreatedPrs: Schema.Boolean,
  pollIntervalSeconds: Schema.Number,
  accounts: Schema.Array(FinePrReviewAccount),
  watchRules: Schema.Array(FinePrReviewWatchRule),
  processedRecords: Schema.Array(FinePrReviewProcessedRecord),
  selfReplyCount: Schema.Number,
  lastPollAt: Schema.NullOr(Schema.String),
  lastError: Schema.NullOr(Schema.String),
});
export type FinePrReviewStatusResult = typeof FinePrReviewStatusResult.Type;

export const FinePrReviewSeedInput = Schema.Struct({
  host: TrimmedNonEmptyString,
  projectKey: TrimmedNonEmptyString,
  repoSlug: TrimmedNonEmptyString,
  prNumber: Schema.Number,
  commitSha: TrimmedNonEmptyString,
  commentId: Schema.optionalKey(TrimmedNonEmptyString),
  replyCommentId: Schema.optionalKey(TrimmedNonEmptyString),
  fixCommitSha: Schema.optionalKey(TrimmedString),
  status: Schema.optionalKey(FinePrReviewProcessedStatus),
});
export type FinePrReviewSeedInput = typeof FinePrReviewSeedInput.Type;

export const FineSelfIterationProposalKind = Schema.Literals([
  "feature",
  "mcp_tool",
  "skill",
  "workflow",
]);
export type FineSelfIterationProposalKind = typeof FineSelfIterationProposalKind.Type;

export const FineSelfIterationProposalStatus = Schema.Literals([
  "pending",
  "developing",
  "ready",
  "failed",
  "snoozed",
  "dismissed",
]);
export type FineSelfIterationProposalStatus = typeof FineSelfIterationProposalStatus.Type;

export const FineSelfIterationScanStatus = Schema.Literals([
  "running",
  "succeeded",
  "skipped",
  "failed",
]);
export type FineSelfIterationScanStatus = typeof FineSelfIterationScanStatus.Type;

export const FineSelfIterationEvidence = Schema.Struct({
  threadId: Schema.String,
  projectId: Schema.NullOr(Schema.String),
  projectTitle: Schema.NullOr(Schema.String),
  threadTitle: Schema.String,
  snippet: Schema.String,
  updatedAt: Schema.String,
});
export type FineSelfIterationEvidence = typeof FineSelfIterationEvidence.Type;

export const FineSelfIterationProposal = Schema.Struct({
  id: Schema.String,
  fingerprint: Schema.String,
  title: Schema.String,
  kind: FineSelfIterationProposalKind,
  frequency: Schema.String,
  summary: Schema.String,
  problem: Schema.String,
  proposal: Schema.String,
  acceptanceCriteria: Schema.Array(Schema.String),
  evidence: Schema.Array(FineSelfIterationEvidence),
  status: FineSelfIterationProposalStatus,
  userNotes: Schema.NullOr(Schema.String),
  devThreadId: Schema.NullOr(Schema.String),
  devStartedAt: Schema.NullOr(Schema.String),
  devCompletedAt: Schema.NullOr(Schema.String),
  devSummary: Schema.NullOr(Schema.String),
  devError: Schema.NullOr(Schema.String),
  isUnread: Schema.Boolean,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type FineSelfIterationProposal = typeof FineSelfIterationProposal.Type;

export const FineSelfIterationScanRun = Schema.Struct({
  id: Schema.String,
  trigger: Schema.Literals(["scheduled", "manual"]),
  status: FineSelfIterationScanStatus,
  startedAt: Schema.String,
  completedAt: Schema.NullOr(Schema.String),
  scannedThreads: Schema.Number,
  newProposalsCount: Schema.Number,
  analysisThreadId: Schema.NullOr(Schema.String),
  summary: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
});
export type FineSelfIterationScanRun = typeof FineSelfIterationScanRun.Type;

export const FineSelfIterationProjectOption = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  workspaceRoot: Schema.String,
  isFineCodeRepo: Schema.Boolean,
});
export type FineSelfIterationProjectOption = typeof FineSelfIterationProjectOption.Type;

export const FineSelfIterationConfig = Schema.Struct({
  enabled: Schema.Boolean,
  intervalHours: Schema.Number,
  dailyTime: Schema.String,
  lookbackDays: Schema.Number,
  targetProjectId: Schema.NullOr(Schema.String),
  analysisModelSelection: Schema.NullOr(ModelSelection),
  devModelSelection: Schema.NullOr(ModelSelection),
});
export type FineSelfIterationConfig = typeof FineSelfIterationConfig.Type;

export const FineSelfIterationOverviewInput = Schema.Struct({});
export type FineSelfIterationOverviewInput = typeof FineSelfIterationOverviewInput.Type;

export const FineSelfIterationOverviewResult = Schema.Struct({
  config: FineSelfIterationConfig,
  resolvedTargetProject: Schema.NullOr(FineSelfIterationProjectOption),
  availableProjects: Schema.Array(FineSelfIterationProjectOption),
  proposals: Schema.Array(FineSelfIterationProposal),
  recentScans: Schema.Array(FineSelfIterationScanRun),
  unreadCount: Schema.Number,
  pendingCount: Schema.Number,
  developingCount: Schema.Number,
  isScanning: Schema.Boolean,
  nextScanAt: Schema.NullOr(Schema.String),
  lastScanAt: Schema.NullOr(Schema.String),
  lastError: Schema.NullOr(Schema.String),
});
export type FineSelfIterationOverviewResult = typeof FineSelfIterationOverviewResult.Type;

export const FineSelfIterationConfigUpdateInput = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  intervalHours: Schema.optionalKey(Schema.Number),
  dailyTime: Schema.optionalKey(TrimmedString),
  lookbackDays: Schema.optionalKey(Schema.Number),
  targetProjectId: Schema.optionalKey(Schema.NullOr(TrimmedNonEmptyString)),
  analysisModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  devModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
});
export type FineSelfIterationConfigUpdateInput = typeof FineSelfIterationConfigUpdateInput.Type;

export const FineSelfIterationScanInput = Schema.Struct({
  force: Schema.optionalKey(Schema.Boolean),
});
export type FineSelfIterationScanInput = typeof FineSelfIterationScanInput.Type;

export const FineSelfIterationScanResult = Schema.Struct({
  started: Schema.Boolean,
  skippedReason: Schema.NullOr(Schema.String),
  scanRun: Schema.NullOr(FineSelfIterationScanRun),
  overview: FineSelfIterationOverviewResult,
});
export type FineSelfIterationScanResult = typeof FineSelfIterationScanResult.Type;

export const FineSelfIterationApproveInput = Schema.Struct({
  proposalId: TrimmedNonEmptyString,
  userNotes: Schema.optionalKey(TrimmedString),
  kind: Schema.optionalKey(FineSelfIterationProposalKind),
});
export type FineSelfIterationApproveInput = typeof FineSelfIterationApproveInput.Type;

export const FineSelfIterationApproveResult = Schema.Struct({
  proposal: FineSelfIterationProposal,
  devThreadId: Schema.String,
  overview: FineSelfIterationOverviewResult,
});
export type FineSelfIterationApproveResult = typeof FineSelfIterationApproveResult.Type;

export const FineSelfIterationProposalStatusUpdateInput = Schema.Struct({
  proposalId: TrimmedNonEmptyString,
  status: FineSelfIterationProposalStatus,
  devSummary: Schema.optionalKey(Schema.NullOr(Schema.String)),
  devError: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
export type FineSelfIterationProposalStatusUpdateInput =
  typeof FineSelfIterationProposalStatusUpdateInput.Type;

export const FineSelfIterationProposalDeleteInput = Schema.Struct({
  proposalId: TrimmedNonEmptyString,
});
export type FineSelfIterationProposalDeleteInput = typeof FineSelfIterationProposalDeleteInput.Type;

export const FineSelfIterationMarkReadInput = Schema.Struct({
  proposalIds: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
  all: Schema.optionalKey(Schema.Boolean),
});
export type FineSelfIterationMarkReadInput = typeof FineSelfIterationMarkReadInput.Type;

export const FineSelfIterationProposalDraft = Schema.Struct({
  fingerprint: Schema.optionalKey(TrimmedString),
  title: TrimmedNonEmptyString,
  kind: FineSelfIterationProposalKind,
  frequency: Schema.optionalKey(TrimmedString),
  summary: TrimmedNonEmptyString,
  problem: TrimmedNonEmptyString,
  proposal: TrimmedNonEmptyString,
  acceptanceCriteria: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
  evidenceThreadIds: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
  evidenceSnippets: Schema.optionalKey(Schema.Array(TrimmedString)),
});
export type FineSelfIterationProposalDraft = typeof FineSelfIterationProposalDraft.Type;

export const FineSelfIterationRecordProposalsInput = Schema.Struct({
  scanRunId: Schema.optionalKey(TrimmedNonEmptyString),
  summary: Schema.optionalKey(TrimmedString),
  proposals: Schema.Array(FineSelfIterationProposalDraft),
});
export type FineSelfIterationRecordProposalsInput =
  typeof FineSelfIterationRecordProposalsInput.Type;

export const FineSelfIterationRecordProposalsResult = Schema.Struct({
  recordedCount: Schema.Number,
  skippedDuplicateCount: Schema.Number,
  proposals: Schema.Array(FineSelfIterationProposal),
});
export type FineSelfIterationRecordProposalsResult =
  typeof FineSelfIterationRecordProposalsResult.Type;

export const FineSelfIterationCompleteDevInput = Schema.Struct({
  proposalId: TrimmedNonEmptyString,
  status: Schema.Literals(["ready", "failed"]),
  summary: TrimmedNonEmptyString,
  error: Schema.optionalKey(TrimmedString),
});
export type FineSelfIterationCompleteDevInput = typeof FineSelfIterationCompleteDevInput.Type;
