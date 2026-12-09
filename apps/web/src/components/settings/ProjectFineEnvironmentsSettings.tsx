import {
  AuthOrchestrationOperateScope,
  AuthSettingsWriteScope,
  type FineDockerConfig,
  type FineDockerStackStatusResult,
  type FineHostEnvironment,
  type FineHostMode,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  BotIcon,
  ContainerIcon,
  FileSearchIcon,
  PackageCheckIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  SquareIcon,
  StarIcon,
  Trash2Icon,
} from "lucide-react";
import { useEffect, useState } from "react";

import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { UpgradeDoraDialog, UpgradeProductJarsDialog } from "../finecode/DockerUpgradeDialogs";
import {
  callDeleteHostEnvironment,
  callDockerDeployStack,
  callDockerStackStatus,
  callDockerStopStack,
  callParseComposeFile,
  callProjectStatus,
  callSetDefaultHostEnvironment,
  callUpdateProjectBuildConfig,
  callUpsertHostEnvironment,
} from "../finecode/finecodeClient";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { SettingsSection } from "./settingsLayout";

const EMPTY_DOCKER_CONFIG: FineDockerConfig = {
  composeFilePath: "",
  composeProjectName: "",
  sharedInfraComposePath: "",
  finebiServiceName: "finebi",
  finebiContainerName: "",
  finebiImage: "",
  webrootVolumeName: "",
  containerWebrootPath: "/usr/local/tomcat/webapps/webroot",
  aiServiceName: "ai",
  aiContainerName: "",
  aiHealthUrl: "",
  aiImage: "",
  parserServiceName: "parser",
  parserContainerName: "",
  parserHealthUrl: "",
  parserImage: "",
  doraCallbackAddress: "http://finebi:8080/webroot/decision",
};

const MODE_OPTIONS: ReadonlyArray<{ readonly id: FineHostMode; readonly label: string }> = [
  { id: "docker", label: msg("Docker Compose (FineBI / Dora stack)") },
  { id: "local", label: msg("Local instance (webroot + fanruan.log)") },
  { id: "remote", label: msg("Remote test server (SSO HTTP API)") },
];

interface EditorDraft {
  readonly id?: string | undefined;
  readonly name: string;
  readonly mode: FineHostMode;
  readonly serverUrl: string;
  readonly localWebrootPath: string;
  readonly testDashboardPath: string;
  readonly username: string;
  readonly password: string;
  readonly hasPassword: boolean;
  readonly logPackageFilter: string;
  readonly setAsDefault: boolean;
  readonly docker: FineDockerConfig;
}

function makeEmptyDraft(isFirst: boolean): EditorDraft {
  return {
    name: "",
    mode: "docker",
    serverUrl: "http://localhost:18075/webroot/decision",
    localWebrootPath: "",
    testDashboardPath: "",
    username: "admin",
    password: "",
    hasPassword: false,
    logPackageFilter: "",
    setAsDefault: isFirst,
    docker: { ...EMPTY_DOCKER_CONFIG },
  };
}

function draftFromEnvironment(
  env: FineHostEnvironment,
  defaultEnvironmentId: string | null,
): EditorDraft {
  return {
    id: env.id,
    name: env.name,
    mode: env.mode,
    serverUrl: env.serverUrl,
    localWebrootPath: env.localWebrootPath,
    testDashboardPath: env.testDashboardPath,
    username: env.username,
    password: "",
    hasPassword: env.hasPassword,
    logPackageFilter: env.logPackageFilter,
    setAsDefault: env.id === defaultEnvironmentId,
    docker: { ...env.docker },
  };
}

function formatServiceTag(service: string, value: string): string {
  return `${service}: ${value}`;
}

export function ProjectFineEnvironmentsSettings(props: {
  readonly members: ReadonlyArray<SidebarProjectGroupMember>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const primaryMember = props.members[0];
  const prepared = Option.getOrNull(usePreparedConnection(primaryMember?.environmentId ?? null));
  const canWriteSettings = useEnvironmentScope(
    primaryMember?.environmentId ?? null,
    AuthSettingsWriteScope,
  );
  const canOperate = useEnvironmentScope(
    primaryMember?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );

  const [environments, setEnvironments] = useState<ReadonlyArray<FineHostEnvironment>>([]);
  const [defaultEnvironmentId, setDefaultEnvironmentId] = useState<string | null>(null);
  const [buildCommand, setBuildCommand] = useState("");
  const [savingBuildCommand, setSavingBuildCommand] = useState(false);
  const [stackStatusByEnv, setStackStatusByEnv] = useState<
    Record<string, FineDockerStackStatusResult>
  >({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [lastStepsByEnv, setLastStepsByEnv] = useState<Record<string, ReadonlyArray<string>>>({});

  const [editorOpen, setEditorOpen] = useState(false);
  const [draft, setDraft] = useState<EditorDraft>(() => makeEmptyDraft(true));
  const [parsingCompose, setParsingCompose] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);

  const [jarUpgradeEnv, setJarUpgradeEnv] = useState<FineHostEnvironment | null>(null);
  const [doraUpgradeEnv, setDoraUpgradeEnv] = useState<FineHostEnvironment | null>(null);

  const projectId = primaryMember?.id;
  const cwd = primaryMember?.workspaceRoot;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fetch project-level Docker/host debug environments when project selection changes.
  useEffect(() => {
    if (!prepared || !projectId) return;
    let cancelled = false;
    void callProjectStatus(prepared, {
      projectId,
      ...(cwd ? { cwd } : {}),
    }).then((outcome) => {
      if (cancelled || !outcome.ok) return;
      setEnvironments(outcome.value.environments);
      setDefaultEnvironmentId(outcome.value.defaultEnvironmentId);
      setBuildCommand(outcome.value.buildCommand ?? "");
    });
    return () => {
      cancelled = true;
    };
  }, [prepared, projectId, cwd]);

  if (!primaryMember || !projectId) return null;

  const handleSaveBuildCommand = async () => {
    if (!prepared || !canWriteSettings) return;
    setSavingBuildCommand(true);
    const outcome = await callUpdateProjectBuildConfig(prepared, {
      projectId,
      buildCommand: buildCommand.trim(),
    });
    setSavingBuildCommand(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Failed to save plugin package command"),
        description: outcome.error,
      });
      return;
    }
    setBuildCommand(outcome.value.buildCommand);
    toastManager.add({
      type: "success",
      title: gt("Plugin package command saved"),
    });
  };

  const reloadEnvironments = async () => {
    if (!prepared) return;
    const outcome = await callProjectStatus(prepared, {
      projectId,
      ...(cwd ? { cwd } : {}),
    });
    if (outcome.ok) {
      setEnvironments(outcome.value.environments);
      setDefaultEnvironmentId(outcome.value.defaultEnvironmentId);
    }
  };

  const refreshDockerStatus = async (env: FineHostEnvironment) => {
    if (!prepared || env.mode !== "docker") return;
    setBusyKey(`status:${env.id}`);
    const outcome = await callDockerStackStatus(prepared, {
      projectId,
      environmentId: env.id,
    });
    setBusyKey(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Failed to inspect Docker stack"),
        description: outcome.error,
      });
      return;
    }
    setStackStatusByEnv((prev) => ({ ...prev, [env.id]: outcome.value }));
  };

  const handleDeployStack = async (env: FineHostEnvironment) => {
    if (!prepared || !canOperate) return;
    setBusyKey(`deploy:${env.id}`);
    const outcome = await callDockerDeployStack(prepared, {
      projectId,
      environmentId: env.id,
      includeSharedInfra: true,
    });
    setBusyKey(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Failed to deploy Docker environment"),
        description: outcome.error,
      });
      return;
    }
    setStackStatusByEnv((prev) => ({ ...prev, [env.id]: outcome.value.status }));
    setLastStepsByEnv((prev) => ({ ...prev, [env.id]: outcome.value.steps }));
    toastManager.add({
      type: outcome.value.ok ? "success" : "warning",
      title: outcome.value.ok
        ? gt("Docker stack deployed ({name})", { name: env.name })
        : gt("Docker deploy reported an issue"),
      description: outcome.value.errorMessage ?? outcome.value.status.summary,
    });
  };

  const handleStopStack = async (env: FineHostEnvironment) => {
    if (!prepared || !canOperate) return;
    setBusyKey(`stop:${env.id}`);
    const outcome = await callDockerStopStack(prepared, {
      projectId,
      environmentId: env.id,
    });
    setBusyKey(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Failed to stop Docker environment"),
        description: outcome.error,
      });
      return;
    }
    setStackStatusByEnv((prev) => ({ ...prev, [env.id]: outcome.value.status }));
    setLastStepsByEnv((prev) => ({ ...prev, [env.id]: outcome.value.steps }));
    toastManager.add({
      type: outcome.value.ok ? "success" : "warning",
      title: outcome.value.ok
        ? gt("Docker stack stopped ({name})", { name: env.name })
        : gt("Docker stop reported an issue"),
      description: outcome.value.errorMessage ?? outcome.value.status.summary,
    });
  };

  const handleSetDefault = async (envId: string) => {
    if (!prepared || !canWriteSettings) return;
    const outcome = await callSetDefaultHostEnvironment(prepared, {
      projectId,
      environmentId: envId,
    });
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Failed to set default environment"),
        description: outcome.error,
      });
      return;
    }
    setEnvironments(outcome.value.environments);
    setDefaultEnvironmentId(outcome.value.defaultEnvironmentId);
  };

  const handleDelete = async (env: FineHostEnvironment) => {
    if (!prepared || !canWriteSettings) return;
    const outcome = await callDeleteHostEnvironment(prepared, {
      projectId,
      environmentId: env.id,
    });
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Failed to delete environment"),
        description: outcome.error,
      });
      return;
    }
    setEnvironments(outcome.value.environments);
    setDefaultEnvironmentId(outcome.value.defaultEnvironmentId);
    toastManager.add({
      type: "success",
      title: gt("Removed debug environment ({name})", { name: env.name }),
    });
  };

  const handleParseCompose = async () => {
    if (!prepared || !draft.docker.composeFilePath.trim()) return;
    setParsingCompose(true);
    const outcome = await callParseComposeFile(prepared, {
      composeFilePath: draft.docker.composeFilePath.trim(),
    });
    setParsingCompose(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Could not parse Compose file"),
        description: outcome.error,
      });
      return;
    }
    const parsed = outcome.value;
    setDraft((prev) => ({
      ...prev,
      name: prev.name.trim() || parsed.suggestedName,
      serverUrl: parsed.serverUrl || prev.serverUrl,
      docker: {
        ...prev.docker,
        ...parsed.docker,
      },
    }));
    toastManager.add({
      type: "success",
      title: gt("Compose file parsed"),
      description: gt("Detected services: {services}", {
        services: parsed.detectedServices.join(", "),
      }),
    });
  };

  const handleSaveDraft = async () => {
    if (!prepared || !canWriteSettings || !draft.name.trim()) return;
    setSavingDraft(true);
    const outcome = await callUpsertHostEnvironment(prepared, {
      projectId,
      ...(draft.id ? { id: draft.id } : {}),
      name: draft.name.trim(),
      mode: draft.mode,
      serverUrl: draft.serverUrl.trim(),
      localWebrootPath: draft.localWebrootPath.trim(),
      testDashboardPath: draft.testDashboardPath.trim(),
      username: draft.username.trim(),
      ...(draft.password.length > 0 ? { password: draft.password } : {}),
      logPackageFilter: draft.logPackageFilter.trim(),
      setAsDefault: draft.setAsDefault,
      docker: draft.docker,
    });
    setSavingDraft(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Failed to save debug environment"),
        description: outcome.error,
      });
      return;
    }
    setEnvironments(outcome.value.environments);
    setDefaultEnvironmentId(outcome.value.defaultEnvironmentId);
    setEditorOpen(false);
    toastManager.add({
      type: "success",
      title: gt("Debug environment saved"),
    });
  };

  const updateDockerField = <K extends keyof FineDockerConfig>(
    key: K,
    value: FineDockerConfig[K],
  ) =>
    setDraft((prev) => ({
      ...prev,
      docker: {
        ...prev.docker,
        [key]: value,
      },
    }));

  const modeBadgeLabel = (mode: FineHostMode) => {
    switch (mode) {
      case "docker":
        return gt("Docker Compose");
      case "local":
        return gt("Local");
      case "remote":
        return gt("Remote");
    }
  };

  return (
    <>
      <SettingsSection id="project-fine-environments" title={gt("Docker & Debug Environments")}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-3 py-2.5 sm:px-4">
          <p className="min-w-0 flex-1 text-xs text-muted-foreground">
            <T>
              Configure project-level FineBI / Dora Docker Compose stacks or test hosts once here.
              Individual chat sessions simply pick from these environments.
            </T>
          </p>
          <Button
            size="sm"
            variant="outline"
            disabled={!canWriteSettings}
            onClick={() => {
              setDraft(makeEmptyDraft(environments.length === 0));
              setEditorOpen(true);
            }}
          >
            <PlusIcon className="size-3.5" />
            <T>Add environment</T>
          </Button>
        </div>

        <div className="flex flex-wrap items-end gap-2 border-b border-border/60 bg-muted/15 px-3 py-2.5 sm:px-4">
          <div className="flex min-w-60 flex-1 flex-col gap-1">
            <Label>
              <T>Plugin package command (optional)</T>
            </Label>
            <Input
              size="sm"
              value={buildCommand}
              disabled={!canWriteSettings}
              onChange={(e) => setBuildCommand(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleSaveBuildCommand();
                }
              }}
              placeholder="./gradlew zip -PengineVariant=model-supply"
            />
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={savingBuildCommand || !canWriteSettings}
            onClick={() => void handleSaveBuildCommand()}
          >
            {savingBuildCommand ? <T>Saving…</T> : <T>Save command</T>}
          </Button>
        </div>

        {environments.length === 0 ? (
          <div className="px-3 py-5 text-center text-xs text-muted-foreground sm:px-4">
            <T>
              No debug environments configured for this project yet. Add a Docker Compose stack to
              enable one-click deploy, JAR/Dora upgrades, and plugin hot-deployment.
            </T>
          </div>
        ) : (
          <div className="divide-y divide-border/60">
            {environments.map((env) => {
              const isDefault = env.id === defaultEnvironmentId;
              const runtime = stackStatusByEnv[env.id];
              const lastSteps = lastStepsByEnv[env.id];
              const isBusy = busyKey?.endsWith(`:${env.id}`) === true;

              return (
                <div key={env.id} className="space-y-2.5 px-3 py-3 sm:px-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <ContainerIcon className="size-4 text-primary" />
                        <span className="text-sm font-medium text-foreground">{env.name}</span>
                        <Badge size="sm" variant={env.mode === "docker" ? "info" : "outline"}>
                          {modeBadgeLabel(env.mode)}
                        </Badge>
                        {isDefault ? (
                          <Badge size="sm" variant="success">
                            <T>Default</T>
                          </Badge>
                        ) : null}
                      </div>
                      <div className="truncate font-mono text-2xs text-muted-foreground">
                        {env.serverUrl || gt("No URL configured")}
                        {env.mode === "docker" && env.docker.composeFilePath
                          ? ` · ${env.docker.composeFilePath}`
                          : ""}
                      </div>
                      {env.mode === "docker" &&
                      (env.docker.finebiContainerName ||
                        env.docker.aiContainerName ||
                        env.docker.parserContainerName) ? (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-2xs">
                          {env.docker.finebiContainerName ? (
                            <Badge
                              size="sm"
                              variant={
                                runtime
                                  ? runtime.finebiHealthy
                                    ? "success"
                                    : "warning"
                                  : "outline"
                              }
                            >
                              {formatServiceTag("FineBI", env.docker.finebiContainerName)}
                            </Badge>
                          ) : null}
                          {env.docker.aiContainerName ? (
                            <Badge
                              size="sm"
                              variant={
                                runtime?.aiHealthy === true
                                  ? "success"
                                  : runtime?.aiHealthy === false
                                    ? "warning"
                                    : "outline"
                              }
                            >
                              {formatServiceTag("FineAI", env.docker.aiContainerName)}
                            </Badge>
                          ) : null}
                          {env.docker.parserContainerName ? (
                            <Badge
                              size="sm"
                              variant={
                                runtime?.parserHealthy === true
                                  ? "success"
                                  : runtime?.parserHealthy === false
                                    ? "warning"
                                    : "outline"
                              }
                            >
                              {formatServiceTag("Parser", env.docker.parserContainerName)}
                            </Badge>
                          ) : null}
                        </div>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {env.mode === "docker" ? (
                        <>
                          <Button
                            size="xs"
                            variant="default"
                            disabled={isBusy || !canOperate}
                            onClick={() => void handleDeployStack(env)}
                          >
                            <PlayIcon className="size-3.5" />
                            {busyKey === `deploy:${env.id}` ? (
                              <T>Deploying…</T>
                            ) : (
                              <T>Deploy / Start</T>
                            )}
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={isBusy || !canOperate}
                            onClick={() => void handleStopStack(env)}
                          >
                            <SquareIcon className="size-3" />
                            <T>Stop</T>
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={isBusy || !canOperate}
                            onClick={() => setJarUpgradeEnv(env)}
                          >
                            <PackageCheckIcon className="size-3.5" />
                            <T>Upgrade JARs</T>
                          </Button>
                          {env.docker.aiServiceName || env.docker.parserServiceName ? (
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={isBusy || !canOperate}
                              onClick={() => setDoraUpgradeEnv(env)}
                            >
                              <BotIcon className="size-3.5" />
                              <T>Upgrade Dora</T>
                            </Button>
                          ) : null}
                          <Button
                            size="xs"
                            variant="ghost"
                            disabled={isBusy}
                            onClick={() => void refreshDockerStatus(env)}
                            aria-label={gt("Refresh Docker status")}
                          >
                            <RefreshCwIcon className="size-3.5" />
                          </Button>
                        </>
                      ) : null}
                      {!isDefault ? (
                        <Button
                          size="xs"
                          variant="ghost"
                          disabled={!canWriteSettings}
                          onClick={() => void handleSetDefault(env.id)}
                        >
                          <StarIcon className="size-3.5" />
                          <T>Set default</T>
                        </Button>
                      ) : null}
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={!canWriteSettings}
                        onClick={() => {
                          setDraft(draftFromEnvironment(env, defaultEnvironmentId));
                          setEditorOpen(true);
                        }}
                        aria-label={gt("Edit environment")}
                      >
                        <PencilIcon className="size-3.5" />
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={!canWriteSettings}
                        onClick={() => void handleDelete(env)}
                        aria-label={gt("Delete environment")}
                      >
                        <Trash2Icon className="size-3.5" />
                      </Button>
                    </div>
                  </div>

                  {runtime ? (
                    <div className="rounded-md border border-border/60 bg-muted/25 px-2.5 py-1.5 text-2xs text-muted-foreground">
                      <span className="font-medium text-foreground">{runtime.summary}</span>
                    </div>
                  ) : null}

                  {lastSteps && lastSteps.length > 0 ? (
                    <div className="rounded-md border border-border/60 bg-muted/20 px-2.5 py-1.5 text-2xs text-muted-foreground">
                      {lastSteps.join(" → ")}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </SettingsSection>

      <Dialog open={editorOpen} onOpenChange={setEditorOpen}>
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>
              {draft.id ? <T>Edit Debug Environment</T> : <T>Add Debug Environment</T>}
            </DialogTitle>
            <DialogDescription>
              <T>
                Configure a Docker Compose FineBI/Dora environment or test host for this project.
                Use Parse Compose to auto-fill container names, ports, and volumes.
              </T>
            </DialogDescription>
          </DialogHeader>

          <DialogPanel>
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label>
                    <T>Environment name</T>
                  </Label>
                  <Input
                    value={draft.name}
                    onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
                    placeholder="finebi-release (:18075)"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label>
                    <T>Environment mode</T>
                  </Label>
                  <Select
                    value={draft.mode}
                    onValueChange={(value) => {
                      if (value) setDraft((prev) => ({ ...prev, mode: value }));
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue>
                        {(value: FineHostMode) => {
                          const found = MODE_OPTIONS.find((item) => item.id === value);
                          return found ? messages(found.label) : value;
                        }}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {MODE_OPTIONS.map((item) => (
                        <SelectItem key={item.id} value={item.id}>
                          {messages(item.label)}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              </div>

              {draft.mode === "docker" ? (
                <div className="space-y-3 rounded-md border border-border/70 bg-muted/20 p-3">
                  <div className="flex items-end gap-2">
                    <div className="flex flex-1 flex-col gap-1.5">
                      <Label>
                        <T>Docker Compose file path (compose.yaml / docker-compose.yml)</T>
                      </Label>
                      <Input
                        value={draft.docker.composeFilePath}
                        onChange={(e) => updateDockerField("composeFilePath", e.target.value)}
                        placeholder="/Users/you/Developer/runtime/finebi-release/compose.yaml"
                      />
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={parsingCompose || !draft.docker.composeFilePath.trim()}
                      onClick={() => void handleParseCompose()}
                    >
                      <FileSearchIcon className="size-3.5" />
                      {parsingCompose ? <T>Parsing…</T> : <T>Parse Compose</T>}
                    </Button>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                      <Label>
                        <T>Compose project name</T>
                      </Label>
                      <Input
                        value={draft.docker.composeProjectName}
                        onChange={(e) => updateDockerField("composeProjectName", e.target.value)}
                        placeholder="finebi-release"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label>
                        <T>Shared infra Compose (optional, e.g. local-infra)</T>
                      </Label>
                      <Input
                        value={draft.docker.sharedInfraComposePath}
                        onChange={(e) =>
                          updateDockerField("sharedInfraComposePath", e.target.value)
                        }
                        placeholder="/Users/you/Developer/runtime/local-infra/compose.yaml"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                      <Label>
                        <T>FineBI container name</T>
                      </Label>
                      <Input
                        value={draft.docker.finebiContainerName}
                        onChange={(e) => updateDockerField("finebiContainerName", e.target.value)}
                        placeholder="finebi-release"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label>
                        <T>Webroot volume or bind path</T>
                      </Label>
                      <Input
                        value={draft.docker.webrootVolumeName}
                        onChange={(e) => updateDockerField("webrootVolumeName", e.target.value)}
                        placeholder="finebi-release-webroot"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                      <Label>
                        <T>FineBI runtime image</T>
                      </Label>
                      <Input
                        value={draft.docker.finebiImage}
                        onChange={(e) => updateDockerField("finebiImage", e.target.value)}
                        placeholder="finebi-v3-runtime:java8-tomcat9-arm64"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label>
                        <T>Dora callback address (inside Docker network)</T>
                      </Label>
                      <Input
                        value={draft.docker.doraCallbackAddress}
                        onChange={(e) => updateDockerField("doraCallbackAddress", e.target.value)}
                        placeholder="http://finebi:8080/webroot/decision"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                      <Label>
                        <T>FineAI container & health URL</T>
                      </Label>
                      <Input
                        value={draft.docker.aiContainerName}
                        onChange={(e) => updateDockerField("aiContainerName", e.target.value)}
                        placeholder="finebi-release-ai"
                      />
                      <Input
                        value={draft.docker.aiHealthUrl}
                        onChange={(e) => updateDockerField("aiHealthUrl", e.target.value)}
                        placeholder="http://localhost:17668/v1/alive"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label>
                        <T>Parser container & health URL</T>
                      </Label>
                      <Input
                        value={draft.docker.parserContainerName}
                        onChange={(e) => updateDockerField("parserContainerName", e.target.value)}
                        placeholder="finebi-release-parser"
                      />
                      <Input
                        value={draft.docker.parserHealthUrl}
                        onChange={(e) => updateDockerField("parserHealthUrl", e.target.value)}
                        placeholder="http://localhost:18668/api/v1/alive"
                      />
                    </div>
                  </div>
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label>
                    <T>FineBI decision URL</T>
                  </Label>
                  <Input
                    value={draft.serverUrl}
                    onChange={(e) => setDraft((prev) => ({ ...prev, serverUrl: e.target.value }))}
                    placeholder="http://localhost:18075/webroot/decision"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label>
                    <T>Test dashboard path (optional)</T>
                  </Label>
                  <Input
                    value={draft.testDashboardPath}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, testDashboardPath: e.target.value }))
                    }
                    placeholder="/v5/design/report/..."
                  />
                </div>
              </div>

              {draft.mode === "local" ? (
                <div className="flex flex-col gap-1.5">
                  <Label>
                    <T>Local webroot path (for reading logs/fanruan.log)</T>
                  </Label>
                  <Input
                    value={draft.localWebrootPath}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, localWebrootPath: e.target.value }))
                    }
                    placeholder="/Users/you/FineBI7.0/webapps/webroot"
                  />
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label>
                    <T>Admin username</T>
                  </Label>
                  <Input
                    value={draft.username}
                    onChange={(e) => setDraft((prev) => ({ ...prev, username: e.target.value }))}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label>
                    <T>Admin password (encrypted in Secret Store)</T>
                  </Label>
                  <Input
                    type="password"
                    value={draft.password}
                    onChange={(e) => setDraft((prev) => ({ ...prev, password: e.target.value }))}
                    placeholder={
                      draft.hasPassword
                        ? gt("Saved securely (leave blank to keep)")
                        : gt("Enter admin password for SSO hot-deploy")
                    }
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label>
                    <T>Log package / plugin ID filter (optional)</T>
                  </Label>
                  <Input
                    value={draft.logPackageFilter}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, logPackageFilter: e.target.value }))
                    }
                    placeholder="com.fr.plugin..."
                  />
                </div>
                <div className="flex items-end justify-between gap-2 rounded-md border border-border/60 px-3 py-2">
                  <span className="text-xs font-medium">
                    <T>Set as project default environment</T>
                  </span>
                  <Switch
                    checked={draft.setAsDefault}
                    onCheckedChange={(checked) =>
                      setDraft((prev) => ({ ...prev, setAsDefault: Boolean(checked) }))
                    }
                  />
                </div>
              </div>
            </div>
          </DialogPanel>

          <DialogFooter>
            <Button variant="outline" onClick={() => setEditorOpen(false)}>
              <T>Cancel</T>
            </Button>
            <Button
              disabled={savingDraft || !draft.name.trim() || !canWriteSettings}
              onClick={() => void handleSaveDraft()}
            >
              {savingDraft ? <T>Saving…</T> : <T>Save environment</T>}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>

      {jarUpgradeEnv ? (
        <UpgradeProductJarsDialog
          key={`jar:${jarUpgradeEnv.id}`}
          open
          onOpenChange={(open) => {
            if (!open) setJarUpgradeEnv(null);
          }}
          prepared={prepared}
          projectId={projectId}
          environment={jarUpgradeEnv}
          onCompleted={() => void refreshDockerStatus(jarUpgradeEnv)}
        />
      ) : null}

      {doraUpgradeEnv ? (
        <UpgradeDoraDialog
          key={`dora:${doraUpgradeEnv.id}`}
          open
          onOpenChange={(open) => {
            if (!open) setDoraUpgradeEnv(null);
          }}
          prepared={prepared}
          projectId={projectId}
          environment={doraUpgradeEnv}
          onCompleted={() => {
            void reloadEnvironments();
            void refreshDockerStatus(doraUpgradeEnv);
          }}
        />
      ) : null}
    </>
  );
}
