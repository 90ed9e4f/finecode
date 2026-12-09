import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  AuthOrchestrationOperateScope,
  AuthSettingsWriteScope,
  type EnvironmentId,
  type FineDockerStackStatusResult,
  type FineHostEnvironment,
  type FineHostLogSource,
  type FineHostLogsResult,
  type FineHostProbeResult,
  type FineKnowledgeDomain,
  type FineKnowledgeHit,
  type FinePluginVerifyBuildResult,
  type FineProjectStatusResult,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  BookOpenCheckIcon,
  BotIcon,
  CheckCircle2Icon,
  ContainerIcon,
  ExternalLinkIcon,
  FileSearchIcon,
  HammerIcon,
  MessageSquarePlusIcon,
  PackageCheckIcon,
  PlayIcon,
  PlugZapIcon,
  RefreshCwIcon,
  RocketIcon,
  ScrollTextIcon,
  Settings2Icon,
  ShieldCheckIcon,
  SquareIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { recordVisitForThread } from "~/browserHistoryStore";
import {
  type ComposerThreadTarget,
  readComposerDraftPrompt,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { previewEnvironment } from "~/state/preview";
import { useEnvironmentScope, usePreparedConnection } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { openPreviewSession } from "../preview/openPreviewSession";
import { useSettingsProjectGroups } from "../settings/useSettingsProjectGroups";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { toastManager } from "../ui/toast";
import { UpgradeDoraDialog, UpgradeProductJarsDialog } from "./DockerUpgradeDialogs";
import {
  callBootstrapProject,
  callDeployPlugin,
  callDockerDeployStack,
  callDockerStackStatus,
  callDockerStopStack,
  callProbeHost,
  callProjectStatus,
  callReadHostLogs,
  callSearchKnowledge,
  callSelectThreadHostEnvironment,
  callSyncHarness,
  callVerifyAndBuild,
} from "./finecodeClient";

type HostPanelTab = "host" | "logs" | "harness";

const LOG_SOURCE_OPTIONS: ReadonlyArray<{
  readonly id: FineHostLogSource;
  readonly label: string;
}> = [
  { id: "fanruan", label: msg("fanruan.log (FineBI)") },
  { id: "finebi", label: msg("FineBI container stdout") },
  { id: "ai", label: msg("FineAI container logs") },
  { id: "parser", label: msg("Parser container logs") },
];

const KNOWLEDGE_DOMAINS: ReadonlyArray<{
  readonly id: FineKnowledgeDomain;
  readonly label: string;
}> = [
  { id: "all", label: msg("All domains") },
  { id: "extension", label: msg("Extension points (SPI)") },
  { id: "api", label: msg("Platform Java APIs") },
  { id: "frontend", label: msg("FineUI frontend hooks") },
];

function formatServiceStatus(service: string, statusLabel: string): string {
  return `${service}: ${statusLabel}`;
}

function buildVerifyFixPrompt(
  report: FinePluginVerifyBuildResult,
  pluginLabel: string | null,
): string {
  const issueLines = report.issues.map(
    (issue) =>
      `- [${issue.severity.toUpperCase()}] (${issue.rule}) ${issue.file}: ${issue.message}`,
  );
  const sections: string[] = [
    `请定位并修复${pluginLabel ? `插件「${pluginLabel}」` : "当前插件工程"}在「校验并打包」中发现的问题，修复后请重新验证构建确保通过。`,
  ];
  if (issueLines.length > 0) {
    sections.push(`### 校验问题列表\n${issueLines.join("\n")}`);
  }
  if (report.buildOutputTail.trim().length > 0) {
    sections.push(`### 构建 / 校验日志输出\n\`\`\`text\n${report.buildOutputTail.trim()}\n\`\`\``);
  }
  return sections.join("\n\n");
}

function buildDeployFixPrompt(
  title: string,
  errorMessage: string | null,
  steps: ReadonlyArray<string>,
): string {
  const sections = [`请排查并修复以下部署问题（${title}）：`];
  if (errorMessage?.trim()) {
    sections.push(`### 错误信息\n\`\`\`text\n${errorMessage.trim()}\n\`\`\``);
  }
  if (steps.length > 0) {
    sections.push(`### 执行步骤\n${steps.map((step) => `- ${step}`).join("\n")}`);
  }
  return sections.join("\n\n");
}

function buildLogFixPrompt(stackTrace: string): string {
  return `请结合当前插件源码与底座调用链定位并修复以下宿主运行报错堆栈：\n\`\`\`text\n${stackTrace.trim()}\n\`\`\``;
}

export interface PluginHostPanelProps {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | undefined;
  readonly threadId: ThreadId;
  readonly cwd: string | null;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly isDraft: boolean;
}

export function PluginHostPanel(props: PluginHostPanelProps) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const handleNewThread = useNewThreadHandler();
  const projectGroups = useSettingsProjectGroups();
  const prepared = Option.getOrNull(usePreparedConnection(props.environmentId));
  const canOperate = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const canWriteSettings = useEnvironmentScope(props.environmentId, AuthSettingsWriteScope);
  const openPreview = useAtomCommand(previewEnvironment.open);

  const [status, setStatus] = useState<FineProjectStatusResult | null>(null);
  const [activeTab, setActiveTab] = useState<HostPanelTab>("host");
  const [busyAction, setBusyAction] = useState<
    | "verify"
    | "deploy"
    | "probe"
    | "sync"
    | "logs"
    | "docker-deploy"
    | "docker-stop"
    | "docker-status"
    | null
  >(null);
  const [verifyReport, setVerifyReport] = useState<FinePluginVerifyBuildResult | null>(null);
  const [probeResult, setProbeResult] = useState<FineHostProbeResult | null>(null);
  const [dockerStatus, setDockerStatus] = useState<FineDockerStackStatusResult | null>(null);
  const [dockerActionSteps, setDockerActionSteps] = useState<ReadonlyArray<string>>([]);
  const [logsResult, setLogsResult] = useState<FineHostLogsResult | null>(null);
  const [logSource, setLogSource] = useState<FineHostLogSource>("fanruan");

  const [logPackageFilter, setLogPackageFilter] = useState("");
  const [remoteGitUrl, setRemoteGitUrl] = useState("");
  const [jarDialogOpen, setJarDialogOpen] = useState(false);
  const [doraDialogOpen, setDoraDialogOpen] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchDomain, setSearchDomain] = useState<FineKnowledgeDomain>("all");
  const [searchHits, setSearchHits] = useState<ReadonlyArray<FineKnowledgeHit>>([]);

  const projectId = props.projectId;
  const cwd = props.cwd;
  const threadId = props.threadId;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fetch FanRuan plugin manifest and project/thread host environment state.
  useEffect(() => {
    if (!prepared || !projectId) return;
    let cancelled = false;
    void callProjectStatus(prepared, {
      projectId,
      ...(cwd ? { cwd } : {}),
      threadId,
    }).then((outcome) => {
      if (cancelled || !outcome.ok) return;
      const val = outcome.value;
      setStatus(val);
      setLogPackageFilter(val.hostProfile.logPackageFilter);
      setRemoteGitUrl(val.harness.remoteGitUrl);
      setDockerStatus(null);
      setDockerActionSteps([]);
      setProbeResult(null);
      const currentEnv = val.environments.find((env) => env.id === val.activeEnvironmentId);
      if (currentEnv?.mode === "docker") {
        void callDockerStackStatus(prepared, {
          projectId,
          threadId,
          environmentId: currentEnv.id,
        }).then((dockerOutcome) => {
          if (!cancelled && dockerOutcome.ok) {
            setDockerStatus(dockerOutcome.value);
          }
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [prepared, projectId, cwd, threadId]);

  if (!projectId) {
    return (
      <div className="flex h-full min-h-0 flex-col bg-background">
        <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border/70 px-3">
          <PlugZapIcon className="size-3.5 text-muted-foreground" />
          <span className="text-xs font-medium text-foreground">
            <T>Host debug</T>
          </span>
        </div>
        <div className="flex flex-1 items-center justify-center p-6 text-center text-xs text-muted-foreground">
          <T>Open a project thread to manage Docker hosts, plugin builds, and logs.</T>
        </div>
      </div>
    );
  }

  const environments: ReadonlyArray<FineHostEnvironment> = status?.environments ?? [];
  const activeEnvironment =
    environments.find((env) => env.id === status?.activeEnvironmentId) ?? null;

  const matchedProjectGroup = projectGroups.find((group) =>
    group.memberProjects.some(
      (member) => member.environmentId === props.environmentId && member.id === projectId,
    ),
  );
  const matchedMember = matchedProjectGroup?.memberProjects.find(
    (member) => member.environmentId === props.environmentId && member.id === projectId,
  );

  const createFixThread = async (prompt: string) => {
    const isCustomWorktree = Boolean(
      cwd && matchedMember && cwd.trim().length > 0 && cwd !== matchedMember.workspaceRoot,
    );
    const created = await handleNewThread(scopeProjectRef(props.environmentId, projectId), {
      envMode: isCustomWorktree ? "worktree" : "local",
      ...(isCustomWorktree && cwd ? { worktreePath: cwd } : {}),
      prompt,
    });
    if (created && prepared && activeEnvironment) {
      void callSelectThreadHostEnvironment(prepared, {
        projectId,
        threadId: created.threadId,
        environmentId: activeEnvironment.id,
      });
    }
  };

  const openProjectEnvironmentSettings = () => {
    void navigate({
      to: "/settings/projects",
      search: {
        project: matchedProjectGroup?.projectKey,
        machine: undefined,
        checkout: undefined,
      },
      hash: "project-fine-environments",
    });
  };

  const openHostInBrowser = async (targetUrl: string) => {
    if (props.isDraft || !targetUrl.trim()) return;
    const threadRef = scopeThreadRef(props.environmentId, props.threadId);
    const opened = await openPreviewSession({
      openPreview,
      threadRef,
      url: targetUrl.trim(),
    });
    if (opened._tag === "Success") {
      recordVisitForThread(threadRef, targetUrl.trim());
      useRightPanelStore.getState().openBrowser(threadRef, opened.value.tabId);
    }
  };

  const refreshStatus = async () => {
    if (!prepared) return;
    const outcome = await callProjectStatus(prepared, {
      projectId,
      ...(cwd ? { cwd } : {}),
      threadId,
    });
    if (outcome.ok) {
      setStatus(outcome.value);
      setLogPackageFilter(outcome.value.hostProfile.logPackageFilter);
    }
  };

  const handleSelectEnvironment = async (nextEnvId: string) => {
    if (!prepared || !canOperate) return;
    const outcome = await callSelectThreadHostEnvironment(prepared, {
      projectId,
      threadId,
      environmentId: nextEnvId,
    });
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Failed to switch debug environment"),
        description: outcome.error,
      });
      return;
    }
    setDockerStatus(null);
    setDockerActionSteps([]);
    setProbeResult(null);
    setLogsResult(null);
    await refreshStatus();
  };

  const handleRefreshDockerStatus = async (envOverride?: FineHostEnvironment) => {
    const env = envOverride ?? activeEnvironment;
    if (!prepared || !env || env.mode !== "docker") return;
    setBusyAction("docker-status");
    const outcome = await callDockerStackStatus(prepared, {
      projectId,
      threadId,
      environmentId: env.id,
    });
    setBusyAction(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Failed to inspect Docker stack"),
        description: outcome.error,
      });
      return;
    }
    setDockerStatus(outcome.value);
  };

  const handleDockerDeploy = async () => {
    if (!prepared || !canOperate || !activeEnvironment || activeEnvironment.mode !== "docker")
      return;
    setBusyAction("docker-deploy");
    const outcome = await callDockerDeployStack(prepared, {
      projectId,
      threadId,
      environmentId: activeEnvironment.id,
      includeSharedInfra: true,
    });
    setBusyAction(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Failed to deploy Docker environment"),
        description: outcome.error,
      });
      return;
    }
    setDockerStatus(outcome.value.status);
    setDockerActionSteps(outcome.value.steps);
    if (outcome.value.ok) {
      toastManager.add({
        type: "success",
        title: gt("Docker stack deployed ({name})", { name: activeEnvironment.name }),
        description: outcome.value.status.summary,
      });
      return;
    }
    const fixPrompt = buildDeployFixPrompt(
      `Docker 环境部署失败 (${activeEnvironment.name})`,
      outcome.value.errorMessage ?? outcome.value.status.summary,
      outcome.value.steps,
    );
    toastManager.add({
      type: "warning",
      title: gt("Docker deploy reported an issue"),
      description: outcome.value.errorMessage ?? outcome.value.status.summary,
      actionProps: {
        children: gt("Create thread to fix"),
        onClick: () => void createFixThread(fixPrompt),
      },
      data: {
        actionLayout: "stacked-end",
        actionVariant: "default",
        dismissAfterVisibleMs: 15_000,
      },
    });
  };

  const handleDockerStop = async () => {
    if (!prepared || !canOperate || !activeEnvironment || activeEnvironment.mode !== "docker")
      return;
    setBusyAction("docker-stop");
    const outcome = await callDockerStopStack(prepared, {
      projectId,
      threadId,
      environmentId: activeEnvironment.id,
    });
    setBusyAction(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Failed to stop Docker environment"),
        description: outcome.error,
      });
      return;
    }
    setDockerStatus(outcome.value.status);
    setDockerActionSteps(outcome.value.steps);
    toastManager.add({
      type: outcome.value.ok ? "success" : "warning",
      title: outcome.value.ok
        ? gt("Docker stack stopped ({name})", { name: activeEnvironment.name })
        : gt("Docker stop reported an issue"),
      description: outcome.value.errorMessage ?? outcome.value.status.summary,
    });
  };

  const handleProbeHost = async () => {
    if (!prepared) return;
    setBusyAction("probe");
    const outcome = await callProbeHost(prepared, {
      projectId,
      threadId,
      ...(activeEnvironment ? { environmentId: activeEnvironment.id } : {}),
    });
    setBusyAction(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Host probe failed"),
        description: outcome.error,
      });
      return;
    }
    setProbeResult(outcome.value);
  };

  const handleBootstrapChecks = async () => {
    if (!prepared || !canOperate) return;
    const outcome = await callBootstrapProject(prepared, {
      projectId,
      ...(cwd ? { cwd } : {}),
    });
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Failed to inject FineCode checks"),
        description: outcome.error,
      });
      return;
    }
    await refreshStatus();
    toastManager.add({
      type: "success",
      title: gt("FineCode plugin gates configured"),
      description:
        outcome.value.writtenFiles.length > 0
          ? outcome.value.writtenFiles.join(", ")
          : gt("All gate files are already in place."),
    });
  };

  const handleVerifyBuild = async (skipGradleBuild: boolean) => {
    if (!prepared || !canOperate) return;
    setBusyAction("verify");
    const outcome = await callVerifyAndBuild(prepared, {
      projectId,
      ...(cwd ? { cwd } : {}),
      skipGradleBuild,
    });
    setBusyAction(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Plugin check failed"),
        description: outcome.error,
      });
      return;
    }
    setVerifyReport(outcome.value);
    setActiveTab("host");
    if (outcome.value.ok) {
      toastManager.add({
        type: "success",
        title: gt("Plugin checks & build passed"),
        description: outcome.value.artifactZipPath ?? outcome.value.buildOutputTail.slice(0, 140),
      });
      return;
    }
    const fixPrompt = buildVerifyFixPrompt(
      outcome.value,
      status?.manifest.name ?? status?.manifest.pluginId ?? null,
    );
    toastManager.add({
      type: "warning",
      title: gt("Plugin checks reported issues"),
      description: outcome.value.buildOutputTail.slice(0, 180) || outcome.value.issues[0]?.message,
      actionProps: {
        children: gt("Create thread to fix"),
        onClick: () => void createFixThread(fixPrompt),
      },
      data: {
        actionLayout: "stacked-end",
        actionVariant: "default",
        dismissAfterVisibleMs: 15_000,
      },
    });
  };

  const handleDeploy = async () => {
    if (!prepared || !canOperate) return;
    setBusyAction("deploy");
    const outcome = await callDeployPlugin(prepared, {
      projectId,
      ...(cwd ? { cwd } : {}),
      threadId,
      ...(activeEnvironment ? { environmentId: activeEnvironment.id } : {}),
      rebuildFirst: true,
    });
    setBusyAction(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Hot-deploy failed"),
        description: outcome.error,
      });
      return;
    }
    if (!outcome.value.ok) {
      const fixPrompt = buildDeployFixPrompt(
        "插件热部署失败",
        outcome.value.errorMessage,
        outcome.value.steps,
      );
      toastManager.add({
        type: "warning",
        title: gt("Hot-deploy incomplete"),
        description: outcome.value.errorMessage ?? outcome.value.steps.join(" → "),
        actionProps: {
          children: gt("Create thread to fix"),
          onClick: () => void createFixThread(fixPrompt),
        },
        data: {
          actionLayout: "stacked-end",
          actionVariant: "default",
          dismissAfterVisibleMs: 15_000,
        },
      });
      setActiveTab("host");
      return;
    }
    toastManager.add({
      type: "success",
      title: gt("Plugin hot-deployed to FineBI host"),
      description: outcome.value.steps.join(" → "),
    });
    if (outcome.value.previewUrl) {
      await openHostInBrowser(outcome.value.previewUrl);
    }
  };

  const handleFetchLogs = async (sourceOverride?: FineHostLogSource) => {
    if (!prepared) return;
    const effectiveSource = sourceOverride ?? logSource;
    setBusyAction("logs");
    const outcome = await callReadHostLogs(prepared, {
      projectId,
      threadId,
      ...(activeEnvironment ? { environmentId: activeEnvironment.id } : {}),
      source: effectiveSource,
      maxEntries: 20,
      ...(logPackageFilter.trim().length > 0 ? { filterOverride: logPackageFilter.trim() } : {}),
    });
    setBusyAction(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Failed to read host logs"),
        description: outcome.error,
      });
      return;
    }
    setLogsResult(outcome.value);
  };

  const insertPromptIntoCurrentComposer = (snippet: string) => {
    const store = useComposerDraftStore.getState();
    const existing = readComposerDraftPrompt(props.composerDraftTarget) ?? "";
    const nextPrompt = existing.trim().length > 0 ? `${existing}\n\n${snippet}` : snippet;
    store.setPrompt(props.composerDraftTarget, nextPrompt);
    toastManager.add({
      type: "success",
      title: gt("Inserted issue details into composer"),
    });
  };

  const insertStackTraceIntoComposer = (stackTrace: string) => {
    insertPromptIntoCurrentComposer(buildLogFixPrompt(stackTrace));
  };

  const handleSyncHarness = async () => {
    if (!prepared || !canWriteSettings) return;
    setBusyAction("sync");
    const outcome = await callSyncHarness(prepared, {
      ...(remoteGitUrl.trim().length > 0 ? { remoteGitUrl: remoteGitUrl.trim() } : {}),
      projectId,
    });
    setBusyAction(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Harness sync failed"),
        description: outcome.error,
      });
      return;
    }
    await refreshStatus();
    toastManager.add({
      type: "success",
      title: gt("FineCode Harness synchronized"),
      description: gt("{skills} skills and {entries} API entries active.", {
        skills: String(outcome.value.skillCount),
        entries: String(outcome.value.knowledgeEntryCount),
      }),
    });
  };

  const handleKnowledgeSearch = async () => {
    if (!prepared || !searchQuery.trim()) return;
    const outcome = await callSearchKnowledge(prepared, {
      query: searchQuery.trim(),
      domain: searchDomain,
      limit: 8,
    });
    if (outcome.ok) {
      setSearchHits(outcome.value.hits);
    }
  };

  const manifest = status?.manifest ?? null;
  const isPlugin = manifest?.isFanRuanPlugin === true;
  const isDockerEnv = activeEnvironment?.mode === "docker";
  const effectiveServerUrl = activeEnvironment?.serverUrl ?? status?.hostProfile.serverUrl ?? "";

  const tabs: ReadonlyArray<{
    readonly id: HostPanelTab;
    readonly label: string;
    readonly icon: typeof PlugZapIcon;
  }> = [
    { id: "host", label: gt("Host Joint Debug"), icon: PlugZapIcon },
    { id: "logs", label: gt("Host Logs"), icon: ScrollTextIcon },
    { id: "harness", label: gt("Harness & SPI Search"), icon: BookOpenCheckIcon },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3">
        <div className="flex min-w-0 items-center gap-2">
          <PlugZapIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate text-xs font-medium text-foreground">
            {isPlugin && manifest
              ? (manifest.name ?? manifest.pluginId ?? gt("Host debug"))
              : gt("Host debug")}
          </span>
          {isPlugin && manifest ? (
            <Badge size="sm" variant="outline">
              <T>
                <Var>{manifest.extensionPoints.length}</Var> SPI
              </T>
            </Badge>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            size="icon-xs"
            variant="ghost"
            onClick={() => {
              void refreshStatus();
              if (isDockerEnv) void handleRefreshDockerStatus();
            }}
            disabled={busyAction !== null}
            aria-label={gt("Refresh stack")}
            title={gt("Refresh stack")}
          >
            <RefreshCwIcon className="size-3.5" />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            onClick={openProjectEnvironmentSettings}
            aria-label={gt("Manage project debug environments")}
            title={gt("Manage project debug environments")}
          >
            <Settings2Icon className="size-3.5" />
          </Button>
        </div>
      </div>

      <div className="shrink-0 space-y-2 border-b border-border/70 px-3 py-2.5">
        {isPlugin && manifest?.pluginId ? (
          <div className="truncate font-mono text-2xs text-muted-foreground">
            {manifest.pluginId}
            {manifest.version ? ` · v${manifest.version}` : ""}
          </div>
        ) : null}

        <div className="flex items-center gap-1.5">
          {environments.length > 0 ? (
            <div className="min-w-0 flex-1">
              <Select
                value={activeEnvironment?.id ?? ""}
                onValueChange={(value) => {
                  if (value) void handleSelectEnvironment(value);
                }}
              >
                <SelectTrigger size="sm" aria-label={gt("Session debug environment")}>
                  <SelectValue>
                    {activeEnvironment ? (
                      <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                        <ContainerIcon className="size-3 shrink-0 text-muted-foreground" />
                        <span className="truncate">{activeEnvironment.name}</span>
                      </span>
                    ) : (
                      gt("Select debug environment")
                    )}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {environments.map((env) => (
                    <SelectItem key={env.id} value={env.id}>
                      <span className="inline-flex items-center gap-1.5">
                        <span>{env.name}</span>
                        {env.id === status?.defaultEnvironmentId ? (
                          <span className="text-2xs text-muted-foreground">({gt("Default")})</span>
                        ) : null}
                      </span>
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          ) : (
            <Button size="xs" variant="outline" onClick={openProjectEnvironmentSettings}>
              <ContainerIcon className="size-3.5" />
              <T>Configure Docker env</T>
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {isDockerEnv ? (
            <Button
              size="xs"
              variant="default"
              disabled={busyAction !== null || !canOperate}
              onClick={() => void handleDockerDeploy()}
            >
              <PlayIcon className="size-3.5" />
              {busyAction === "docker-deploy" ? <T>Deploying…</T> : <T>Deploy Docker</T>}
            </Button>
          ) : null}

          {isPlugin ? (
            <>
              <Button
                size="xs"
                variant="outline"
                disabled={busyAction !== null || !canOperate}
                onClick={() => void handleVerifyBuild(false)}
              >
                <HammerIcon className="size-3.5" />
                {busyAction === "verify" ? <T>Building…</T> : <T>Verify & Pack</T>}
              </Button>
              <Button
                size="xs"
                variant="outline"
                disabled={busyAction !== null || !canOperate}
                onClick={() => void handleDeploy()}
              >
                <RocketIcon className="size-3.5" />
                {busyAction === "deploy" ? <T>Deploying…</T> : <T>Hot Deploy</T>}
              </Button>
            </>
          ) : null}

          {!props.isDraft && effectiveServerUrl.trim().length > 0 ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => void openHostInBrowser(effectiveServerUrl)}
            >
              <ExternalLinkIcon className="size-3.5" />
              <T>Open in preview browser</T>
            </Button>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1 border-b border-border/70 px-3">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                if (tab.id === "logs" && !logsResult) {
                  void handleFetchLogs();
                }
              }}
              className={cn(
                "inline-flex items-center gap-1.5 border-b-2 px-2 py-2 text-xs transition-colors",
                active
                  ? "border-foreground font-medium text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="size-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {activeTab === "host" ? (
          <div className="space-y-3">
            {isPlugin && manifest && (!manifest.hasT3Json || !manifest.hasFineCodeChecks) ? (
              <div className="flex items-center justify-between gap-3 rounded-md border border-border/70 bg-muted/35 p-3">
                <div className="text-xs">
                  <div className="font-medium">
                    <T>Enable FineCode settle gates for this plugin</T>
                  </div>
                  <div className="text-muted-foreground">
                    <T>
                      Inject non-destructive t3.json actions and plugin.xml / logging static checks.
                    </T>
                  </div>
                </div>
                <Button size="xs" variant="outline" onClick={() => void handleBootstrapChecks()}>
                  <ShieldCheckIcon className="size-3.5" />
                  <T>One-click setup</T>
                </Button>
              </div>
            ) : null}

            {activeEnvironment ? (
              <div className="space-y-2.5 rounded-md border border-border/70 bg-muted/20 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <ContainerIcon className="size-3.5 text-muted-foreground" />
                    <span className="font-medium text-foreground">{activeEnvironment.name}</span>
                    <Badge size="sm" variant="outline">
                      {activeEnvironment.mode === "docker"
                        ? gt("Docker Compose")
                        : activeEnvironment.mode === "local"
                          ? gt("Local")
                          : gt("Remote")}
                    </Badge>
                  </div>
                  <span className="font-mono text-2xs text-muted-foreground">
                    {effectiveServerUrl || gt("No URL configured")}
                  </span>
                </div>

                {isDockerEnv && activeEnvironment.docker.composeFilePath ? (
                  <div className="truncate font-mono text-2xs text-muted-foreground">
                    {activeEnvironment.docker.composeFilePath}
                  </div>
                ) : null}

                {dockerStatus ? (
                  <div className="space-y-1.5 border-t border-border/60 pt-2">
                    <div className="font-medium text-foreground">{dockerStatus.summary}</div>
                    <div className="flex flex-wrap gap-1.5">
                      <Badge size="sm" variant={dockerStatus.finebiHealthy ? "success" : "warning"}>
                        {formatServiceStatus(
                          "FineBI",
                          dockerStatus.finebiHealthy ? gt("Online") : gt("Offline"),
                        )}
                      </Badge>
                      {dockerStatus.aiHealthy !== null ? (
                        <Badge size="sm" variant={dockerStatus.aiHealthy ? "success" : "warning"}>
                          {formatServiceStatus(
                            "FineAI",
                            dockerStatus.aiHealthy ? gt("Online") : gt("Offline"),
                          )}
                        </Badge>
                      ) : null}
                      {dockerStatus.parserHealthy !== null ? (
                        <Badge
                          size="sm"
                          variant={dockerStatus.parserHealthy ? "success" : "warning"}
                        >
                          {formatServiceStatus(
                            "Parser",
                            dockerStatus.parserHealthy ? gt("Online") : gt("Offline"),
                          )}
                        </Badge>
                      ) : null}
                    </div>
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {isDockerEnv ? (
                    <>
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={busyAction !== null || !canOperate}
                        onClick={() => void handleDockerStop()}
                      >
                        <SquareIcon className="size-3" />
                        <T>Stop</T>
                      </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={busyAction !== null || !canOperate}
                        onClick={() => setJarDialogOpen(true)}
                      >
                        <PackageCheckIcon className="size-3.5" />
                        <T>Upgrade JARs</T>
                      </Button>
                      {activeEnvironment.docker.aiServiceName ||
                      activeEnvironment.docker.parserServiceName ? (
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={busyAction !== null || !canOperate}
                          onClick={() => setDoraDialogOpen(true)}
                        >
                          <BotIcon className="size-3.5" />
                          <T>Upgrade Dora</T>
                        </Button>
                      ) : null}
                    </>
                  ) : null}

                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => void handleProbeHost()}
                    disabled={busyAction === "probe"}
                  >
                    <RefreshCwIcon className="size-3.5" />
                    <T>Test connection</T>
                  </Button>

                  {isPlugin ? (
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => void handleVerifyBuild(true)}
                      disabled={busyAction !== null}
                    >
                      <CheckCircle2Icon className="size-3.5" />
                      <T>Run static check</T>
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-start gap-2 rounded-md border border-border/70 bg-muted/25 p-4 text-xs text-muted-foreground">
                <T>
                  Configure your Docker Compose (FineBI / Dora) or test host environments once in
                  Project Settings, then switch between them here per conversation.
                </T>
                <Button size="xs" onClick={openProjectEnvironmentSettings}>
                  <Settings2Icon className="size-3.5" />
                  <T>Open Project Environment Settings</T>
                </Button>
              </div>
            )}

            {dockerActionSteps.length > 0 ? (
              <div className="rounded-md border border-border/70 bg-muted/25 px-3 py-2 text-2xs text-muted-foreground">
                {dockerActionSteps.join(" → ")}
              </div>
            ) : null}

            {probeResult ? (
              <div className="rounded-md border border-border/70 bg-muted/30 px-3 py-2 text-xs">
                <T>
                  <span className="font-medium">
                    <Var>{probeResult.summary}</Var>
                  </span>{" "}
                  (<Var>{probeResult.latencyMs}</Var> ms)
                </T>
              </div>
            ) : null}

            {verifyReport ? (
              <div className="space-y-2 rounded-md border border-border/70 bg-muted/25 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-medium">
                    {verifyReport.ok ? (
                      <T>Static verification passed</T>
                    ) : (
                      <T>Verification issues detected</T>
                    )}
                  </div>
                  {!verifyReport.ok ? (
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="xs"
                        onClick={() =>
                          void createFixThread(
                            buildVerifyFixPrompt(
                              verifyReport,
                              manifest?.name ?? manifest?.pluginId ?? null,
                            ),
                          )
                        }
                      >
                        <MessageSquarePlusIcon className="size-3.5" />
                        <T>Create thread to fix</T>
                      </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() =>
                          insertPromptIntoCurrentComposer(
                            buildVerifyFixPrompt(
                              verifyReport,
                              manifest?.name ?? manifest?.pluginId ?? null,
                            ),
                          )
                        }
                      >
                        <T>Send to AI composer</T>
                      </Button>
                    </div>
                  ) : null}
                </div>
                {verifyReport.issues.map((issue) => (
                  <div
                    key={`${issue.rule}:${issue.file}:${issue.message}`}
                    className="text-muted-foreground"
                  >
                    [{issue.severity.toUpperCase()}] {issue.file}: {issue.message}
                  </div>
                ))}
                {verifyReport.buildOutputTail.trim().length > 0 ? (
                  <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded bg-background/80 p-2 font-mono text-2xs">
                    {verifyReport.buildOutputTail}
                  </pre>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {activeTab === "logs" ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-end gap-2">
              {isDockerEnv ? (
                <div className="flex flex-col gap-1.5">
                  <Label>
                    <T>Log source</T>
                  </Label>
                  <Select
                    value={logSource}
                    onValueChange={(val) => {
                      if (!val) return;
                      setLogSource(val);
                      void handleFetchLogs(val);
                    }}
                  >
                    <SelectTrigger size="sm">
                      <SelectValue>
                        {(val: FineHostLogSource) => {
                          const found = LOG_SOURCE_OPTIONS.find((item) => item.id === val);
                          return found ? messages(found.label) : val;
                        }}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {LOG_SOURCE_OPTIONS.map((item) => (
                        <SelectItem key={item.id} value={item.id}>
                          {messages(item.label)}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              ) : null}

              <div className="flex min-w-44 flex-1 flex-col gap-1.5">
                <Label>
                  <T>Package / Plugin ID filter</T>
                </Label>
                <Input
                  value={logPackageFilter}
                  onChange={(e) => setLogPackageFilter(e.target.value)}
                  placeholder="com.example.plugin.sample"
                />
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void handleFetchLogs()}
                disabled={busyAction === "logs"}
              >
                <RefreshCwIcon className="size-3.5" />
                <T>Refresh logs</T>
              </Button>
            </div>

            {logsResult && logsResult.logPath === null ? (
              <div className="rounded-md border border-border/70 bg-muted/30 p-3 text-xs text-muted-foreground">
                <T>
                  Configure a Docker container name or local webroot path in Project Settings to
                  tail logs directly.
                </T>
              </div>
            ) : null}

            {logsResult && logsResult.logPath !== null && logsResult.entries.length === 0 ? (
              <div className="rounded-md border border-border/70 bg-muted/30 p-3 text-xs">
                <T>
                  No matching exception stack traces found in <Var>{logsResult.logPath}</Var>.
                </T>
              </div>
            ) : null}

            {logsResult?.entries.map((entry) => (
              <div
                key={`${entry.timestamp}:${entry.level}:${entry.summary}:${entry.stackTrace.slice(0, 64)}`}
                className="space-y-2 rounded-md border border-border/70 bg-muted/20 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs">
                    <Badge
                      size="sm"
                      variant={
                        entry.level === "ERROR"
                          ? "error"
                          : entry.level === "WARN"
                            ? "warning"
                            : "outline"
                      }
                    >
                      {entry.level}
                    </Badge>
                    <span className="text-muted-foreground">{entry.timestamp}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="xs"
                      onClick={() => void createFixThread(buildLogFixPrompt(entry.stackTrace))}
                    >
                      <MessageSquarePlusIcon className="size-3.5" />
                      <T>Create thread to fix</T>
                    </Button>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => insertStackTraceIntoComposer(entry.stackTrace)}
                    >
                      <T>Send to AI composer</T>
                    </Button>
                  </div>
                </div>
                <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-background/80 p-2 font-mono text-2xs">
                  {entry.stackTrace}
                </pre>
              </div>
            ))}
          </div>
        ) : null}

        {activeTab === "harness" ? (
          <div className="space-y-3">
            {status ? (
              <div className="rounded-md border border-border/70 bg-muted/30 p-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge size="sm" variant="outline">
                    <T>
                      <Var>{status.harness.skillCount}</Var> Skills
                    </T>
                  </Badge>
                  <Badge size="sm" variant="outline">
                    <T>
                      <Var>{status.harness.ruleCount}</Var> Rules
                    </T>
                  </Badge>
                  <Badge size="sm" variant="outline">
                    <T>
                      <Var>{status.harness.knowledgeEntryCount}</Var> Indexed APIs / Hooks
                    </T>
                  </Badge>
                  {status.harness.commitSha ? (
                    <span className="text-muted-foreground">
                      {`commit ${status.harness.commitSha}`}
                    </span>
                  ) : null}
                </div>
                <div className="mt-2 truncate font-mono text-2xs text-muted-foreground">
                  {status.harness.managedDir}
                </div>
              </div>
            ) : null}

            <div className="flex items-end gap-2">
              <div className="flex flex-1 flex-col gap-1.5">
                <Label>
                  <T>Internal Harness Git repository (L1 skills & rules)</T>
                </Label>
                <Input
                  value={remoteGitUrl}
                  onChange={(e) => setRemoteGitUrl(e.target.value)}
                  placeholder="https://git.example.com/team/plugin-forge-core.git"
                />
              </div>
              <Button
                size="sm"
                onClick={() => void handleSyncHarness()}
                disabled={busyAction === "sync" || !canWriteSettings}
              >
                <RefreshCwIcon className="size-3.5" />
                {busyAction === "sync" ? <T>Syncing…</T> : <T>Sync latest</T>}
              </Button>
            </div>

            <div className="space-y-2 border-t border-border/70 pt-3">
              <Label>
                <T>Quick search FanRuan SPI / Java API / FineUI hooks</T>
              </Label>
              <div className="flex items-center gap-2">
                <div className="flex-1">
                  <Input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleKnowledgeSearch();
                      }
                    }}
                    placeholder={gt("e.g. CustomComponentProvider, DBAccessProvider, bi.vtape")}
                  />
                </div>
                <Select
                  value={searchDomain}
                  onValueChange={(val) => {
                    if (val) setSearchDomain(val);
                  }}
                >
                  <SelectTrigger size="sm">
                    <SelectValue>
                      {(val: FineKnowledgeDomain) => {
                        const found = KNOWLEDGE_DOMAINS.find((d) => d.id === val);
                        return found ? messages(found.label) : val;
                      }}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {KNOWLEDGE_DOMAINS.map((d) => (
                      <SelectItem key={d.id} value={d.id}>
                        {messages(d.label)}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
                <Button size="sm" variant="outline" onClick={() => void handleKnowledgeSearch()}>
                  <FileSearchIcon className="size-3.5" />
                  <T>Search</T>
                </Button>
              </div>

              <div className="space-y-2 pt-1">
                {searchHits.map((hit) => (
                  <div
                    key={`${hit.domain}:${hit.title}:${hit.subtitle}`}
                    className="rounded-md border border-border/70 bg-muted/20 p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-foreground">{hit.title}</span>
                      <Badge size="sm" variant="secondary">
                        {hit.domain}
                      </Badge>
                    </div>
                    <div className="mt-0.5 text-2xs text-muted-foreground">{hit.subtitle}</div>
                    <div className="mt-1 font-mono text-2xs text-foreground/90">{hit.snippet}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {jarDialogOpen && activeEnvironment ? (
        <UpgradeProductJarsDialog
          key={`session-jar:${activeEnvironment.id}`}
          open
          onOpenChange={setJarDialogOpen}
          prepared={prepared}
          projectId={projectId}
          threadId={threadId}
          environment={activeEnvironment}
          onCompleted={() => void handleRefreshDockerStatus(activeEnvironment)}
        />
      ) : null}

      {doraDialogOpen && activeEnvironment ? (
        <UpgradeDoraDialog
          key={`session-dora:${activeEnvironment.id}`}
          open
          onOpenChange={setDoraDialogOpen}
          prepared={prepared}
          projectId={projectId}
          threadId={threadId}
          environment={activeEnvironment}
          onCompleted={() => {
            void refreshStatus();
            void handleRefreshDockerStatus(activeEnvironment);
          }}
        />
      ) : null}
    </div>
  );
}
