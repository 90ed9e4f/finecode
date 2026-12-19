import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import {
  addFineJiraComment,
  assignFineJiraIssue,
  bootstrapFineProject,
  createFineJiraIssue,
  deleteFineHostEnvironment,
  deleteFineJiraAccount,
  deleteFineJiraFeatureProfile,
  deleteFineJiraRule,
  deployFineDockerStack,
  deployFinePlugin,
  getFineCrmBiOverview,
  getFineDailyWorkflowDetail,
  getFineDockerStackStatus,
  getFineJiraAttachmentData,
  getFineJiraCreateMeta,
  getFineJiraIssueDetail,
  getFineJiraOverview,
  getFineProjectStatus,
  getFineToolchainDoctor,
  inspectFineCrmBiDashboard,
  linkFineJiraThread,
  listFineCrmBiDatasets,
  listFineCrmBiReports,
  listFineDailyWorkflows,
  previewFineCrmBiDataset,
  probeFineCrmBiConnection,
  queryFineCrmBiApi,
  updateFineCrmBiConfig,
  unbindFineJiraThread,
  listFineJiraFavouriteFilters,
  markFineJiraRead,
  parseFineComposeFile,
  pollFineJiraNow,
  probeFineJiraAccount,
  probeFineHost,
  readFineHostLogs,
  runFineJiraDailyWorklog,
  scaffoldFinePlugin,
  searchFineJiraAssignableUsers,
  searchFineKnowledge,
  selectThreadFineHostEnvironment,
  setDefaultFineHostEnvironment,
  startFineJiraRound,
  stopFineDockerStack,
  syncFineHarness,
  testFineJiraJql,
  transitionFineJiraIssue,
  updateFineJiraRound,
  updateFineJiraWorklogConfig,
  uploadFineJiraAttachments,
  updateFineProjectBuildConfig,
  upgradeFineDockerDora,
  upgradeFineDockerJars,
  upsertFineHostEnvironment,
  upsertFineJiraAccount,
  upsertFineJiraFeatureProfile,
  upsertFineJiraRule,
  adoptFineSkills,
  deleteFineSkill,
  deleteFineSkillsTarget,
  fixFineSkillsDoctorIssues,
  getFineKmsOverview,
  getFineSkillDetail,
  getFineSkillsOverview,
  markFineKmsRead,
  probeFineKmsConnection,
  scanFineKmsNow,
  searchFineKmsUsers,
  toggleFineSkillTarget,
  updateFineKmsConfig,
  updateFineSkillFromSource,
  updateFineSkillMetadata,
  updateFineSkillsCategories,
  updateFineSkillsConfig,
  upsertFineSkillsTarget,
  verifyAndBuildFinePlugin,
  getFineSelfIterationOverview,
  updateFineSelfIterationConfig,
  scanFineSelfIterationNow,
  approveFineSelfIterationProposal,
  updateFineSelfIterationProposalStatus,
  deleteFineSelfIterationProposal,
  markFineSelfIterationRead,
} from "@t3tools/client-runtime/finecode";
import type {
  FineCrmBiApiQueryInput,
  FineCrmBiApiQueryResult,
  FineCrmBiConfigUpdateInput,
  FineCrmBiDashboardInspectInput,
  FineCrmBiDashboardInspectResult,
  FineCrmBiDatasetCatalogInput,
  FineCrmBiDatasetCatalogResult,
  FineCrmBiDatasetPreviewInput,
  FineCrmBiDatasetPreviewResult,
  FineCrmBiOverviewInput,
  FineCrmBiOverviewResult,
  FineCrmBiProbeInput,
  FineCrmBiProbeResult,
  FineCrmBiReportCatalogInput,
  FineCrmBiReportCatalogResult,
  FineDailyWorkflowDetailInput,
  FineDailyWorkflowDetailResult,
  FineDailyWorkflowListInput,
  FineDailyWorkflowListResult,
  FineDockerStackActionInput,
  FineDockerStackActionResult,
  FineDockerStackStatusInput,
  FineDockerStackStatusResult,
  FineDockerUpgradeDoraInput,
  FineDockerUpgradeDoraResult,
  FineDockerUpgradeJarsInput,
  FineDockerUpgradeJarsResult,
  FineHarnessStatus,
  FineHarnessSyncInput,
  FineHostEnvironmentDeleteInput,
  FineHostEnvironmentListResult,
  FineHostEnvironmentSetDefaultInput,
  FineHostEnvironmentUpsertInput,
  FineHostLogsInput,
  FineHostLogsResult,
  FineHostParseComposeInput,
  FineHostParseComposeResult,
  FineHostProbeInput,
  FineHostProbeResult,
  FineHostThreadSelectInput,
  FineSelfIterationApproveInput,
  FineSelfIterationApproveResult,
  FineSelfIterationConfigUpdateInput,
  FineSelfIterationMarkReadInput,
  FineSelfIterationOverviewInput,
  FineSelfIterationOverviewResult,
  FineSelfIterationProposalDeleteInput,
  FineSelfIterationProposalStatusUpdateInput,
  FineSelfIterationScanInput,
  FineSelfIterationScanResult,
  FineJiraAccount,
  FineJiraAccountIdInput,
  FineJiraAccountUpsertInput,
  FineJiraActionOk,
  FineJiraAddCommentInput,
  FineJiraAssignInput,
  FineJiraAssignableUsersInput,
  FineJiraAssignableUsersResult,
  FineJiraAttachmentDataInput,
  FineJiraAttachmentDataResult,
  FineJiraBugRound,
  FineJiraCreateIssueInput,
  FineJiraCreateIssueResult,
  FineJiraCreateMetaInput,
  FineJiraCreateMetaResult,
  FineJiraDeleteFeatureProfileInput,
  FineJiraProjectFeatureProfile,
  FineJiraRunWorklogInput,
  FineJiraRunWorklogResult,
  FineJiraStartRoundInput,
  FineJiraUpdateRoundInput,
  FineJiraUpdateWorklogConfigInput,
  FineJiraUploadAttachmentsInput,
  FineJiraUploadAttachmentsResult,
  FineJiraUpsertFeatureProfileInput,
  FineJiraWorklogStatus,
  FineJiraFavouriteFiltersResult,
  FineJiraIssueDetail,
  FineJiraIssueDetailInput,
  FineJiraLinkThreadInput,
  FineJiraMarkReadInput,
  FineJiraOverviewInput,
  FineJiraOverviewResult,
  FineJiraPollNowInput,
  FineJiraProjectRule,
  FineJiraRuleIdInput,
  FineJiraRuleUpsertInput,
  FineJiraTestJqlInput,
  FineJiraTestJqlResult,
  FineJiraTransitionInput,
  FineJiraUnbindThreadInput,
  FineKmsConfigUpdateInput,
  FineKmsMarkReadInput,
  FineKmsOverviewInput,
  FineKmsOverviewResult,
  FineKmsProbeInput,
  FineKmsProbeResult,
  FineKmsScanNowInput,
  FineKmsSearchUsersInput,
  FineKmsSearchUsersResult,
  FineKnowledgeSearchInput,
  FineKnowledgeSearchResult,
  FinePluginBootstrapInput,
  FinePluginBootstrapResult,
  FinePluginDeployInput,
  FinePluginDeployResult,
  FinePluginScaffoldInput,
  FinePluginScaffoldResult,
  FinePluginVerifyBuildInput,
  FinePluginVerifyBuildResult,
  FineProjectBuildConfigResult,
  FineProjectBuildConfigUpdateInput,
  FineProjectStatusInput,
  FineProjectStatusResult,
  FineSkillAdoptInput,
  FineSkillAdoptResult,
  FineSkillDeleteInput,
  FineSkillDetailInput,
  FineSkillDetailResult,
  FineSkillDoctorFixInput,
  FineSkillDoctorFixResult,
  FineSkillMetadataUpdateInput,
  FineSkillToggleTargetInput,
  FineSkillUpdateFromSourceInput,
  FineSkillUpdateFromSourceResult,
  FineSkillsCategoriesUpdateInput,
  FineSkillsConfigUpdateInput,
  FineSkillsOverviewInput,
  FineSkillsOverviewResult,
  FineSkillsTargetDeleteInput,
  FineSkillsTargetUpsertInput,
  FineToolchainDoctorResult,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import type { HttpClient } from "effect/http";

import { inEnvironmentSpeechRuntime } from "~/speech/runEnvironmentSpeech";

export type FineCallOutcome<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly error: string };

async function runFineEffect<A, E>(
  effect: Effect.Effect<A, E, HttpClient.HttpClient>,
): Promise<FineCallOutcome<A>> {
  const settled = await Effect.runPromise(Effect.result(inEnvironmentSpeechRuntime(effect)));
  return Result.match(settled, {
    onSuccess: (value): FineCallOutcome<A> => ({ ok: true, value }),
    onFailure: (err): FineCallOutcome<A> => ({
      ok: false,
      error: thrownErrorMessage(err) ?? String(err),
    }),
  });
}

export function callToolchainDoctor(
  prepared: PreparedConnection,
): Promise<FineCallOutcome<FineToolchainDoctorResult>> {
  return runFineEffect(getFineToolchainDoctor(prepared));
}

export function callScaffoldPlugin(
  prepared: PreparedConnection,
  payload: FinePluginScaffoldInput,
): Promise<FineCallOutcome<FinePluginScaffoldResult>> {
  return runFineEffect(scaffoldFinePlugin(prepared, payload));
}

export function callProjectStatus(
  prepared: PreparedConnection,
  payload: FineProjectStatusInput,
): Promise<FineCallOutcome<FineProjectStatusResult>> {
  return runFineEffect(getFineProjectStatus(prepared, payload));
}

export function callUpdateProjectBuildConfig(
  prepared: PreparedConnection,
  payload: FineProjectBuildConfigUpdateInput,
): Promise<FineCallOutcome<FineProjectBuildConfigResult>> {
  return runFineEffect(updateFineProjectBuildConfig(prepared, payload));
}

export function callUpsertHostEnvironment(
  prepared: PreparedConnection,
  payload: FineHostEnvironmentUpsertInput,
): Promise<FineCallOutcome<FineHostEnvironmentListResult>> {
  return runFineEffect(upsertFineHostEnvironment(prepared, payload));
}

export function callDeleteHostEnvironment(
  prepared: PreparedConnection,
  payload: FineHostEnvironmentDeleteInput,
): Promise<FineCallOutcome<FineHostEnvironmentListResult>> {
  return runFineEffect(deleteFineHostEnvironment(prepared, payload));
}

export function callSetDefaultHostEnvironment(
  prepared: PreparedConnection,
  payload: FineHostEnvironmentSetDefaultInput,
): Promise<FineCallOutcome<FineHostEnvironmentListResult>> {
  return runFineEffect(setDefaultFineHostEnvironment(prepared, payload));
}

export function callSelectThreadHostEnvironment(
  prepared: PreparedConnection,
  payload: FineHostThreadSelectInput,
): Promise<FineCallOutcome<FineHostEnvironmentListResult>> {
  return runFineEffect(selectThreadFineHostEnvironment(prepared, payload));
}

export function callParseComposeFile(
  prepared: PreparedConnection,
  payload: FineHostParseComposeInput,
): Promise<FineCallOutcome<FineHostParseComposeResult>> {
  return runFineEffect(parseFineComposeFile(prepared, payload));
}

export function callDockerStackStatus(
  prepared: PreparedConnection,
  payload: FineDockerStackStatusInput,
): Promise<FineCallOutcome<FineDockerStackStatusResult>> {
  return runFineEffect(getFineDockerStackStatus(prepared, payload));
}

export function callDockerDeployStack(
  prepared: PreparedConnection,
  payload: FineDockerStackActionInput,
): Promise<FineCallOutcome<FineDockerStackActionResult>> {
  return runFineEffect(deployFineDockerStack(prepared, payload));
}

export function callDockerStopStack(
  prepared: PreparedConnection,
  payload: FineDockerStackActionInput,
): Promise<FineCallOutcome<FineDockerStackActionResult>> {
  return runFineEffect(stopFineDockerStack(prepared, payload));
}

export function callDockerUpgradeJars(
  prepared: PreparedConnection,
  payload: FineDockerUpgradeJarsInput,
): Promise<FineCallOutcome<FineDockerUpgradeJarsResult>> {
  return runFineEffect(upgradeFineDockerJars(prepared, payload));
}

export function callDockerUpgradeDora(
  prepared: PreparedConnection,
  payload: FineDockerUpgradeDoraInput,
): Promise<FineCallOutcome<FineDockerUpgradeDoraResult>> {
  return runFineEffect(upgradeFineDockerDora(prepared, payload));
}

export function callProbeHost(
  prepared: PreparedConnection,
  payload: FineHostProbeInput,
): Promise<FineCallOutcome<FineHostProbeResult>> {
  return runFineEffect(probeFineHost(prepared, payload));
}

export function callBootstrapProject(
  prepared: PreparedConnection,
  payload: FinePluginBootstrapInput,
): Promise<FineCallOutcome<FinePluginBootstrapResult>> {
  return runFineEffect(bootstrapFineProject(prepared, payload));
}

export function callVerifyAndBuild(
  prepared: PreparedConnection,
  payload: FinePluginVerifyBuildInput,
): Promise<FineCallOutcome<FinePluginVerifyBuildResult>> {
  return runFineEffect(verifyAndBuildFinePlugin(prepared, payload));
}

export function callDeployPlugin(
  prepared: PreparedConnection,
  payload: FinePluginDeployInput,
): Promise<FineCallOutcome<FinePluginDeployResult>> {
  return runFineEffect(deployFinePlugin(prepared, payload));
}

export function callReadHostLogs(
  prepared: PreparedConnection,
  payload: FineHostLogsInput,
): Promise<FineCallOutcome<FineHostLogsResult>> {
  return runFineEffect(readFineHostLogs(prepared, payload));
}

export function callSyncHarness(
  prepared: PreparedConnection,
  payload: FineHarnessSyncInput,
): Promise<FineCallOutcome<FineHarnessStatus>> {
  return runFineEffect(syncFineHarness(prepared, payload));
}

export function callSearchKnowledge(
  prepared: PreparedConnection,
  payload: FineKnowledgeSearchInput,
): Promise<FineCallOutcome<FineKnowledgeSearchResult>> {
  return runFineEffect(searchFineKnowledge(prepared, payload));
}

export function callJiraOverview(
  prepared: PreparedConnection,
  payload: FineJiraOverviewInput,
): Promise<FineCallOutcome<FineJiraOverviewResult>> {
  return runFineEffect(getFineJiraOverview(prepared, payload));
}

export function callJiraUpsertAccount(
  prepared: PreparedConnection,
  payload: FineJiraAccountUpsertInput,
): Promise<FineCallOutcome<FineJiraAccount>> {
  return runFineEffect(upsertFineJiraAccount(prepared, payload));
}

export function callJiraDeleteAccount(
  prepared: PreparedConnection,
  payload: FineJiraAccountIdInput,
): Promise<FineCallOutcome<FineJiraActionOk>> {
  return runFineEffect(deleteFineJiraAccount(prepared, payload));
}

export function callJiraProbeAccount(
  prepared: PreparedConnection,
  payload: FineJiraAccountIdInput,
): Promise<FineCallOutcome<FineJiraAccount>> {
  return runFineEffect(probeFineJiraAccount(prepared, payload));
}

export function callJiraFavouriteFilters(
  prepared: PreparedConnection,
  payload: FineJiraAccountIdInput,
): Promise<FineCallOutcome<FineJiraFavouriteFiltersResult>> {
  return runFineEffect(listFineJiraFavouriteFilters(prepared, payload));
}

export function callJiraUpsertRule(
  prepared: PreparedConnection,
  payload: FineJiraRuleUpsertInput,
): Promise<FineCallOutcome<FineJiraProjectRule>> {
  return runFineEffect(upsertFineJiraRule(prepared, payload));
}

export function callJiraDeleteRule(
  prepared: PreparedConnection,
  payload: FineJiraRuleIdInput,
): Promise<FineCallOutcome<FineJiraActionOk>> {
  return runFineEffect(deleteFineJiraRule(prepared, payload));
}

export function callJiraTestJql(
  prepared: PreparedConnection,
  payload: FineJiraTestJqlInput,
): Promise<FineCallOutcome<FineJiraTestJqlResult>> {
  return runFineEffect(testFineJiraJql(prepared, payload));
}

export function callJiraPollNow(
  prepared: PreparedConnection,
  payload: FineJiraPollNowInput,
): Promise<FineCallOutcome<FineJiraOverviewResult>> {
  return runFineEffect(pollFineJiraNow(prepared, payload));
}

export function callJiraMarkRead(
  prepared: PreparedConnection,
  payload: FineJiraMarkReadInput,
): Promise<FineCallOutcome<FineJiraActionOk>> {
  return runFineEffect(markFineJiraRead(prepared, payload));
}

export function callJiraIssueDetail(
  prepared: PreparedConnection,
  payload: FineJiraIssueDetailInput,
): Promise<FineCallOutcome<FineJiraIssueDetail>> {
  return runFineEffect(getFineJiraIssueDetail(prepared, payload));
}

export function callJiraAttachmentData(
  prepared: PreparedConnection,
  payload: FineJiraAttachmentDataInput,
): Promise<FineCallOutcome<FineJiraAttachmentDataResult>> {
  return runFineEffect(getFineJiraAttachmentData(prepared, payload));
}

export function callJiraUploadAttachments(
  prepared: PreparedConnection,
  payload: FineJiraUploadAttachmentsInput,
): Promise<FineCallOutcome<FineJiraUploadAttachmentsResult>> {
  return runFineEffect(uploadFineJiraAttachments(prepared, payload));
}

export function callJiraAddComment(
  prepared: PreparedConnection,
  payload: FineJiraAddCommentInput,
): Promise<FineCallOutcome<FineJiraActionOk>> {
  return runFineEffect(addFineJiraComment(prepared, payload));
}

export function callJiraTransitionIssue(
  prepared: PreparedConnection,
  payload: FineJiraTransitionInput,
): Promise<FineCallOutcome<FineJiraActionOk>> {
  return runFineEffect(transitionFineJiraIssue(prepared, payload));
}

export function callJiraAssignIssue(
  prepared: PreparedConnection,
  payload: FineJiraAssignInput,
): Promise<FineCallOutcome<FineJiraActionOk>> {
  return runFineEffect(assignFineJiraIssue(prepared, payload));
}

export function callJiraAssignableUsers(
  prepared: PreparedConnection,
  payload: FineJiraAssignableUsersInput,
): Promise<FineCallOutcome<FineJiraAssignableUsersResult>> {
  return runFineEffect(searchFineJiraAssignableUsers(prepared, payload));
}

export function callJiraLinkThread(
  prepared: PreparedConnection,
  payload: FineJiraLinkThreadInput,
): Promise<FineCallOutcome<FineJiraActionOk>> {
  return runFineEffect(linkFineJiraThread(prepared, payload));
}

export function callJiraUnbindThread(
  prepared: PreparedConnection,
  payload: FineJiraUnbindThreadInput,
): Promise<FineCallOutcome<FineJiraActionOk>> {
  return runFineEffect(unbindFineJiraThread(prepared, payload));
}

export function callJiraStartRound(
  prepared: PreparedConnection,
  payload: FineJiraStartRoundInput,
): Promise<FineCallOutcome<FineJiraBugRound>> {
  return runFineEffect(startFineJiraRound(prepared, payload));
}

export function callJiraUpdateRound(
  prepared: PreparedConnection,
  payload: FineJiraUpdateRoundInput,
): Promise<FineCallOutcome<FineJiraBugRound>> {
  return runFineEffect(updateFineJiraRound(prepared, payload));
}

export function callJiraCreateMeta(
  prepared: PreparedConnection,
  payload: FineJiraCreateMetaInput,
): Promise<FineCallOutcome<FineJiraCreateMetaResult>> {
  return runFineEffect(getFineJiraCreateMeta(prepared, payload));
}

export function callJiraCreateIssue(
  prepared: PreparedConnection,
  payload: FineJiraCreateIssueInput,
): Promise<FineCallOutcome<FineJiraCreateIssueResult>> {
  return runFineEffect(createFineJiraIssue(prepared, payload));
}

export function callJiraUpdateWorklogConfig(
  prepared: PreparedConnection,
  payload: FineJiraUpdateWorklogConfigInput,
): Promise<FineCallOutcome<FineJiraWorklogStatus>> {
  return runFineEffect(updateFineJiraWorklogConfig(prepared, payload));
}

export function callJiraRunDailyWorklog(
  prepared: PreparedConnection,
  payload: FineJiraRunWorklogInput,
): Promise<FineCallOutcome<FineJiraRunWorklogResult>> {
  return runFineEffect(runFineJiraDailyWorklog(prepared, payload));
}

export function callJiraUpsertFeatureProfile(
  prepared: PreparedConnection,
  payload: FineJiraUpsertFeatureProfileInput,
): Promise<FineCallOutcome<FineJiraProjectFeatureProfile>> {
  return runFineEffect(upsertFineJiraFeatureProfile(prepared, payload));
}

export function callJiraDeleteFeatureProfile(
  prepared: PreparedConnection,
  payload: FineJiraDeleteFeatureProfileInput,
): Promise<FineCallOutcome<FineJiraActionOk>> {
  return runFineEffect(deleteFineJiraFeatureProfile(prepared, payload));
}

export function callSkillsOverview(
  prepared: PreparedConnection,
  payload: FineSkillsOverviewInput,
): Promise<FineCallOutcome<FineSkillsOverviewResult>> {
  return runFineEffect(getFineSkillsOverview(prepared, payload));
}

export function callSkillDetail(
  prepared: PreparedConnection,
  payload: FineSkillDetailInput,
): Promise<FineCallOutcome<FineSkillDetailResult>> {
  return runFineEffect(getFineSkillDetail(prepared, payload));
}

export function callSkillsUpdateConfig(
  prepared: PreparedConnection,
  payload: FineSkillsConfigUpdateInput,
): Promise<FineCallOutcome<FineSkillsOverviewResult>> {
  return runFineEffect(updateFineSkillsConfig(prepared, payload));
}

export function callSkillsUpsertTarget(
  prepared: PreparedConnection,
  payload: FineSkillsTargetUpsertInput,
): Promise<FineCallOutcome<FineSkillsOverviewResult>> {
  return runFineEffect(upsertFineSkillsTarget(prepared, payload));
}

export function callSkillsDeleteTarget(
  prepared: PreparedConnection,
  payload: FineSkillsTargetDeleteInput,
): Promise<FineCallOutcome<FineSkillsOverviewResult>> {
  return runFineEffect(deleteFineSkillsTarget(prepared, payload));
}

export function callSkillToggleTarget(
  prepared: PreparedConnection,
  payload: FineSkillToggleTargetInput,
): Promise<FineCallOutcome<FineSkillsOverviewResult>> {
  return runFineEffect(toggleFineSkillTarget(prepared, payload));
}

export function callSkillAdopt(
  prepared: PreparedConnection,
  payload: FineSkillAdoptInput,
): Promise<FineCallOutcome<FineSkillAdoptResult>> {
  return runFineEffect(adoptFineSkills(prepared, payload));
}

export function callSkillDelete(
  prepared: PreparedConnection,
  payload: FineSkillDeleteInput,
): Promise<FineCallOutcome<FineSkillsOverviewResult>> {
  return runFineEffect(deleteFineSkill(prepared, payload));
}

export function callSkillsDoctorFix(
  prepared: PreparedConnection,
  payload: FineSkillDoctorFixInput,
): Promise<FineCallOutcome<FineSkillDoctorFixResult>> {
  return runFineEffect(fixFineSkillsDoctorIssues(prepared, payload));
}

export function callSkillUpdateMetadata(
  prepared: PreparedConnection,
  payload: FineSkillMetadataUpdateInput,
): Promise<FineCallOutcome<FineSkillsOverviewResult>> {
  return runFineEffect(updateFineSkillMetadata(prepared, payload));
}

export function callSkillsUpdateCategories(
  prepared: PreparedConnection,
  payload: FineSkillsCategoriesUpdateInput,
): Promise<FineCallOutcome<FineSkillsOverviewResult>> {
  return runFineEffect(updateFineSkillsCategories(prepared, payload));
}

export function callSkillUpdateFromSource(
  prepared: PreparedConnection,
  payload: FineSkillUpdateFromSourceInput,
): Promise<FineCallOutcome<FineSkillUpdateFromSourceResult>> {
  return runFineEffect(updateFineSkillFromSource(prepared, payload));
}

export function callKmsOverview(
  prepared: PreparedConnection,
  payload: FineKmsOverviewInput = {},
): Promise<FineCallOutcome<FineKmsOverviewResult>> {
  return runFineEffect(getFineKmsOverview(prepared, payload));
}

export function callKmsUpdateConfig(
  prepared: PreparedConnection,
  payload: FineKmsConfigUpdateInput,
): Promise<FineCallOutcome<FineKmsOverviewResult>> {
  return runFineEffect(updateFineKmsConfig(prepared, payload));
}

export function callKmsProbe(
  prepared: PreparedConnection,
  payload: FineKmsProbeInput = {},
): Promise<FineCallOutcome<FineKmsProbeResult>> {
  return runFineEffect(probeFineKmsConnection(prepared, payload));
}

export function callKmsSearchUsers(
  prepared: PreparedConnection,
  payload: FineKmsSearchUsersInput,
): Promise<FineCallOutcome<FineKmsSearchUsersResult>> {
  return runFineEffect(searchFineKmsUsers(prepared, payload));
}

export function callKmsScanNow(
  prepared: PreparedConnection,
  payload: FineKmsScanNowInput = {},
): Promise<FineCallOutcome<FineKmsOverviewResult>> {
  return runFineEffect(scanFineKmsNow(prepared, payload));
}

export function callKmsMarkRead(
  prepared: PreparedConnection,
  payload: FineKmsMarkReadInput,
): Promise<FineCallOutcome<FineKmsOverviewResult>> {
  return runFineEffect(markFineKmsRead(prepared, payload));
}

export function callDailyWorkflowsList(
  prepared: PreparedConnection,
  payload: FineDailyWorkflowListInput = {},
): Promise<FineCallOutcome<FineDailyWorkflowListResult>> {
  return runFineEffect(listFineDailyWorkflows(prepared, payload));
}

export function callDailyWorkflowDetail(
  prepared: PreparedConnection,
  payload: FineDailyWorkflowDetailInput,
): Promise<FineCallOutcome<FineDailyWorkflowDetailResult>> {
  return runFineEffect(getFineDailyWorkflowDetail(prepared, payload));
}

export function callCrmBiOverview(
  prepared: PreparedConnection,
  payload: FineCrmBiOverviewInput = {},
): Promise<FineCallOutcome<FineCrmBiOverviewResult>> {
  return runFineEffect(getFineCrmBiOverview(prepared, payload));
}

export function callCrmBiUpdateConfig(
  prepared: PreparedConnection,
  payload: FineCrmBiConfigUpdateInput,
): Promise<FineCallOutcome<FineCrmBiOverviewResult>> {
  return runFineEffect(updateFineCrmBiConfig(prepared, payload));
}

export function callCrmBiProbe(
  prepared: PreparedConnection,
  payload: FineCrmBiProbeInput = {},
): Promise<FineCallOutcome<FineCrmBiProbeResult>> {
  return runFineEffect(probeFineCrmBiConnection(prepared, payload));
}

export function callCrmBiListReports(
  prepared: PreparedConnection,
  payload: FineCrmBiReportCatalogInput = {},
): Promise<FineCallOutcome<FineCrmBiReportCatalogResult>> {
  return runFineEffect(listFineCrmBiReports(prepared, payload));
}

export function callCrmBiListDatasets(
  prepared: PreparedConnection,
  payload: FineCrmBiDatasetCatalogInput = {},
): Promise<FineCallOutcome<FineCrmBiDatasetCatalogResult>> {
  return runFineEffect(listFineCrmBiDatasets(prepared, payload));
}

export function callCrmBiInspectDashboard(
  prepared: PreparedConnection,
  payload: FineCrmBiDashboardInspectInput,
): Promise<FineCallOutcome<FineCrmBiDashboardInspectResult>> {
  return runFineEffect(inspectFineCrmBiDashboard(prepared, payload));
}

export function callCrmBiPreviewDataset(
  prepared: PreparedConnection,
  payload: FineCrmBiDatasetPreviewInput,
): Promise<FineCallOutcome<FineCrmBiDatasetPreviewResult>> {
  return runFineEffect(previewFineCrmBiDataset(prepared, payload));
}

export function callCrmBiQueryApi(
  prepared: PreparedConnection,
  payload: FineCrmBiApiQueryInput,
): Promise<FineCallOutcome<FineCrmBiApiQueryResult>> {
  return runFineEffect(queryFineCrmBiApi(prepared, payload));
}

export function callSelfIterationOverview(
  prepared: PreparedConnection,
  payload: FineSelfIterationOverviewInput = {},
): Promise<FineCallOutcome<FineSelfIterationOverviewResult>> {
  return runFineEffect(getFineSelfIterationOverview(prepared, payload));
}

export function callSelfIterationUpdateConfig(
  prepared: PreparedConnection,
  payload: FineSelfIterationConfigUpdateInput,
): Promise<FineCallOutcome<FineSelfIterationOverviewResult>> {
  return runFineEffect(updateFineSelfIterationConfig(prepared, payload));
}

export function callSelfIterationScanNow(
  prepared: PreparedConnection,
  payload: FineSelfIterationScanInput = {},
): Promise<FineCallOutcome<FineSelfIterationScanResult>> {
  return runFineEffect(scanFineSelfIterationNow(prepared, payload));
}

export function callSelfIterationApproveProposal(
  prepared: PreparedConnection,
  payload: FineSelfIterationApproveInput,
): Promise<FineCallOutcome<FineSelfIterationApproveResult>> {
  return runFineEffect(approveFineSelfIterationProposal(prepared, payload));
}

export function callSelfIterationUpdateProposalStatus(
  prepared: PreparedConnection,
  payload: FineSelfIterationProposalStatusUpdateInput,
): Promise<FineCallOutcome<FineSelfIterationOverviewResult>> {
  return runFineEffect(updateFineSelfIterationProposalStatus(prepared, payload));
}

export function callSelfIterationDeleteProposal(
  prepared: PreparedConnection,
  payload: FineSelfIterationProposalDeleteInput,
): Promise<FineCallOutcome<FineSelfIterationOverviewResult>> {
  return runFineEffect(deleteFineSelfIterationProposal(prepared, payload));
}

export function callSelfIterationMarkRead(
  prepared: PreparedConnection,
  payload: FineSelfIterationMarkReadInput,
): Promise<FineCallOutcome<FineSelfIterationOverviewResult>> {
  return runFineEffect(markFineSelfIterationRead(prepared, payload));
}
