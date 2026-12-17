import { OrchestratorMcpFailure, type ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as FineCrmBiService from "../../../finecode/FineCrmBiService.ts";
import * as FineHarnessService from "../../../finecode/FineHarnessService.ts";
import * as FineJiraService from "../../../finecode/FineJiraService.ts";
import { syncThreadJiraTitlePrefix } from "../../../finecode/fineJiraThreadTitle.ts";
import * as FinePluginService from "../../../finecode/FinePluginService.ts";
import * as FinePrReviewService from "../../../finecode/FinePrReviewService.ts";
import * as FineSelfIterationService from "../../../finecode/FineSelfIterationService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { readCaller } from "../../threadAccess.ts";
import { FineCodeToolkit } from "./tools.ts";

const resolveActiveProjectTarget = Effect.fn("FineCodeMcp.resolveActiveProjectTarget")(function* (
  explicitProjectId: ProjectId | undefined,
) {
  const callerInfo = yield* readCaller();
  const projectId = explicitProjectId ?? callerInfo.caller?.projectId;
  if (!projectId) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "projectId is required when calling outside a project thread.",
    });
  }
  const sameProject =
    explicitProjectId === undefined || explicitProjectId === callerInfo.caller?.projectId;
  const cwd = sameProject ? (callerInfo.caller?.worktreePath ?? undefined) : undefined;
  const threadId = sameProject ? callerInfo.caller?.id : undefined;
  return { projectId, cwd, threadId };
});

const requirePluginService = Effect.gen(function* () {
  const opt = yield* Effect.serviceOption(FinePluginService.FinePluginService);
  if (Option.isNone(opt)) {
    return yield* new OrchestratorMcpFailure({
      code: "orchestration_error",
      message: "FinePluginService is unavailable in this environment.",
    });
  }
  return opt.value;
});

const requireHarnessService = Effect.gen(function* () {
  const opt = yield* Effect.serviceOption(FineHarnessService.FineHarnessService);
  if (Option.isNone(opt)) {
    return yield* new OrchestratorMcpFailure({
      code: "orchestration_error",
      message: "FineHarnessService is unavailable in this environment.",
    });
  }
  return opt.value;
});

const requireJiraService = Effect.gen(function* () {
  const opt = yield* Effect.serviceOption(FineJiraService.FineJiraService);
  if (Option.isNone(opt)) {
    return yield* new OrchestratorMcpFailure({
      code: "orchestration_error",
      message: "FineJiraService is unavailable in this environment.",
    });
  }
  return opt.value;
});

const requireCrmBiService = Effect.gen(function* () {
  const opt = yield* Effect.serviceOption(FineCrmBiService.FineCrmBiService);
  if (Option.isNone(opt)) {
    return yield* new OrchestratorMcpFailure({
      code: "orchestration_error",
      message: "FineCrmBiService is unavailable in this environment.",
    });
  }
  return opt.value;
});

const requirePrReviewService = Effect.gen(function* () {
  const opt = yield* Effect.serviceOption(FinePrReviewService.FinePrReviewService);
  if (Option.isNone(opt)) {
    return yield* new OrchestratorMcpFailure({
      code: "orchestration_error",
      message: "FinePrReviewService is unavailable in this environment.",
    });
  }
  return opt.value;
});

const requireSelfIterationService = Effect.gen(function* () {
  const opt = yield* Effect.serviceOption(FineSelfIterationService.FineSelfIterationService);
  if (Option.isNone(opt)) {
    return yield* new OrchestratorMcpFailure({
      code: "orchestration_error",
      message: "FineSelfIterationService is unavailable in this environment.",
    });
  }
  return opt.value;
});

const toMcpFailure = (
  error:
    | FinePluginService.FinePluginServiceError
    | FineHarnessService.FineHarnessOperationError
    | FineJiraService.FineJiraServiceError
    | FineCrmBiService.FineCrmBiServiceError
    | FinePrReviewService.FinePrReviewServiceError
    | FineSelfIterationService.FineSelfIterationServiceError,
) =>
  new OrchestratorMcpFailure({
    code:
      error._tag === "FinePluginValidationError" ||
      error._tag === "FineJiraValidationError" ||
      error._tag === "FineCrmBiValidationError" ||
      error._tag === "FinePrReviewValidationError" ||
      error._tag === "FineSelfIterationValidationError"
        ? "invalid_request"
        : "orchestration_error",
    message: error.message,
  });

export const layer = McpToolAccess.toLayer(FineCodeToolkit, {
  fine_plugin_inspect: McpToolAccess.reads(
    Effect.fn("Mcp.fine_plugin_inspect")(function* (args) {
      const service = yield* requirePluginService;
      const target = yield* resolveActiveProjectTarget(args.projectId);
      const status = yield* service
        .getProjectStatus({
          projectId: target.projectId,
          ...(target.cwd ? { cwd: target.cwd } : {}),
          ...(target.threadId ? { threadId: target.threadId } : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
      return status.manifest;
    }),
  ),

  fine_search_knowledge: McpToolAccess.reads(
    Effect.fn("Mcp.fine_search_knowledge")(function* (args) {
      const harness = yield* requireHarnessService;
      return yield* harness
        .searchKnowledge({
          query: args.query,
          domain: args.domain ?? "all",
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_plugin_verify_and_build: McpToolAccess.writesWithCapability(
    Effect.fn("Mcp.fine_plugin_verify_and_build")(function* (args) {
      const service = yield* requirePluginService;
      const target = yield* resolveActiveProjectTarget(args.projectId);
      return yield* service
        .verifyAndBuild({
          projectId: target.projectId,
          ...(target.cwd ? { cwd: target.cwd } : {}),
          ...(args.skipGradleBuild !== undefined ? { skipGradleBuild: args.skipGradleBuild } : {}),
          ...(args.buildCommand !== undefined ? { buildCommand: args.buildCommand } : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_plugin_deploy: McpToolAccess.writesWithCapability(
    Effect.fn("Mcp.fine_plugin_deploy")(function* (args) {
      const service = yield* requirePluginService;
      const target = yield* resolveActiveProjectTarget(args.projectId);
      return yield* service
        .deployPlugin({
          projectId: target.projectId,
          ...(target.cwd ? { cwd: target.cwd } : {}),
          ...(target.threadId ? { threadId: target.threadId } : {}),
          ...(args.environmentId ? { environmentId: args.environmentId } : {}),
          rebuildFirst: args.rebuildFirst ?? false,
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_host_logs: McpToolAccess.reads(
    Effect.fn("Mcp.fine_host_logs")(function* (args) {
      const service = yield* requirePluginService;
      const target = yield* resolveActiveProjectTarget(args.projectId);
      return yield* service
        .readHostLogs({
          projectId: target.projectId,
          ...(target.threadId ? { threadId: target.threadId } : {}),
          ...(args.environmentId ? { environmentId: args.environmentId } : {}),
          ...(args.source ? { source: args.source } : {}),
          ...(args.maxEntries !== undefined ? { maxEntries: args.maxEntries } : {}),
          ...(args.filterOverride !== undefined ? { filterOverride: args.filterOverride } : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_docker_status: McpToolAccess.reads(
    Effect.fn("Mcp.fine_docker_status")(function* (args) {
      const service = yield* requirePluginService;
      const target = yield* resolveActiveProjectTarget(args.projectId);
      return yield* service
        .dockerStackStatus({
          projectId: target.projectId,
          ...(target.threadId ? { threadId: target.threadId } : {}),
          ...(args.environmentId ? { environmentId: args.environmentId } : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_docker_deploy: McpToolAccess.writesWithCapability(
    Effect.fn("Mcp.fine_docker_deploy")(function* (args) {
      const service = yield* requirePluginService;
      const target = yield* resolveActiveProjectTarget(args.projectId);
      const payload = {
        projectId: target.projectId,
        ...(target.threadId ? { threadId: target.threadId } : {}),
        ...(args.environmentId ? { environmentId: args.environmentId } : {}),
        ...(args.includeSharedInfra !== undefined
          ? { includeSharedInfra: args.includeSharedInfra }
          : {}),
      };
      if (args.action === "stop") {
        return yield* service.dockerStopStack(payload).pipe(Effect.mapError(toMcpFailure));
      }
      return yield* service.dockerDeployStack(payload).pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_docker_upgrade_jars: McpToolAccess.writesWithCapability(
    Effect.fn("Mcp.fine_docker_upgrade_jars")(function* (args) {
      const service = yield* requirePluginService;
      const target = yield* resolveActiveProjectTarget(args.projectId);
      return yield* service
        .dockerUpgradeJars({
          projectId: target.projectId,
          ...(target.threadId ? { threadId: target.threadId } : {}),
          ...(args.environmentId ? { environmentId: args.environmentId } : {}),
          sourceJarDir: args.sourceJarDir,
          ...(args.allowExtra !== undefined ? { allowExtra: args.allowExtra } : {}),
          ...(args.restartAfter !== undefined ? { restartAfter: args.restartAfter } : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_docker_upgrade_dora: McpToolAccess.writesWithCapability(
    Effect.fn("Mcp.fine_docker_upgrade_dora")(function* (args) {
      const service = yield* requirePluginService;
      const target = yield* resolveActiveProjectTarget(args.projectId);
      return yield* service
        .dockerUpgradeDora({
          projectId: target.projectId,
          ...(target.threadId ? { threadId: target.threadId } : {}),
          ...(args.environmentId ? { environmentId: args.environmentId } : {}),
          ...(args.aiImage !== undefined ? { aiImage: args.aiImage } : {}),
          ...(args.parserImage !== undefined ? { parserImage: args.parserImage } : {}),
          ...(args.aiArchivePath !== undefined ? { aiArchivePath: args.aiArchivePath } : {}),
          ...(args.parserArchivePath !== undefined
            ? { parserArchivePath: args.parserArchivePath }
            : {}),
          ...(args.dataAgentPluginZipPath !== undefined
            ? { dataAgentPluginZipPath: args.dataAgentPluginZipPath }
            : {}),
          ...(args.verifyCallback !== undefined ? { verifyCallback: args.verifyCallback } : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_jira_list_tasks: McpToolAccess.reads(
    Effect.fn("Mcp.fine_jira_list_tasks")(function* (args) {
      const service = yield* requireJiraService;
      const callerInfo = yield* readCaller();
      const projectId = args.allProjects
        ? undefined
        : (args.projectId ?? callerInfo.caller?.projectId);
      if (args.refresh) {
        return yield* service
          .pollNow(projectId ? { projectId } : {})
          .pipe(Effect.mapError(toMcpFailure));
      }
      return yield* service
        .getOverview(projectId ? { projectId } : {})
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_jira_get_issue: McpToolAccess.reads(
    Effect.fn("Mcp.fine_jira_get_issue")(function* (args) {
      const service = yield* requireJiraService;
      return yield* service
        .getIssueDetail({ accountId: args.accountId, issueKey: args.issueKey })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_jira_comment: McpToolAccess.writesWithCapability(
    Effect.fn("Mcp.fine_jira_comment")(function* (args) {
      const service = yield* requireJiraService;
      return yield* service
        .addComment({
          accountId: args.accountId,
          issueKey: args.issueKey,
          body: args.body,
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_jira_upload_attachments: McpToolAccess.writesWithCapability(
    Effect.fn("Mcp.fine_jira_upload_attachments")(function* (args) {
      const service = yield* requireJiraService;
      const callerInfo = yield* readCaller().pipe(Effect.orElseSucceed(() => undefined));
      let cwd = callerInfo?.caller?.worktreePath ?? undefined;
      if (!cwd && callerInfo?.caller?.projectId) {
        const projectsOpt = yield* Effect.serviceOption(ProjectService.ProjectService);
        if (Option.isSome(projectsOpt)) {
          const projectOpt = yield* projectsOpt.value
            .getById(callerInfo.caller.projectId)
            .pipe(Effect.orElseSucceed(() => Option.none()));
          if (Option.isSome(projectOpt)) {
            cwd = projectOpt.value.workspaceRoot;
          }
        }
      }
      return yield* service
        .uploadAttachments({
          accountId: args.accountId,
          issueKey: args.issueKey,
          filePaths: [...args.filePaths],
          ...(cwd ? { cwd } : {}),
          ...(args.skipExisting !== undefined ? { skipExisting: args.skipExisting } : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_jira_transition: McpToolAccess.writesWithCapability(
    Effect.fn("Mcp.fine_jira_transition")(function* (args) {
      const service = yield* requireJiraService;
      return yield* service
        .transitionIssue({
          accountId: args.accountId,
          issueKey: args.issueKey,
          transitionId: args.transitionId,
          ...(args.comment !== undefined ? { comment: args.comment } : {}),
          ...(args.fields !== undefined ? { fields: args.fields } : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_jira_create_meta: McpToolAccess.reads(
    Effect.fn("Mcp.fine_jira_create_meta")(function* (args) {
      const service = yield* requireJiraService;
      return yield* service
        .getCreateMeta({
          accountId: args.accountId,
          ...(args.projectKey !== undefined ? { projectKey: args.projectKey } : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_jira_create_issue: McpToolAccess.writesWithCapability(
    Effect.fn("Mcp.fine_jira_create_issue")(function* (args) {
      const service = yield* requireJiraService;
      const callerInfo = yield* readCaller().pipe(Effect.orElseSucceed(() => undefined));
      const projectId = args.projectId ?? callerInfo?.caller?.projectId;
      const overview = yield* service
        .getOverview(projectId ? { projectId } : {})
        .pipe(Effect.mapError(toMcpFailure));
      const profile = projectId
        ? (overview.featureProfiles ?? []).find((p) => p.projectId === projectId)
        : undefined;

      const accountId =
        args.accountId ??
        profile?.accountId ??
        overview.accounts.find((a) => a.id === "jira-work" || a.id === "fineres-work")?.id ??
        overview.accounts[0]?.id;
      if (!accountId) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "No Jira account configured. Please configure a Jira site first.",
        });
      }

      const parentKey = args.parentKey ?? profile?.parentIssueKey ?? undefined;
      const projectKey =
        args.projectKey ??
        profile?.projectKey ??
        (parentKey ? (parentKey.split("-")[0] ?? undefined) : undefined);
      if (!projectKey) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "projectKey is required when no parent task is bound to this project. Bind a parent task in Feature dev settings or pass projectKey explicitly.",
        });
      }

      let issueType = args.issueType;
      if (!issueType && parentKey) {
        issueType =
          (yield* service
            .resolveParentSubtaskType({ accountId, parentIssueKey: parentKey })
            .pipe(Effect.orElseSucceed(() => null))) ?? undefined;
      }
      if (!issueType) {
        const profileSubtask = profile?.subtaskIssueType;
        issueType =
          profileSubtask && !/(?:测试|qa|test|bug)/i.test(profileSubtask)
            ? profileSubtask
            : parentKey
              ? "子任务"
              : "Task";
      }

      const account = overview.accounts.find((a) => a.id === accountId);
      const assigneeUsername =
        args.assigneeUsername !== undefined
          ? args.assigneeUsername
          : args.adoptCurrentThread
            ? (account?.viewerUsername ?? (account?.username || undefined))
            : undefined;
      const docDir = args.docDir ?? profile?.docDir ?? "docs/features";
      const workflowKind = args.workflowKind ?? "feature";
      const baseBranch = profile?.baseBranch ?? "feature";

      const created = yield* service
        .createIssue({
          accountId,
          projectKey,
          issueType,
          summary: args.summary,
          ...(args.description !== undefined ? { description: args.description } : {}),
          ...(args.priority !== undefined ? { priority: args.priority } : {}),
          ...(assigneeUsername !== undefined ? { assigneeUsername } : {}),
          ...(parentKey !== undefined ? { parentKey } : {}),
          ...(args.taskCategory !== undefined ? { taskCategory: args.taskCategory } : {}),
          ...(args.topic !== undefined ? { topic: args.topic } : {}),
          ...(args.labels !== undefined ? { labels: [...args.labels] } : {}),
          ...(args.customFields !== undefined ? { customFields: args.customFields } : {}),
          ...(projectId ? { projectId } : {}),
          workflowKind,
          docDir,
        })
        .pipe(Effect.mapError(toMcpFailure));

      if (args.adoptCurrentThread && callerInfo?.caller?.id) {
        yield* service
          .startRound({
            accountId,
            issueKey: created.key,
            workflowKind,
            baseBranch,
            docDir,
            trigger: "new",
            threadId: callerInfo.caller.id,
            threadTitle: callerInfo.caller.title?.trim() || `${created.key} ${created.summary}`,
            ...(callerInfo.caller.worktreePath
              ? { worktreePath: callerInfo.caller.worktreePath }
              : {}),
          })
          .pipe(Effect.mapError(toMcpFailure));
        yield* syncThreadJiraTitlePrefix({
          threadId: callerInfo.caller.id,
          issueKey: created.key,
        });
      }

      return created;
    }),
  ),

  fine_jira_list_worklogs: McpToolAccess.reads(
    Effect.fn("Mcp.fine_jira_list_worklogs")(function* (args) {
      const service = yield* requireJiraService;
      return yield* service
        .listWorklogs({
          accountId: args.accountId,
          issueKey: args.issueKey,
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_jira_add_worklog: McpToolAccess.writesWithCapability(
    Effect.fn("Mcp.fine_jira_add_worklog")(function* (args) {
      const service = yield* requireJiraService;
      return yield* service
        .addWorklog({
          accountId: args.accountId,
          issueKey: args.issueKey,
          timeSpentSeconds: args.timeSpentSeconds,
          comment: args.comment,
          ...(args.started !== undefined ? { started: args.started } : {}),
          ...(args.skipIfLoggedToday !== undefined
            ? { skipIfLoggedToday: args.skipIfLoggedToday }
            : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_jira_run_daily_worklog: McpToolAccess.writesWithCapability(
    Effect.fn("Mcp.fine_jira_run_daily_worklog")(function* (args) {
      const service = yield* requireJiraService;
      return yield* service
        .runDailyWorklog({
          ...(args.accountId !== undefined ? { accountId: args.accountId } : {}),
          ...(args.dryRun !== undefined ? { dryRun: args.dryRun } : {}),
          ...(args.retryPendingDraft !== undefined
            ? { retryPendingDraft: args.retryPendingDraft }
            : {}),
          ...(args.overrideItems !== undefined ? { overrideItems: [...args.overrideItems] } : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_jira_round_update: McpToolAccess.writesWithCapability(
    Effect.fn("Mcp.fine_jira_round_update")(function* (args) {
      const service = yield* requireJiraService;
      const callerInfo = yield* readCaller().pipe(Effect.orElseSucceed(() => undefined));
      let accountId = args.accountId;
      let issueKey = args.issueKey;

      if ((!accountId || !issueKey) && callerInfo?.caller?.id) {
        const threadId = callerInfo.caller.id;
        const binding = yield* service
          .getThreadBinding(threadId)
          .pipe(Effect.orElseSucceed(() => null));
        if (binding) {
          accountId = accountId ?? binding.accountId;
          issueKey = issueKey ?? binding.issueKey;
        } else {
          const overview = yield* service.getOverview({}).pipe(Effect.mapError(toMcpFailure));
          const bound =
            overview.items.find((item) =>
              (item.rounds ?? []).some((round) => round.threadId === threadId),
            ) ?? overview.items.find((item) => item.linkedThreadIds.includes(threadId));
          if (bound) {
            accountId = accountId ?? bound.accountId;
            issueKey = issueKey ?? bound.key;
          }
        }
      }
      if (!accountId || !issueKey) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "accountId and issueKey are required when this thread is not yet bound to a Jira task.",
        });
      }

      return yield* service
        .updateRound({
          accountId,
          issueKey,
          ...(args.roundNumber !== undefined ? { roundNumber: args.roundNumber } : {}),
          ...(args.workflowKind !== undefined ? { workflowKind: args.workflowKind } : {}),
          ...(args.status !== undefined ? { status: args.status } : {}),
          ...(args.currentStep !== undefined ? { currentStep: args.currentStep } : {}),
          ...(args.rewindToStep !== undefined ? { rewindToStep: args.rewindToStep } : {}),
          ...(args.rewindReason !== undefined ? { rewindReason: args.rewindReason } : {}),
          ...(args.stepUpdates !== undefined ? { stepUpdates: [...args.stepUpdates] } : {}),
          ...(args.gate !== undefined ? { gate: args.gate } : {}),
          ...(args.clearGate !== undefined ? { clearGate: args.clearGate } : {}),
          ...(callerInfo?.caller?.worktreePath
            ? { worktreePath: callerInfo.caller.worktreePath }
            : {}),
          ...(callerInfo?.caller?.id ? { threadId: callerInfo.caller.id } : {}),
          ...(callerInfo?.caller?.title ? { threadTitle: callerInfo.caller.title } : {}),
          ...(args.docDir !== undefined ? { docDir: args.docDir } : {}),
          ...(args.docPaths !== undefined ? { docPaths: [...args.docPaths] } : {}),
          ...(args.experimentBranch !== undefined
            ? { experimentBranch: args.experimentBranch }
            : {}),
          ...(args.worklogActive !== undefined ? { worklogActive: args.worklogActive } : {}),
          ...(args.handedOffTo !== undefined ? { handedOffTo: args.handedOffTo } : {}),
          ...(args.commitSha !== undefined ? { commitSha: args.commitSha } : {}),
          ...(args.commentId !== undefined ? { commentId: args.commentId } : {}),
          ...(args.attachmentNames !== undefined
            ? { attachmentNames: [...args.attachmentNames] }
            : {}),
          ...(args.highRiskCount !== undefined ? { highRiskCount: args.highRiskCount } : {}),
          ...(args.archive !== undefined ? { archive: args.archive } : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_jira_bind_thread: McpToolAccess.writesWithCapability(
    Effect.fn("Mcp.fine_jira_bind_thread")(function* (args) {
      const service = yield* requireJiraService;
      const callerInfo = yield* readCaller().pipe(Effect.orElseSucceed(() => undefined));
      const threadId = callerInfo?.caller?.id;
      if (!threadId) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "fine_jira_bind_thread must be called from within a chat thread.",
        });
      }
      if (args.unbind) {
        const previous = yield* service
          .getThreadBinding(threadId)
          .pipe(Effect.orElseSucceed(() => null));
        const res = yield* service.unbindThread({ threadId }).pipe(Effect.mapError(toMcpFailure));
        yield* syncThreadJiraTitlePrefix({
          threadId,
          issueKey: null,
          previousIssueKey: previous?.issueKey ?? null,
        });
        return res;
      }
      if (!args.issueKey) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Provide issueKey (e.g. PROJ-101) to bind, or set unbind: true to unbind.",
        });
      }
      const res = yield* service
        .linkThread({
          threadId,
          issueKey: args.issueKey,
          ...(args.accountId ? { accountId: args.accountId } : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
      const binding = yield* service
        .getThreadBinding(threadId)
        .pipe(Effect.orElseSucceed(() => null));
      yield* syncThreadJiraTitlePrefix({
        threadId,
        issueKey: binding?.issueKey ?? null,
      });
      return res;
    }),
  ),

  fine_crmbi_status: McpToolAccess.reads(
    Effect.fn("Mcp.fine_crmbi_status")(function* (args) {
      const service = yield* requireCrmBiService;
      if (args.probe) {
        yield* service.probeConnection({}).pipe(Effect.ignore);
      }
      return yield* service.getOverview({}).pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_crmbi_list_reports: McpToolAccess.reads(
    Effect.fn("Mcp.fine_crmbi_list_reports")(function* (args) {
      const service = yield* requireCrmBiService;
      return yield* service
        .listReports({
          ...(args.keyword ? { keyword: args.keyword } : {}),
          ...(args.parentId ? { parentId: args.parentId } : {}),
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_crmbi_list_datasets: McpToolAccess.reads(
    Effect.fn("Mcp.fine_crmbi_list_datasets")(function* (args) {
      const service = yield* requireCrmBiService;
      return yield* service
        .listDatasets({
          ...(args.keyword ? { keyword: args.keyword } : {}),
          ...(args.packId ? { packId: args.packId } : {}),
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_crmbi_inspect_dashboard: McpToolAccess.reads(
    Effect.fn("Mcp.fine_crmbi_inspect_dashboard")(function* (args) {
      const service = yield* requireCrmBiService;
      return yield* service
        .inspectDashboard({ reportIdOrUrl: args.reportIdOrUrl })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_crmbi_preview_dataset: McpToolAccess.reads(
    Effect.fn("Mcp.fine_crmbi_preview_dataset")(function* (args) {
      const service = yield* requireCrmBiService;
      return yield* service
        .previewDataset({
          tableId: args.tableId,
          ...(args.packId ? { packId: args.packId } : {}),
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_crmbi_query_api: McpToolAccess.reads(
    Effect.fn("Mcp.fine_crmbi_query_api")(function* (args) {
      const service = yield* requireCrmBiService;
      return yield* service
        .queryApi({
          path: args.path,
          ...(args.method ? { method: args.method } : {}),
          ...(args.body !== undefined ? { body: args.body } : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_pr_review_inspect: McpToolAccess.reads(
    Effect.fn("Mcp.fine_pr_review_inspect")(function* (args) {
      const service = yield* requirePrReviewService;
      return yield* service
        .inspectPullRequest({
          ...(args.accountId ? { accountId: args.accountId } : {}),
          ...(args.url ? { url: args.url } : {}),
          ...(args.host ? { host: args.host } : {}),
          ...(args.projectKey ? { projectKey: args.projectKey } : {}),
          ...(args.repoSlug ? { repoSlug: args.repoSlug } : {}),
          ...(args.prNumber !== undefined ? { prNumber: args.prNumber } : {}),
          ...(args.downloadReport !== undefined ? { downloadReport: args.downloadReport } : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_pr_review_reply: McpToolAccess.writesWithCapability(
    Effect.fn("Mcp.fine_pr_review_reply")(function* (args) {
      const service = yield* requirePrReviewService;
      return yield* service
        .replyToScannerComment({
          ...(args.accountId ? { accountId: args.accountId } : {}),
          ...(args.url ? { url: args.url } : {}),
          ...(args.host ? { host: args.host } : {}),
          ...(args.projectKey ? { projectKey: args.projectKey } : {}),
          ...(args.repoSlug ? { repoSlug: args.repoSlug } : {}),
          ...(args.prNumber !== undefined ? { prNumber: args.prNumber } : {}),
          ...(args.parentCommentId ? { parentCommentId: args.parentCommentId } : {}),
          commitSha: args.commitSha,
          body: args.body,
          ...(args.fixCommitSha !== undefined ? { fixCommitSha: args.fixCommitSha } : {}),
          ...(args.reportSha256 !== undefined ? { reportSha256: args.reportSha256 } : {}),
          ...(args.force !== undefined ? { force: args.force } : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_pr_review_status: McpToolAccess.reads(
    Effect.fn("Mcp.fine_pr_review_status")(function* (args) {
      const service = yield* requirePrReviewService;
      return yield* service
        .getStatus(args.pollNow !== undefined ? { pollNow: args.pollNow } : {})
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_self_iteration_overview: McpToolAccess.reads(
    Effect.fn("Mcp.fine_self_iteration_overview")(function* () {
      const service = yield* requireSelfIterationService;
      return yield* service.getOverview().pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_self_iteration_record_proposals: McpToolAccess.writesWithCapability(
    Effect.fn("Mcp.fine_self_iteration_record_proposals")(function* (args) {
      const service = yield* requireSelfIterationService;
      return yield* service
        .recordProposals({
          ...(args.scanRunId ? { scanRunId: args.scanRunId } : {}),
          ...(args.summary !== undefined ? { summary: args.summary } : {}),
          proposals: args.proposals,
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  fine_self_iteration_complete_dev: McpToolAccess.writesWithCapability(
    Effect.fn("Mcp.fine_self_iteration_complete_dev")(function* (args) {
      const service = yield* requireSelfIterationService;
      return yield* service
        .completeDev({
          proposalId: args.proposalId,
          status: args.status,
          summary: args.summary,
          ...(args.error !== undefined ? { error: args.error } : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),
});
