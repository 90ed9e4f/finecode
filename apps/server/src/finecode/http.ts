import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  EnvironmentHttpApi,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Option from "effect/Option";

import {
  annotateEnvironmentRequest,
  failEnvironmentInternal,
  failEnvironmentInvalidRequest,
  requireEnvironmentScope,
} from "../auth/http.ts";
import { traceLocalHandlerWork } from "../cloud/traceRelayRequest.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as FineCrmBiService from "./FineCrmBiService.ts";
import * as FineDailyWorkflowsService from "./FineDailyWorkflowsService.ts";
import * as FineHarnessService from "./FineHarnessService.ts";
import * as FineJiraService from "./FineJiraService.ts";
import { syncThreadJiraTitlePrefix } from "./fineJiraThreadTitle.ts";
import * as FineKmsService from "./FineKmsService.ts";
import * as FinePluginService from "./FinePluginService.ts";
import * as FinePrReviewService from "./FinePrReviewService.ts";
import * as FineSelfIterationService from "./FineSelfIterationService.ts";
import * as FineSkillsService from "./FineSkillsService.ts";

const failFinePluginError = Effect.fn("environment.finecode.failError")(function* (
  cause: FinePluginService.FinePluginServiceError | FineHarnessService.FineHarnessOperationError,
) {
  if (cause._tag === "FinePluginValidationError") {
    return yield* failEnvironmentInvalidRequest("invalid_command");
  }
  return yield* failEnvironmentInternal("internal_error", cause);
});

const failFineJiraError = Effect.fn("environment.finecode.failJiraError")(function* (
  cause: FineJiraService.FineJiraServiceError,
) {
  if (cause._tag === "FineJiraValidationError") {
    return yield* failEnvironmentInvalidRequest("invalid_command");
  }
  return yield* failEnvironmentInternal("internal_error", cause);
});

const failFineSkillsError = Effect.fn("environment.finecode.failSkillsError")(function* (
  cause: FineSkillsService.FineSkillsServiceError,
) {
  if (cause._tag === "FineSkillsValidationError") {
    return yield* failEnvironmentInvalidRequest("invalid_command");
  }
  return yield* failEnvironmentInternal("internal_error", cause);
});

const failFineKmsError = Effect.fn("environment.finecode.failKmsError")(function* (
  cause: FineKmsService.FineKmsServiceError,
) {
  if (cause._tag === "FineKmsValidationError") {
    return yield* failEnvironmentInvalidRequest("invalid_command");
  }
  return yield* failEnvironmentInternal("internal_error", cause);
});

const failFineDailyWorkflowError = Effect.fn("environment.finecode.failDailyWorkflowError")(
  function* (cause: FineDailyWorkflowsService.FineDailyWorkflowServiceError) {
    if (cause._tag === "FineDailyWorkflowValidationError") {
      return yield* failEnvironmentInvalidRequest("invalid_command");
    }
    return yield* failEnvironmentInternal("internal_error", cause);
  },
);

const failFineCrmBiError = Effect.fn("environment.finecode.failCrmBiError")(function* (
  cause: FineCrmBiService.FineCrmBiServiceError,
) {
  if (cause._tag === "FineCrmBiValidationError") {
    return yield* failEnvironmentInvalidRequest("invalid_command");
  }
  return yield* failEnvironmentInternal("internal_error", cause);
});

const failFinePrReviewError = Effect.fn("environment.finecode.failPrReviewError")(function* (
  cause: FinePrReviewService.FinePrReviewServiceError,
) {
  if (cause._tag === "FinePrReviewValidationError") {
    return yield* failEnvironmentInvalidRequest("invalid_command");
  }
  return yield* failEnvironmentInternal("internal_error", cause);
});

const failFineSelfIterationError = Effect.fn("environment.finecode.failSelfIterationError")(
  function* (cause: FineSelfIterationService.FineSelfIterationServiceError) {
    if (cause._tag === "FineSelfIterationValidationError") {
      return yield* failEnvironmentInvalidRequest("invalid_command");
    }
    return yield* failEnvironmentInternal("internal_error", cause);
  },
);

export const layer = HttpApiBuilder.group(
  EnvironmentHttpApi,
  "finecode",
  Effect.fnUntraced(function* (handlers) {
    const pluginService = yield* FinePluginService.FinePluginService;
    const harnessService = yield* FineHarnessService.FineHarnessService;
    const jiraService = yield* FineJiraService.FineJiraService;
    const kmsService = yield* FineKmsService.FineKmsService;
    const skillsService = yield* FineSkillsService.FineSkillsService;
    const dailyWorkflowsService = yield* FineDailyWorkflowsService.FineDailyWorkflowsService;
    const crmBiService = yield* FineCrmBiService.FineCrmBiService;
    const prReviewService = yield* FinePrReviewService.FinePrReviewService;
    const selfIterationService = yield* FineSelfIterationService.FineSelfIterationService;
    const projects = yield* ProjectService.ProjectService;

    const listProjectWorkspaceRoots = () =>
      projects.snapshot.pipe(
        Effect.map((snapshot) =>
          snapshot.projects
            .filter((project) => !project.deletedAt)
            .map((project) => project.workspaceRoot),
        ),
        Effect.orElseSucceed(() => [] as ReadonlyArray<string>),
      );

    return handlers
      .handle(
        "toolchainDoctor",
        Effect.fn("environment.finecode.toolchainDoctor")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* pluginService.toolchainDoctor.pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failEnvironmentInternal("internal_error", cause)),
          );
        }),
      )
      .handle(
        "scaffoldPlugin",
        Effect.fn("environment.finecode.scaffoldPlugin")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* pluginService.scaffoldPlugin(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePluginError(cause)),
          );
        }),
      )
      .handle(
        "projectStatus",
        Effect.fn("environment.finecode.projectStatus")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* pluginService.getProjectStatus(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePluginError(cause)),
          );
        }),
      )
      .handle(
        "updateProjectBuildConfig",
        Effect.fn("environment.finecode.updateProjectBuildConfig")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthSettingsWriteScope);
          return yield* pluginService.updateProjectBuildConfig(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePluginError(cause)),
          );
        }),
      )
      .handle(
        "updateHostProfile",
        Effect.fn("environment.finecode.updateHostProfile")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthSettingsWriteScope);
          return yield* pluginService.updateHostProfile(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePluginError(cause)),
          );
        }),
      )
      .handle(
        "upsertHostEnvironment",
        Effect.fn("environment.finecode.upsertHostEnvironment")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthSettingsWriteScope);
          return yield* pluginService.upsertHostEnvironment(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePluginError(cause)),
          );
        }),
      )
      .handle(
        "deleteHostEnvironment",
        Effect.fn("environment.finecode.deleteHostEnvironment")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthSettingsWriteScope);
          return yield* pluginService.deleteHostEnvironment(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePluginError(cause)),
          );
        }),
      )
      .handle(
        "setDefaultHostEnvironment",
        Effect.fn("environment.finecode.setDefaultHostEnvironment")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthSettingsWriteScope);
          return yield* pluginService.setDefaultHostEnvironment(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePluginError(cause)),
          );
        }),
      )
      .handle(
        "selectThreadHostEnvironment",
        Effect.fn("environment.finecode.selectThreadHostEnvironment")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* pluginService.selectThreadHostEnvironment(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePluginError(cause)),
          );
        }),
      )
      .handle(
        "parseComposeFile",
        Effect.fn("environment.finecode.parseComposeFile")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* pluginService.parseComposeFile(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePluginError(cause)),
          );
        }),
      )
      .handle(
        "dockerStackStatus",
        Effect.fn("environment.finecode.dockerStackStatus")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* pluginService.dockerStackStatus(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePluginError(cause)),
          );
        }),
      )
      .handle(
        "dockerDeployStack",
        Effect.fn("environment.finecode.dockerDeployStack")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* pluginService.dockerDeployStack(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePluginError(cause)),
          );
        }),
      )
      .handle(
        "dockerStopStack",
        Effect.fn("environment.finecode.dockerStopStack")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* pluginService.dockerStopStack(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePluginError(cause)),
          );
        }),
      )
      .handle(
        "dockerUpgradeJars",
        Effect.fn("environment.finecode.dockerUpgradeJars")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* pluginService.dockerUpgradeJars(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePluginError(cause)),
          );
        }),
      )
      .handle(
        "dockerUpgradeDora",
        Effect.fn("environment.finecode.dockerUpgradeDora")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* pluginService.dockerUpgradeDora(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePluginError(cause)),
          );
        }),
      )
      .handle(
        "probeHost",
        Effect.fn("environment.finecode.probeHost")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* pluginService.probeHost(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePluginError(cause)),
          );
        }),
      )
      .handle(
        "bootstrapProject",
        Effect.fn("environment.finecode.bootstrapProject")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* pluginService.bootstrapProject(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePluginError(cause)),
          );
        }),
      )
      .handle(
        "verifyAndBuild",
        Effect.fn("environment.finecode.verifyAndBuild")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* pluginService.verifyAndBuild(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePluginError(cause)),
          );
        }),
      )
      .handle(
        "deployPlugin",
        Effect.fn("environment.finecode.deployPlugin")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* pluginService.deployPlugin(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePluginError(cause)),
          );
        }),
      )
      .handle(
        "readHostLogs",
        Effect.fn("environment.finecode.readHostLogs")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* pluginService.readHostLogs(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePluginError(cause)),
          );
        }),
      )
      .handle(
        "harnessStatus",
        Effect.fn("environment.finecode.harnessStatus")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* harnessService.getStatus.pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failEnvironmentInternal("internal_error", cause)),
          );
        }),
      )
      .handle(
        "syncHarness",
        Effect.fn("environment.finecode.syncHarness")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthSettingsWriteScope);
          const projectOpt = args.payload.projectId
            ? yield* projects
                .getById(args.payload.projectId)
                .pipe(Effect.orElseSucceed(() => Option.none()))
            : Option.none();
          const workspaceRoot = Option.isSome(projectOpt)
            ? projectOpt.value.workspaceRoot
            : undefined;
          return yield* harnessService.sync({ ...args.payload, workspaceRoot }).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePluginError(cause)),
          );
        }),
      )
      .handle(
        "searchKnowledge",
        Effect.fn("environment.finecode.searchKnowledge")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* harnessService.searchKnowledge(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePluginError(cause)),
          );
        }),
      )
      .handle(
        "jiraOverview",
        Effect.fn("environment.finecode.jiraOverview")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* jiraService.getOverview(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "jiraUpsertAccount",
        Effect.fn("environment.finecode.jiraUpsertAccount")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthSettingsWriteScope);
          return yield* jiraService.upsertAccount(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "jiraDeleteAccount",
        Effect.fn("environment.finecode.jiraDeleteAccount")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthSettingsWriteScope);
          return yield* jiraService.deleteAccount(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "jiraProbeAccount",
        Effect.fn("environment.finecode.jiraProbeAccount")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthSettingsWriteScope);
          return yield* jiraService.probeAccount(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "jiraFavouriteFilters",
        Effect.fn("environment.finecode.jiraFavouriteFilters")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* jiraService.listFavouriteFilters(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "jiraUpsertRule",
        Effect.fn("environment.finecode.jiraUpsertRule")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthSettingsWriteScope);
          return yield* jiraService.upsertRule(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "jiraDeleteRule",
        Effect.fn("environment.finecode.jiraDeleteRule")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthSettingsWriteScope);
          return yield* jiraService.deleteRule(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "jiraTestJql",
        Effect.fn("environment.finecode.jiraTestJql")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* jiraService.testJql(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "jiraPollNow",
        Effect.fn("environment.finecode.jiraPollNow")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* jiraService.pollNow(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "jiraMarkRead",
        Effect.fn("environment.finecode.jiraMarkRead")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* jiraService.markRead(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "jiraIssueDetail",
        Effect.fn("environment.finecode.jiraIssueDetail")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* jiraService.getIssueDetail(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "jiraAttachmentData",
        Effect.fn("environment.finecode.jiraAttachmentData")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* jiraService.getAttachmentData(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "jiraUploadAttachments",
        Effect.fn("environment.finecode.jiraUploadAttachments")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* jiraService.uploadAttachments(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "jiraAddComment",
        Effect.fn("environment.finecode.jiraAddComment")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* jiraService.addComment(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "jiraTransitionIssue",
        Effect.fn("environment.finecode.jiraTransitionIssue")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* jiraService.transitionIssue(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "jiraAssignIssue",
        Effect.fn("environment.finecode.jiraAssignIssue")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* jiraService.assignIssue(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "jiraAssignableUsers",
        Effect.fn("environment.finecode.jiraAssignableUsers")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* jiraService.searchAssignableUsers(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "jiraLinkThread",
        Effect.fn("environment.finecode.jiraLinkThread")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          const result = yield* jiraService.linkThread(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
          const binding = yield* jiraService
            .getThreadBinding(args.payload.threadId)
            .pipe(Effect.orElseSucceed(() => null));
          yield* syncThreadJiraTitlePrefix({
            threadId: args.payload.threadId,
            issueKey: binding?.issueKey ?? null,
          });
          return result;
        }),
      )
      .handle(
        "jiraUnbindThread",
        Effect.fn("environment.finecode.jiraUnbindThread")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          const previous = yield* jiraService
            .getThreadBinding(args.payload.threadId)
            .pipe(Effect.orElseSucceed(() => null));
          const result = yield* jiraService.unbindThread(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
          yield* syncThreadJiraTitlePrefix({
            threadId: args.payload.threadId,
            issueKey: null,
            previousIssueKey: previous?.issueKey ?? null,
          });
          return result;
        }),
      )
      .handle(
        "jiraStartRound",
        Effect.fn("environment.finecode.jiraStartRound")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          const round = yield* jiraService.startRound(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
          if (args.payload.threadId) {
            yield* syncThreadJiraTitlePrefix({
              threadId: args.payload.threadId,
              issueKey: args.payload.issueKey,
            });
          }
          return round;
        }),
      )
      .handle(
        "jiraUpdateRound",
        Effect.fn("environment.finecode.jiraUpdateRound")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* jiraService.updateRound(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "jiraCreateMeta",
        Effect.fn("environment.finecode.jiraCreateMeta")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* jiraService.getCreateMeta(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "jiraCreateIssue",
        Effect.fn("environment.finecode.jiraCreateIssue")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* jiraService.createIssue(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "jiraListWorklogs",
        Effect.fn("environment.finecode.jiraListWorklogs")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* jiraService.listWorklogs(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "jiraAddWorklog",
        Effect.fn("environment.finecode.jiraAddWorklog")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* jiraService.addWorklog(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "jiraUpdateWorklogConfig",
        Effect.fn("environment.finecode.jiraUpdateWorklogConfig")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthSettingsWriteScope);
          return yield* jiraService.updateWorklogConfig(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "jiraRunDailyWorklog",
        Effect.fn("environment.finecode.jiraRunDailyWorklog")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* jiraService.runDailyWorklog(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "jiraUpsertFeatureProfile",
        Effect.fn("environment.finecode.jiraUpsertFeatureProfile")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthSettingsWriteScope);
          return yield* jiraService.upsertFeatureProfile(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "jiraDeleteFeatureProfile",
        Effect.fn("environment.finecode.jiraDeleteFeatureProfile")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthSettingsWriteScope);
          return yield* jiraService.deleteFeatureProfile(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineJiraError(cause)),
          );
        }),
      )
      .handle(
        "skillsOverview",
        Effect.fn("environment.finecode.skillsOverview")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* skillsService.getOverview(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineSkillsError(cause)),
          );
        }),
      )
      .handle(
        "skillDetail",
        Effect.fn("environment.finecode.skillDetail")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* skillsService.getSkillDetail(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineSkillsError(cause)),
          );
        }),
      )
      .handle(
        "skillsUpdateConfig",
        Effect.fn("environment.finecode.skillsUpdateConfig")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthSettingsWriteScope);
          return yield* skillsService.updateConfig(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineSkillsError(cause)),
          );
        }),
      )
      .handle(
        "skillsUpsertTarget",
        Effect.fn("environment.finecode.skillsUpsertTarget")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthSettingsWriteScope);
          return yield* skillsService.upsertCustomTarget(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineSkillsError(cause)),
          );
        }),
      )
      .handle(
        "skillsDeleteTarget",
        Effect.fn("environment.finecode.skillsDeleteTarget")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthSettingsWriteScope);
          return yield* skillsService.deleteCustomTarget(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineSkillsError(cause)),
          );
        }),
      )
      .handle(
        "skillToggleTarget",
        Effect.fn("environment.finecode.skillToggleTarget")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* skillsService.toggleTarget(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineSkillsError(cause)),
          );
        }),
      )
      .handle(
        "skillAdopt",
        Effect.fn("environment.finecode.skillAdopt")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* skillsService.adoptSkills(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineSkillsError(cause)),
          );
        }),
      )
      .handle(
        "skillDelete",
        Effect.fn("environment.finecode.skillDelete")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* skillsService.deleteSkill(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineSkillsError(cause)),
          );
        }),
      )
      .handle(
        "skillsDoctorFix",
        Effect.fn("environment.finecode.skillsDoctorFix")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* skillsService.fixDoctorIssues(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineSkillsError(cause)),
          );
        }),
      )
      .handle(
        "skillUpdateMetadata",
        Effect.fn("environment.finecode.skillUpdateMetadata")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthSettingsWriteScope);
          return yield* skillsService.updateSkillMetadata(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineSkillsError(cause)),
          );
        }),
      )
      .handle(
        "skillsUpdateCategories",
        Effect.fn("environment.finecode.skillsUpdateCategories")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthSettingsWriteScope);
          return yield* skillsService.updateCategories(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineSkillsError(cause)),
          );
        }),
      )
      .handle(
        "skillUpdateFromSource",
        Effect.fn("environment.finecode.skillUpdateFromSource")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* skillsService.updateSkillFromSource(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineSkillsError(cause)),
          );
        }),
      )
      .handle(
        "kmsOverview",
        Effect.fn("environment.finecode.kmsOverview")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* kmsService.getOverview(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineKmsError(cause)),
          );
        }),
      )
      .handle(
        "kmsUpdateConfig",
        Effect.fn("environment.finecode.kmsUpdateConfig")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthSettingsWriteScope);
          return yield* kmsService.updateConfig(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineKmsError(cause)),
          );
        }),
      )
      .handle(
        "kmsProbe",
        Effect.fn("environment.finecode.kmsProbe")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* kmsService.probeConnection(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineKmsError(cause)),
          );
        }),
      )
      .handle(
        "kmsSearchUsers",
        Effect.fn("environment.finecode.kmsSearchUsers")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* kmsService.searchUsers(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineKmsError(cause)),
          );
        }),
      )
      .handle(
        "kmsScanNow",
        Effect.fn("environment.finecode.kmsScanNow")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* kmsService.scanNow(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineKmsError(cause)),
          );
        }),
      )
      .handle(
        "kmsMarkRead",
        Effect.fn("environment.finecode.kmsMarkRead")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* kmsService.markRead(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineKmsError(cause)),
          );
        }),
      )
      .handle(
        "dailyWorkflowsList",
        Effect.fn("environment.finecode.dailyWorkflowsList")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          const workspaceRoots = yield* listProjectWorkspaceRoots();
          return yield* dailyWorkflowsService.listWorkflows({ workspaceRoots }).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineDailyWorkflowError(cause)),
          );
        }),
      )
      .handle(
        "dailyWorkflowDetail",
        Effect.fn("environment.finecode.dailyWorkflowDetail")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          const workspaceRoots = yield* listProjectWorkspaceRoots();
          return yield* dailyWorkflowsService
            .getWorkflowDetail(args.payload.id, { workspaceRoots })
            .pipe(
              traceLocalHandlerWork,
              Effect.catch((cause) => failFineDailyWorkflowError(cause)),
            );
        }),
      )
      .handle(
        "crmBiOverview",
        Effect.fn("environment.finecode.crmBiOverview")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* crmBiService.getOverview(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineCrmBiError(cause)),
          );
        }),
      )
      .handle(
        "crmBiUpdateConfig",
        Effect.fn("environment.finecode.crmBiUpdateConfig")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthSettingsWriteScope);
          return yield* crmBiService.updateConfig(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineCrmBiError(cause)),
          );
        }),
      )
      .handle(
        "crmBiProbe",
        Effect.fn("environment.finecode.crmBiProbe")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* crmBiService.probeConnection(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineCrmBiError(cause)),
          );
        }),
      )
      .handle(
        "crmBiReportCatalog",
        Effect.fn("environment.finecode.crmBiReportCatalog")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* crmBiService.listReports(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineCrmBiError(cause)),
          );
        }),
      )
      .handle(
        "crmBiDatasetCatalog",
        Effect.fn("environment.finecode.crmBiDatasetCatalog")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* crmBiService.listDatasets(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineCrmBiError(cause)),
          );
        }),
      )
      .handle(
        "crmBiInspectDashboard",
        Effect.fn("environment.finecode.crmBiInspectDashboard")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* crmBiService.inspectDashboard(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineCrmBiError(cause)),
          );
        }),
      )
      .handle(
        "crmBiPreviewDataset",
        Effect.fn("environment.finecode.crmBiPreviewDataset")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* crmBiService.previewDataset(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineCrmBiError(cause)),
          );
        }),
      )
      .handle(
        "crmBiQueryApi",
        Effect.fn("environment.finecode.crmBiQueryApi")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* crmBiService.queryApi(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineCrmBiError(cause)),
          );
        }),
      )
      .handle(
        "prReviewStatus",
        Effect.fn("environment.finecode.prReviewStatus")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* prReviewService.getStatus(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePrReviewError(cause)),
          );
        }),
      )
      .handle(
        "prReviewUpsertAccount",
        Effect.fn("environment.finecode.prReviewUpsertAccount")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthSettingsWriteScope);
          return yield* prReviewService.upsertAccount(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePrReviewError(cause)),
          );
        }),
      )
      .handle(
        "prReviewUpsertRule",
        Effect.fn("environment.finecode.prReviewUpsertRule")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthSettingsWriteScope);
          return yield* prReviewService.upsertWatchRule(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePrReviewError(cause)),
          );
        }),
      )
      .handle(
        "prReviewSeed",
        Effect.fn("environment.finecode.prReviewSeed")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthSettingsWriteScope);
          return yield* prReviewService.seedProcessedScan(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePrReviewError(cause)),
          );
        }),
      )
      .handle(
        "prReviewInspect",
        Effect.fn("environment.finecode.prReviewInspect")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* prReviewService.inspectPullRequest(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePrReviewError(cause)),
          );
        }),
      )
      .handle(
        "prReviewReply",
        Effect.fn("environment.finecode.prReviewReply")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* prReviewService.replyToScannerComment(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFinePrReviewError(cause)),
          );
        }),
      )
      .handle(
        "selfIterationOverview",
        Effect.fn("environment.finecode.selfIterationOverview")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* selfIterationService.getOverview().pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineSelfIterationError(cause)),
          );
        }),
      )
      .handle(
        "selfIterationUpdateConfig",
        Effect.fn("environment.finecode.selfIterationUpdateConfig")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthSettingsWriteScope);
          return yield* selfIterationService.updateConfig(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineSelfIterationError(cause)),
          );
        }),
      )
      .handle(
        "selfIterationScanNow",
        Effect.fn("environment.finecode.selfIterationScanNow")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* selfIterationService.scanNow(args.payload, "manual").pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineSelfIterationError(cause)),
          );
        }),
      )
      .handle(
        "selfIterationApproveProposal",
        Effect.fn("environment.finecode.selfIterationApproveProposal")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* selfIterationService.approveProposal(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineSelfIterationError(cause)),
          );
        }),
      )
      .handle(
        "selfIterationUpdateProposalStatus",
        Effect.fn("environment.finecode.selfIterationUpdateProposalStatus")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* selfIterationService.updateProposalStatus(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineSelfIterationError(cause)),
          );
        }),
      )
      .handle(
        "selfIterationDeleteProposal",
        Effect.fn("environment.finecode.selfIterationDeleteProposal")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          return yield* selfIterationService.deleteProposal(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineSelfIterationError(cause)),
          );
        }),
      )
      .handle(
        "selfIterationMarkRead",
        Effect.fn("environment.finecode.selfIterationMarkRead")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* selfIterationService.markRead(args.payload).pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failFineSelfIterationError(cause)),
          );
        }),
      );
  }),
);
