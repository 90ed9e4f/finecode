import type {
  FineCrmBiApiQueryInput,
  FineCrmBiConfigUpdateInput,
  FineCrmBiDashboardInspectInput,
  FineCrmBiDatasetCatalogInput,
  FineCrmBiDatasetPreviewInput,
  FineCrmBiOverviewInput,
  FineCrmBiProbeInput,
  FineCrmBiReportCatalogInput,
  FineDailyWorkflowDetailInput,
  FineDailyWorkflowListInput,
  FineDockerStackActionInput,
  FineDockerStackStatusInput,
  FineDockerUpgradeDoraInput,
  FineDockerUpgradeJarsInput,
  FineHarnessSyncInput,
  FineHostEnvironmentDeleteInput,
  FineHostEnvironmentSetDefaultInput,
  FineHostEnvironmentUpsertInput,
  FineHostLogsInput,
  FineHostParseComposeInput,
  FineHostProbeInput,
  FineHostThreadSelectInput,
  FineJiraAccountIdInput,
  FineJiraAccountUpsertInput,
  FineJiraAddCommentInput,
  FineJiraAssignInput,
  FineJiraAssignableUsersInput,
  FineJiraAttachmentDataInput,
  FineJiraCreateIssueInput,
  FineJiraCreateMetaInput,
  FineJiraDeleteFeatureProfileInput,
  FineJiraRunWorklogInput,
  FineJiraUpdateWorklogConfigInput,
  FineJiraUploadAttachmentsInput,
  FineJiraUpsertFeatureProfileInput,
  FineJiraIssueDetailInput,
  FineJiraLinkThreadInput,
  FineJiraMarkReadInput,
  FineJiraOverviewInput,
  FineJiraPollNowInput,
  FineJiraRuleIdInput,
  FineJiraRuleUpsertInput,
  FineJiraStartRoundInput,
  FineJiraTestJqlInput,
  FineJiraTransitionInput,
  FineJiraUnbindThreadInput,
  FineJiraUpdateRoundInput,
  FineKmsConfigUpdateInput,
  FineKmsMarkReadInput,
  FineKmsOverviewInput,
  FineKmsProbeInput,
  FineKmsScanNowInput,
  FineKmsSearchUsersInput,
  FineKnowledgeSearchInput,
  FinePluginBootstrapInput,
  FinePluginDeployInput,
  FinePluginScaffoldInput,
  FinePluginVerifyBuildInput,
  FineProjectBuildConfigUpdateInput,
  FineProjectStatusInput,
  FineSelfIterationApproveInput,
  FineSelfIterationConfigUpdateInput,
  FineSelfIterationMarkReadInput,
  FineSelfIterationOverviewInput,
  FineSelfIterationProposalDeleteInput,
  FineSelfIterationProposalStatusUpdateInput,
  FineSelfIterationScanInput,
  FineSkillAdoptInput,
  FineSkillDeleteInput,
  FineSkillDetailInput,
  FineSkillDoctorFixInput,
  FineSkillMetadataUpdateInput,
  FineSkillToggleTargetInput,
  FineSkillUpdateFromSourceInput,
  FineSkillsCategoriesUpdateInput,
  FineSkillsConfigUpdateInput,
  FineSkillsOverviewInput,
  FineSkillsTargetDeleteInput,
  FineSkillsTargetUpsertInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as RemoteEnvironmentAuthorization from "./authorization/service.ts";
import type { PreparedConnection } from "./connection/model.ts";
import * as ManagedRelay from "./relay/managedRelay.ts";
import { makeEnvironmentHttpApiGroupClient, makeEnvironmentHttpApiUrlBuilder } from "./rpc/http.ts";
import { executeAuthenticatedEnvironmentHttpRequest } from "./state/environmentHttpAuth.ts";

type FineCodeApiClient = Effect.Success<
  ReturnType<typeof makeEnvironmentHttpApiGroupClient<"finecode">>
>;

const finecodeRequest = Effect.fn("clientRuntime.finecode.request")(function* <A, E>(input: {
  readonly prepared: PreparedConnection;
  readonly method: "GET" | "POST";
  readonly timeoutMs?: number;
  readonly path: (urls: ReturnType<typeof makeEnvironmentHttpApiUrlBuilder>["finecode"]) => string;
  readonly run: (input: {
    readonly client: FineCodeApiClient;
    readonly headers: { readonly authorization?: string; readonly dpop?: string };
  }) => Effect.Effect<A, E>;
}) {
  return yield* executeAuthenticatedEnvironmentHttpRequest({
    group: "finecode",
    prepared: input.prepared,
    signer: yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner),
    remoteAuthorization: yield* Effect.serviceOption(
      RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization,
    ),
    method: input.method,
    url: input.path,
    timeoutMs: input.timeoutMs ?? 60_000,
    requestInit: { redirect: "error" },
    request: input.run,
  });
});

export const getFineToolchainDoctor = (prepared: PreparedConnection) =>
  finecodeRequest({
    prepared,
    method: "GET",
    path: (urls) => urls.toolchainDoctor(),
    run: ({ client, headers }) => client.toolchainDoctor({ headers }),
  });

export const scaffoldFinePlugin = (
  prepared: PreparedConnection,
  payload: FinePluginScaffoldInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 60_000,
    path: (urls) => urls.scaffoldPlugin(),
    run: ({ client, headers }) => client.scaffoldPlugin({ headers, payload }),
  });

export const getFineProjectStatus = (
  prepared: PreparedConnection,
  payload: FineProjectStatusInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.projectStatus(),
    run: ({ client, headers }) => client.projectStatus({ headers, payload }),
  });

export const updateFineProjectBuildConfig = (
  prepared: PreparedConnection,
  payload: FineProjectBuildConfigUpdateInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.updateProjectBuildConfig(),
    run: ({ client, headers }) => client.updateProjectBuildConfig({ headers, payload }),
  });

export const upsertFineHostEnvironment = (
  prepared: PreparedConnection,
  payload: FineHostEnvironmentUpsertInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.upsertHostEnvironment(),
    run: ({ client, headers }) => client.upsertHostEnvironment({ headers, payload }),
  });

export const deleteFineHostEnvironment = (
  prepared: PreparedConnection,
  payload: FineHostEnvironmentDeleteInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.deleteHostEnvironment(),
    run: ({ client, headers }) => client.deleteHostEnvironment({ headers, payload }),
  });

export const setDefaultFineHostEnvironment = (
  prepared: PreparedConnection,
  payload: FineHostEnvironmentSetDefaultInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.setDefaultHostEnvironment(),
    run: ({ client, headers }) => client.setDefaultHostEnvironment({ headers, payload }),
  });

export const selectThreadFineHostEnvironment = (
  prepared: PreparedConnection,
  payload: FineHostThreadSelectInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.selectThreadHostEnvironment(),
    run: ({ client, headers }) => client.selectThreadHostEnvironment({ headers, payload }),
  });

export const parseFineComposeFile = (
  prepared: PreparedConnection,
  payload: FineHostParseComposeInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.parseComposeFile(),
    run: ({ client, headers }) => client.parseComposeFile({ headers, payload }),
  });

export const getFineDockerStackStatus = (
  prepared: PreparedConnection,
  payload: FineDockerStackStatusInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 30_000,
    path: (urls) => urls.dockerStackStatus(),
    run: ({ client, headers }) => client.dockerStackStatus({ headers, payload }),
  });

export const deployFineDockerStack = (
  prepared: PreparedConnection,
  payload: FineDockerStackActionInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 240_000,
    path: (urls) => urls.dockerDeployStack(),
    run: ({ client, headers }) => client.dockerDeployStack({ headers, payload }),
  });

export const stopFineDockerStack = (
  prepared: PreparedConnection,
  payload: FineDockerStackActionInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 120_000,
    path: (urls) => urls.dockerStopStack(),
    run: ({ client, headers }) => client.dockerStopStack({ headers, payload }),
  });

export const upgradeFineDockerJars = (
  prepared: PreparedConnection,
  payload: FineDockerUpgradeJarsInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 300_000,
    path: (urls) => urls.dockerUpgradeJars(),
    run: ({ client, headers }) => client.dockerUpgradeJars({ headers, payload }),
  });

export const upgradeFineDockerDora = (
  prepared: PreparedConnection,
  payload: FineDockerUpgradeDoraInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 300_000,
    path: (urls) => urls.dockerUpgradeDora(),
    run: ({ client, headers }) => client.dockerUpgradeDora({ headers, payload }),
  });

export const probeFineHost = (prepared: PreparedConnection, payload: FineHostProbeInput) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 15_000,
    path: (urls) => urls.probeHost(),
    run: ({ client, headers }) => client.probeHost({ headers, payload }),
  });

export const bootstrapFineProject = (
  prepared: PreparedConnection,
  payload: FinePluginBootstrapInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.bootstrapProject(),
    run: ({ client, headers }) => client.bootstrapProject({ headers, payload }),
  });

export const verifyAndBuildFinePlugin = (
  prepared: PreparedConnection,
  payload: FinePluginVerifyBuildInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 5 * 60_000,
    path: (urls) => urls.verifyAndBuild(),
    run: ({ client, headers }) => client.verifyAndBuild({ headers, payload }),
  });

export const deployFinePlugin = (prepared: PreparedConnection, payload: FinePluginDeployInput) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 5 * 60_000,
    path: (urls) => urls.deployPlugin(),
    run: ({ client, headers }) => client.deployPlugin({ headers, payload }),
  });

export const readFineHostLogs = (prepared: PreparedConnection, payload: FineHostLogsInput) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.readHostLogs(),
    run: ({ client, headers }) => client.readHostLogs({ headers, payload }),
  });

export const syncFineHarness = (prepared: PreparedConnection, payload: FineHarnessSyncInput) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 90_000,
    path: (urls) => urls.syncHarness(),
    run: ({ client, headers }) => client.syncHarness({ headers, payload }),
  });

export const searchFineKnowledge = (
  prepared: PreparedConnection,
  payload: FineKnowledgeSearchInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.searchKnowledge(),
    run: ({ client, headers }) => client.searchKnowledge({ headers, payload }),
  });

export const getFineJiraOverview = (prepared: PreparedConnection, payload: FineJiraOverviewInput) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.jiraOverview(),
    run: ({ client, headers }) => client.jiraOverview({ headers, payload }),
  });

export const upsertFineJiraAccount = (
  prepared: PreparedConnection,
  payload: FineJiraAccountUpsertInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.jiraUpsertAccount(),
    run: ({ client, headers }) => client.jiraUpsertAccount({ headers, payload }),
  });

export const deleteFineJiraAccount = (
  prepared: PreparedConnection,
  payload: FineJiraAccountIdInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.jiraDeleteAccount(),
    run: ({ client, headers }) => client.jiraDeleteAccount({ headers, payload }),
  });

export const probeFineJiraAccount = (
  prepared: PreparedConnection,
  payload: FineJiraAccountIdInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 25_000,
    path: (urls) => urls.jiraProbeAccount(),
    run: ({ client, headers }) => client.jiraProbeAccount({ headers, payload }),
  });

export const listFineJiraFavouriteFilters = (
  prepared: PreparedConnection,
  payload: FineJiraAccountIdInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 25_000,
    path: (urls) => urls.jiraFavouriteFilters(),
    run: ({ client, headers }) => client.jiraFavouriteFilters({ headers, payload }),
  });

export const upsertFineJiraRule = (
  prepared: PreparedConnection,
  payload: FineJiraRuleUpsertInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.jiraUpsertRule(),
    run: ({ client, headers }) => client.jiraUpsertRule({ headers, payload }),
  });

export const deleteFineJiraRule = (prepared: PreparedConnection, payload: FineJiraRuleIdInput) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.jiraDeleteRule(),
    run: ({ client, headers }) => client.jiraDeleteRule({ headers, payload }),
  });

export const testFineJiraJql = (prepared: PreparedConnection, payload: FineJiraTestJqlInput) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 30_000,
    path: (urls) => urls.jiraTestJql(),
    run: ({ client, headers }) => client.jiraTestJql({ headers, payload }),
  });

export const pollFineJiraNow = (prepared: PreparedConnection, payload: FineJiraPollNowInput) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 45_000,
    path: (urls) => urls.jiraPollNow(),
    run: ({ client, headers }) => client.jiraPollNow({ headers, payload }),
  });

export const markFineJiraRead = (prepared: PreparedConnection, payload: FineJiraMarkReadInput) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.jiraMarkRead(),
    run: ({ client, headers }) => client.jiraMarkRead({ headers, payload }),
  });

export const getFineJiraIssueDetail = (
  prepared: PreparedConnection,
  payload: FineJiraIssueDetailInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 30_000,
    path: (urls) => urls.jiraIssueDetail(),
    run: ({ client, headers }) => client.jiraIssueDetail({ headers, payload }),
  });

export const getFineJiraAttachmentData = (
  prepared: PreparedConnection,
  payload: FineJiraAttachmentDataInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 30_000,
    path: (urls) => urls.jiraAttachmentData(),
    run: ({ client, headers }) => client.jiraAttachmentData({ headers, payload }),
  });

export const uploadFineJiraAttachments = (
  prepared: PreparedConnection,
  payload: FineJiraUploadAttachmentsInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 120_000,
    path: (urls) => urls.jiraUploadAttachments(),
    run: ({ client, headers }) => client.jiraUploadAttachments({ headers, payload }),
  });

export const addFineJiraComment = (
  prepared: PreparedConnection,
  payload: FineJiraAddCommentInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.jiraAddComment(),
    run: ({ client, headers }) => client.jiraAddComment({ headers, payload }),
  });

export const transitionFineJiraIssue = (
  prepared: PreparedConnection,
  payload: FineJiraTransitionInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.jiraTransitionIssue(),
    run: ({ client, headers }) => client.jiraTransitionIssue({ headers, payload }),
  });

export const assignFineJiraIssue = (prepared: PreparedConnection, payload: FineJiraAssignInput) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.jiraAssignIssue(),
    run: ({ client, headers }) => client.jiraAssignIssue({ headers, payload }),
  });

export const searchFineJiraAssignableUsers = (
  prepared: PreparedConnection,
  payload: FineJiraAssignableUsersInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.jiraAssignableUsers(),
    run: ({ client, headers }) => client.jiraAssignableUsers({ headers, payload }),
  });

export const linkFineJiraThread = (
  prepared: PreparedConnection,
  payload: FineJiraLinkThreadInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.jiraLinkThread(),
    run: ({ client, headers }) => client.jiraLinkThread({ headers, payload }),
  });

export const unbindFineJiraThread = (
  prepared: PreparedConnection,
  payload: FineJiraUnbindThreadInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.jiraUnbindThread(),
    run: ({ client, headers }) => client.jiraUnbindThread({ headers, payload }),
  });

export const startFineJiraRound = (
  prepared: PreparedConnection,
  payload: FineJiraStartRoundInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.jiraStartRound(),
    run: ({ client, headers }) => client.jiraStartRound({ headers, payload }),
  });

export const updateFineJiraRound = (
  prepared: PreparedConnection,
  payload: FineJiraUpdateRoundInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.jiraUpdateRound(),
    run: ({ client, headers }) => client.jiraUpdateRound({ headers, payload }),
  });

export const getFineJiraCreateMeta = (
  prepared: PreparedConnection,
  payload: FineJiraCreateMetaInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 30_000,
    path: (urls) => urls.jiraCreateMeta(),
    run: ({ client, headers }) => client.jiraCreateMeta({ headers, payload }),
  });

export const createFineJiraIssue = (
  prepared: PreparedConnection,
  payload: FineJiraCreateIssueInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 30_000,
    path: (urls) => urls.jiraCreateIssue(),
    run: ({ client, headers }) => client.jiraCreateIssue({ headers, payload }),
  });

export const updateFineJiraWorklogConfig = (
  prepared: PreparedConnection,
  payload: FineJiraUpdateWorklogConfigInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.jiraUpdateWorklogConfig(),
    run: ({ client, headers }) => client.jiraUpdateWorklogConfig({ headers, payload }),
  });

export const runFineJiraDailyWorklog = (
  prepared: PreparedConnection,
  payload: FineJiraRunWorklogInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 60_000,
    path: (urls) => urls.jiraRunDailyWorklog(),
    run: ({ client, headers }) => client.jiraRunDailyWorklog({ headers, payload }),
  });

export const upsertFineJiraFeatureProfile = (
  prepared: PreparedConnection,
  payload: FineJiraUpsertFeatureProfileInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 30_000,
    path: (urls) => urls.jiraUpsertFeatureProfile(),
    run: ({ client, headers }) => client.jiraUpsertFeatureProfile({ headers, payload }),
  });

export const deleteFineJiraFeatureProfile = (
  prepared: PreparedConnection,
  payload: FineJiraDeleteFeatureProfileInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.jiraDeleteFeatureProfile(),
    run: ({ client, headers }) => client.jiraDeleteFeatureProfile({ headers, payload }),
  });

export const getFineSkillsOverview = (
  prepared: PreparedConnection,
  payload: FineSkillsOverviewInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.skillsOverview(),
    run: ({ client, headers }) => client.skillsOverview({ headers, payload }),
  });

export const getFineSkillDetail = (prepared: PreparedConnection, payload: FineSkillDetailInput) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.skillDetail(),
    run: ({ client, headers }) => client.skillDetail({ headers, payload }),
  });

export const updateFineSkillsConfig = (
  prepared: PreparedConnection,
  payload: FineSkillsConfigUpdateInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.skillsUpdateConfig(),
    run: ({ client, headers }) => client.skillsUpdateConfig({ headers, payload }),
  });

export const upsertFineSkillsTarget = (
  prepared: PreparedConnection,
  payload: FineSkillsTargetUpsertInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.skillsUpsertTarget(),
    run: ({ client, headers }) => client.skillsUpsertTarget({ headers, payload }),
  });

export const deleteFineSkillsTarget = (
  prepared: PreparedConnection,
  payload: FineSkillsTargetDeleteInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.skillsDeleteTarget(),
    run: ({ client, headers }) => client.skillsDeleteTarget({ headers, payload }),
  });

export const toggleFineSkillTarget = (
  prepared: PreparedConnection,
  payload: FineSkillToggleTargetInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.skillToggleTarget(),
    run: ({ client, headers }) => client.skillToggleTarget({ headers, payload }),
  });

export const adoptFineSkills = (prepared: PreparedConnection, payload: FineSkillAdoptInput) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 60_000,
    path: (urls) => urls.skillAdopt(),
    run: ({ client, headers }) => client.skillAdopt({ headers, payload }),
  });

export const deleteFineSkill = (prepared: PreparedConnection, payload: FineSkillDeleteInput) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.skillDelete(),
    run: ({ client, headers }) => client.skillDelete({ headers, payload }),
  });

export const fixFineSkillsDoctorIssues = (
  prepared: PreparedConnection,
  payload: FineSkillDoctorFixInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 60_000,
    path: (urls) => urls.skillsDoctorFix(),
    run: ({ client, headers }) => client.skillsDoctorFix({ headers, payload }),
  });

export const updateFineSkillMetadata = (
  prepared: PreparedConnection,
  payload: FineSkillMetadataUpdateInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.skillUpdateMetadata(),
    run: ({ client, headers }) => client.skillUpdateMetadata({ headers, payload }),
  });

export const updateFineSkillsCategories = (
  prepared: PreparedConnection,
  payload: FineSkillsCategoriesUpdateInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.skillsUpdateCategories(),
    run: ({ client, headers }) => client.skillsUpdateCategories({ headers, payload }),
  });

export const updateFineSkillFromSource = (
  prepared: PreparedConnection,
  payload: FineSkillUpdateFromSourceInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 90_000,
    path: (urls) => urls.skillUpdateFromSource(),
    run: ({ client, headers }) => client.skillUpdateFromSource({ headers, payload }),
  });

export const getFineKmsOverview = (prepared: PreparedConnection, payload: FineKmsOverviewInput) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.kmsOverview(),
    run: ({ client, headers }) => client.kmsOverview({ headers, payload }),
  });

export const updateFineKmsConfig = (
  prepared: PreparedConnection,
  payload: FineKmsConfigUpdateInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.kmsUpdateConfig(),
    run: ({ client, headers }) => client.kmsUpdateConfig({ headers, payload }),
  });

export const probeFineKmsConnection = (prepared: PreparedConnection, payload: FineKmsProbeInput) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 30_000,
    path: (urls) => urls.kmsProbe(),
    run: ({ client, headers }) => client.kmsProbe({ headers, payload }),
  });

export const searchFineKmsUsers = (
  prepared: PreparedConnection,
  payload: FineKmsSearchUsersInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 30_000,
    path: (urls) => urls.kmsSearchUsers(),
    run: ({ client, headers }) => client.kmsSearchUsers({ headers, payload }),
  });

export const scanFineKmsNow = (prepared: PreparedConnection, payload: FineKmsScanNowInput) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 120_000,
    path: (urls) => urls.kmsScanNow(),
    run: ({ client, headers }) => client.kmsScanNow({ headers, payload }),
  });

export const markFineKmsRead = (prepared: PreparedConnection, payload: FineKmsMarkReadInput) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.kmsMarkRead(),
    run: ({ client, headers }) => client.kmsMarkRead({ headers, payload }),
  });

export const listFineDailyWorkflows = (
  prepared: PreparedConnection,
  payload: FineDailyWorkflowListInput = {},
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.dailyWorkflowsList(),
    run: ({ client, headers }) => client.dailyWorkflowsList({ headers, payload }),
  });

export const getFineDailyWorkflowDetail = (
  prepared: PreparedConnection,
  payload: FineDailyWorkflowDetailInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.dailyWorkflowDetail(),
    run: ({ client, headers }) => client.dailyWorkflowDetail({ headers, payload }),
  });

export const getFineCrmBiOverview = (
  prepared: PreparedConnection,
  payload: FineCrmBiOverviewInput = {},
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.crmBiOverview(),
    run: ({ client, headers }) => client.crmBiOverview({ headers, payload }),
  });

export const updateFineCrmBiConfig = (
  prepared: PreparedConnection,
  payload: FineCrmBiConfigUpdateInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    path: (urls) => urls.crmBiUpdateConfig(),
    run: ({ client, headers }) => client.crmBiUpdateConfig({ headers, payload }),
  });

export const probeFineCrmBiConnection = (
  prepared: PreparedConnection,
  payload: FineCrmBiProbeInput = {},
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 30_000,
    path: (urls) => urls.crmBiProbe(),
    run: ({ client, headers }) => client.crmBiProbe({ headers, payload }),
  });

export const listFineCrmBiReports = (
  prepared: PreparedConnection,
  payload: FineCrmBiReportCatalogInput = {},
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 30_000,
    path: (urls) => urls.crmBiReportCatalog(),
    run: ({ client, headers }) => client.crmBiReportCatalog({ headers, payload }),
  });

export const listFineCrmBiDatasets = (
  prepared: PreparedConnection,
  payload: FineCrmBiDatasetCatalogInput = {},
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 30_000,
    path: (urls) => urls.crmBiDatasetCatalog(),
    run: ({ client, headers }) => client.crmBiDatasetCatalog({ headers, payload }),
  });

export const inspectFineCrmBiDashboard = (
  prepared: PreparedConnection,
  payload: FineCrmBiDashboardInspectInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 30_000,
    path: (urls) => urls.crmBiInspectDashboard(),
    run: ({ client, headers }) => client.crmBiInspectDashboard({ headers, payload }),
  });

export const previewFineCrmBiDataset = (
  prepared: PreparedConnection,
  payload: FineCrmBiDatasetPreviewInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 30_000,
    path: (urls) => urls.crmBiPreviewDataset(),
    run: ({ client, headers }) => client.crmBiPreviewDataset({ headers, payload }),
  });

export const queryFineCrmBiApi = (prepared: PreparedConnection, payload: FineCrmBiApiQueryInput) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 30_000,
    path: (urls) => urls.crmBiQueryApi(),
    run: ({ client, headers }) => client.crmBiQueryApi({ headers, payload }),
  });

export const getFineSelfIterationOverview = (
  prepared: PreparedConnection,
  payload: FineSelfIterationOverviewInput = {},
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 15_000,
    path: (urls) => urls.selfIterationOverview(),
    run: ({ client, headers }) => client.selfIterationOverview({ headers, payload }),
  });

export const updateFineSelfIterationConfig = (
  prepared: PreparedConnection,
  payload: FineSelfIterationConfigUpdateInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 15_000,
    path: (urls) => urls.selfIterationUpdateConfig(),
    run: ({ client, headers }) => client.selfIterationUpdateConfig({ headers, payload }),
  });

export const scanFineSelfIterationNow = (
  prepared: PreparedConnection,
  payload: FineSelfIterationScanInput = {},
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 30_000,
    path: (urls) => urls.selfIterationScanNow(),
    run: ({ client, headers }) => client.selfIterationScanNow({ headers, payload }),
  });

export const approveFineSelfIterationProposal = (
  prepared: PreparedConnection,
  payload: FineSelfIterationApproveInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 30_000,
    path: (urls) => urls.selfIterationApproveProposal(),
    run: ({ client, headers }) => client.selfIterationApproveProposal({ headers, payload }),
  });

export const updateFineSelfIterationProposalStatus = (
  prepared: PreparedConnection,
  payload: FineSelfIterationProposalStatusUpdateInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 15_000,
    path: (urls) => urls.selfIterationUpdateProposalStatus(),
    run: ({ client, headers }) => client.selfIterationUpdateProposalStatus({ headers, payload }),
  });

export const deleteFineSelfIterationProposal = (
  prepared: PreparedConnection,
  payload: FineSelfIterationProposalDeleteInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 15_000,
    path: (urls) => urls.selfIterationDeleteProposal(),
    run: ({ client, headers }) => client.selfIterationDeleteProposal({ headers, payload }),
  });

export const markFineSelfIterationRead = (
  prepared: PreparedConnection,
  payload: FineSelfIterationMarkReadInput,
) =>
  finecodeRequest({
    prepared,
    method: "POST",
    timeoutMs: 15_000,
    path: (urls) => urls.selfIterationMarkRead(),
    run: ({ client, headers }) => client.selfIterationMarkRead({ headers, payload }),
  });
