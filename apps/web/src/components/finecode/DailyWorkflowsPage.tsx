import type {
  EnvironmentId,
  FineDailyWorkflowDetailResult,
  FineDailyWorkflowListResult,
  FineDailyWorkflowStatus,
  FineDailyWorkflowSummary,
} from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { T, useGT, Var } from "gt-react";
import {
  FolderOpenIcon,
  GitBranchIcon,
  NetworkIcon,
  RefreshCwIcon,
  SearchIcon,
  WorkflowIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { useOpenInPreferredEditor } from "~/editorPreferences";
import { isElectron } from "~/env";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { usePreparedConnection } from "~/state/session";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { SidebarInset } from "../ui/sidebar";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import {
  DailyWorkflowDetailPanel,
  DailyWorkflowStatusLabel,
  dailyWorkflowStatusVariant,
  type DailyWorkflowDetailTab,
} from "./DailyWorkflowDetailPanel";
import { SelfIterationPanel } from "./SelfIterationPanel";
import { useSelfIterationPendingCount } from "./finecodeBus";
import { callDailyWorkflowDetail, callDailyWorkflowsList } from "./finecodeClient";

export type DailyWorkflowsPageView = "catalog" | "self-iteration";

export interface DailyWorkflowsPageSearch {
  readonly view?: DailyWorkflowsPageView;
  readonly id?: string;
  readonly tab?: DailyWorkflowDetailTab;
}

type StatusFilter = "all" | FineDailyWorkflowStatus;

const STATUS_FILTERS: ReadonlyArray<StatusFilter> = [
  "all",
  "implemented",
  "designed",
  "draft",
  "self-iterating",
];

function deriveRepoRootFromDailyWorkflowsDir(dirPath: string | null): string | null {
  if (!dirPath) return null;
  const suffix = "/docs/finecode/daily-workflows";
  const normalized = dirPath.replace(/\\/g, "/").replace(/\/+$/, "");
  if (normalized.endsWith(suffix)) {
    return normalized.slice(0, -suffix.length);
  }
  return null;
}

export function DailyWorkflowsPage() {
  const search = useSearch({ from: "/_chat/daily-workflows" });
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const environmentId: EnvironmentId | null =
    primaryEnvironmentId ?? environments[0]?.environmentId ?? null;

  if (environmentId === null) {
    return (
      <SidebarInset className="flex h-full min-h-0 flex-col overflow-hidden">
        <WorkspacePageHeader electron={isElectron}>
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <WorkflowIcon className="size-4" />
            <span>
              <T>Daily workflows</T>
            </span>
          </div>
        </WorkspacePageHeader>
        <div className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">
          <T>Connect to a FineCode environment to view daily workflows.</T>
        </div>
      </SidebarInset>
    );
  }

  return (
    <DailyWorkflowsPageContent
      environmentId={environmentId}
      activeView={search.view ?? "catalog"}
      initialId={search.id}
      initialTab={search.tab}
    />
  );
}

function DailyWorkflowsPageContent({
  environmentId,
  activeView,
  initialId,
  initialTab,
}: {
  readonly environmentId: EnvironmentId;
  readonly activeView: DailyWorkflowsPageView;
  readonly initialId: string | undefined;
  readonly initialTab: DailyWorkflowDetailTab | undefined;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const selfIterationPendingCount = useSelfIterationPendingCount();
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const { environments } = useEnvironments();
  const environment = environments.find((env) => env.environmentId === environmentId);
  const availableEditors = environment?.serverConfig?.availableEditors ?? [];
  const openInPreferredEditor = useOpenInPreferredEditor(environmentId, availableEditors);

  const [refreshNonce, setRefreshNonce] = useState(0);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [listState, setListState] = useState<{
    readonly key: string;
    readonly data: FineDailyWorkflowListResult | null;
    readonly error: string | null;
  }>({ key: "", data: null, error: null });

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(initialId ?? null);
  const [activeTab, setActiveTab] = useState<DailyWorkflowDetailTab>(initialTab ?? "flowchart");

  const [detailState, setDetailState] = useState<{
    readonly key: string;
    readonly data: FineDailyWorkflowDetailResult | null;
  }>({ key: "", data: null });

  const listKey = `${environmentId}::${refreshNonce}`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches daily workflow catalog from the FineCode server on mount or refresh
  useEffect(() => {
    let cancelled = false;
    if (!prepared) return;
    void callDailyWorkflowsList(prepared, {}).then((outcome) => {
      if (cancelled) return;
      setManualRefreshing(false);
      if (!outcome.ok) {
        setListState({ key: listKey, data: null, error: outcome.error });
        return;
      }
      setListState({ key: listKey, data: outcome.value, error: null });
      setSelectedId((prev) => {
        if (prev && outcome.value.workflows.some((wf) => wf.id === prev)) return prev;
        if (initialId && outcome.value.workflows.some((wf) => wf.id === initialId)) {
          return initialId;
        }
        return outcome.value.workflows[0]?.id ?? null;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [prepared, listKey, initialId]);

  const listData = listState.key === listKey ? listState.data : null;
  const listError = listState.key === listKey ? listState.error : null;
  const loadingList = manualRefreshing || (prepared !== null && listState.key !== listKey);
  const workflows = listData?.workflows ?? [];

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredWorkflows = workflows.filter((workflow) => {
    if (statusFilter !== "all" && workflow.status !== statusFilter) return false;
    if (!normalizedQuery) return true;
    const haystack = [
      workflow.order ?? "",
      workflow.id,
      workflow.name,
      workflow.category ?? "",
      workflow.summary ?? "",
      workflow.baseBranch ?? "",
      workflow.deployTarget ?? "",
      ...workflow.triggers,
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(normalizedQuery);
  });

  const selectedWorkflow: FineDailyWorkflowSummary | null =
    filteredWorkflows.find((wf) => wf.id === selectedId) ??
    workflows.find((wf) => wf.id === selectedId) ??
    filteredWorkflows[0] ??
    null;
  const selectedWorkflowId = selectedWorkflow?.id ?? null;
  const detailKey = selectedWorkflowId ? `${listKey}::${selectedWorkflowId}` : "";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads selected workflow markdown and SVG flowchart from the server
  useEffect(() => {
    let cancelled = false;
    if (!prepared || !selectedWorkflowId) return;
    void callDailyWorkflowDetail(prepared, { id: selectedWorkflowId }).then((outcome) => {
      if (cancelled) return;
      setDetailState({
        key: detailKey,
        data: outcome.ok ? outcome.value : null,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [prepared, selectedWorkflowId, detailKey]);

  const detail = detailKey && detailState.key === detailKey ? detailState.data : null;
  const detailLoading = Boolean(prepared && selectedWorkflowId && detailState.key !== detailKey);

  const handleRefresh = () => {
    setManualRefreshing(true);
    setRefreshNonce((prev) => prev + 1);
  };

  const handleSelectWorkflow = (workflow: FineDailyWorkflowSummary) => {
    setSelectedId(workflow.id);
    const nextTab: DailyWorkflowDetailTab =
      activeTab === "flowchart" && !workflow.hasFlowchart ? "doc" : activeTab;
    void navigate({
      to: "/daily-workflows",
      search: { id: workflow.id, tab: nextTab },
      replace: true,
    });
  };

  const handleTabChange = (tab: DailyWorkflowDetailTab) => {
    setActiveTab(tab);
    if (selectedWorkflowId) {
      void navigate({
        to: "/daily-workflows",
        search: { id: selectedWorkflowId, tab },
        replace: true,
      });
    }
  };

  const handleOpenPath = (targetPath: string) => {
    if (!targetPath) return;
    void openInPreferredEditor(targetPath);
  };

  const statusCounts = new Map<FineDailyWorkflowStatus, number>();
  for (const wf of workflows) {
    statusCounts.set(wf.status, (statusCounts.get(wf.status) ?? 0) + 1);
  }

  const repoRootPath = deriveRepoRootFromDailyWorkflowsDir(listData?.primaryDirPath ?? null);

  const handleViewChange = (view: DailyWorkflowsPageView) => {
    void navigate({
      to: "/daily-workflows",
      search:
        view === "self-iteration"
          ? { view: "self-iteration" }
          : selectedWorkflowId
            ? { id: selectedWorkflowId, tab: activeTab }
            : {},
      replace: true,
    });
  };

  return (
    <SidebarInset className="flex h-full min-h-0 flex-col overflow-hidden">
      <WorkspacePageHeader electron={isElectron}>
        <div className="flex w-full min-w-0 items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <WorkflowIcon className="size-4 shrink-0 text-foreground" />
              <span className="truncate text-sm font-semibold text-foreground">
                <T>Daily workflows</T>
              </span>
            </div>

            <div className="flex items-center gap-1 rounded-md border border-border bg-muted/40 p-0.5">
              <button
                type="button"
                onClick={() => handleViewChange("catalog")}
                className={`inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-xs font-medium transition-colors ${
                  activeView === "catalog"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <span>
                  <T>Workflows</T>
                </span>
                <span className="text-2xs tabular-nums opacity-75">{workflows.length}</span>
              </button>
              <button
                type="button"
                onClick={() => handleViewChange("self-iteration")}
                className={`inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-xs font-medium transition-colors ${
                  activeView === "self-iteration"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <span>
                  <T>Self-iteration</T>
                </span>
                {selfIterationPendingCount > 0 ? (
                  <Badge size="sm" variant="default">
                    {selfIterationPendingCount}
                  </Badge>
                ) : null}
              </button>
            </div>
          </div>

          {activeView === "catalog" ? (
            <div className="flex shrink-0 items-center gap-1.5">
              {listData?.primaryDirPath ? (
                <Button
                  onClick={() => {
                    if (listData.primaryDirPath) {
                      handleOpenPath(listData.primaryDirPath);
                    }
                  }}
                  size="xs"
                  variant="outline"
                >
                  <FolderOpenIcon className="size-3.5" />
                  <span>
                    <T>Open directory</T>
                  </span>
                </Button>
              ) : null}
              <Button disabled={loadingList} onClick={handleRefresh} size="xs" variant="outline">
                <RefreshCwIcon className={loadingList ? "size-3.5 animate-spin" : "size-3.5"} />
                <span>
                  <T>Refresh</T>
                </span>
              </Button>
            </div>
          ) : null}
        </div>
      </WorkspacePageHeader>

      {activeView === "self-iteration" ? (
        <SelfIterationPanel environmentId={environmentId} />
      ) : (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <aside className="flex w-80 shrink-0 flex-col border-r border-border bg-background/50">
            <div className="shrink-0 space-y-2.5 border-b border-border p-3">
              <InputGroup>
                <InputGroupAddon align="inline-start">
                  <SearchIcon className="size-3.5 text-muted-foreground" />
                </InputGroupAddon>
                <InputGroupInput
                  aria-label={gt`Search daily workflows`}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder={gt`Search workflows, triggers, branches...`}
                  value={searchQuery}
                />
              </InputGroup>

              <div className="flex flex-wrap items-center gap-1">
                {STATUS_FILTERS.map((filter) => {
                  const count =
                    filter === "all" ? workflows.length : (statusCounts.get(filter) ?? 0);
                  if (filter !== "all" && count === 0 && statusFilter !== filter) {
                    return null;
                  }
                  const selected = statusFilter === filter;
                  return (
                    <button
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-2xs font-medium transition-colors ${
                        selected
                          ? "border-primary bg-primary/10 text-foreground"
                          : "border-border bg-transparent text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                      }`}
                      key={filter}
                      onClick={() => setStatusFilter(filter)}
                      type="button"
                    >
                      <span>
                        {filter === "all" ? (
                          <T>All</T>
                        ) : (
                          <DailyWorkflowStatusLabel status={filter} />
                        )}
                      </span>
                      <span className="font-mono opacity-75">{count}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {listError ? (
                <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive-foreground">
                  {listError}
                </div>
              ) : loadingList && workflows.length === 0 ? (
                <div className="py-10 text-center text-xs text-muted-foreground">
                  <T>Loading daily workflows...</T>
                </div>
              ) : filteredWorkflows.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                  {workflows.length === 0 ? (
                    <T>No daily workflows found yet.</T>
                  ) : (
                    <T>No workflows match the current filter.</T>
                  )}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {filteredWorkflows.map((workflow) => {
                    const isSelected = selectedWorkflow?.id === workflow.id;
                    return (
                      <button
                        className={`w-full rounded-lg border px-3 py-2.5 text-left transition-colors ${
                          isSelected
                            ? "border-primary/50 bg-accent text-foreground shadow-2xs"
                            : "border-transparent bg-transparent text-foreground hover:border-border hover:bg-accent/40"
                        }`}
                        key={workflow.id}
                        onClick={() => handleSelectWorkflow(workflow)}
                        type="button"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            {workflow.order ? (
                              <span className="inline-flex h-4.5 min-w-5 shrink-0 items-center justify-center rounded bg-muted px-1 font-mono text-3xs font-semibold text-muted-foreground">
                                {workflow.order}
                              </span>
                            ) : null}
                            <span className="truncate text-xs font-semibold">{workflow.name}</span>
                          </div>
                          <Badge size="sm" variant={dailyWorkflowStatusVariant(workflow.status)}>
                            <DailyWorkflowStatusLabel status={workflow.status} />
                          </Badge>
                        </div>

                        {workflow.summary ? (
                          <p className="mt-1.5 line-clamp-2 text-2xs leading-relaxed text-muted-foreground">
                            {workflow.summary}
                          </p>
                        ) : null}

                        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-3xs text-muted-foreground">
                          {workflow.category ? (
                            <span className="rounded bg-muted px-1.5 py-0.5 font-mono">
                              {workflow.category}
                            </span>
                          ) : null}
                          {workflow.baseBranch ? (
                            <span className="inline-flex items-center gap-0.5 font-mono">
                              <GitBranchIcon className="size-2.5" />
                              {workflow.baseBranch}
                            </span>
                          ) : null}
                          {workflow.hasFlowchart ? (
                            <span className="inline-flex items-center gap-0.5">
                              <NetworkIcon className="size-2.5" />
                              {"SVG"}
                            </span>
                          ) : null}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {listData?.primaryDirPath ? (
              <div className="shrink-0 border-t border-border px-3 py-2 text-2xs text-muted-foreground">
                <div className="truncate font-mono">{listData.primaryDirPath}</div>
              </div>
            ) : null}
          </aside>

          <main className="min-w-0 flex-1 overflow-hidden">
            {selectedWorkflow ? (
              <DailyWorkflowDetailPanel
                activeTab={activeTab}
                detail={detail}
                detailLoading={detailLoading}
                environmentId={environmentId}
                onOpenPath={handleOpenPath}
                onTabChange={handleTabChange}
                repoRootPath={repoRootPath}
                workflow={selectedWorkflow}
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
                <WorkflowIcon className="size-8 text-muted-foreground/50" />
                <p className="text-sm font-medium text-foreground">
                  <T>No daily workflow selected</T>
                </p>
                <p className="max-w-md text-xs text-muted-foreground">
                  <T>
                    Add workflow folders containing <Var>{"workflow.md"}</Var> and{" "}
                    <Var>{"flowchart.svg"}</Var> under <Var>{"docs/finecode/daily-workflows/"}</Var>{" "}
                    or <Var>{"~/.finecode/daily-workflows/"}</Var>, then click Refresh.
                  </T>
                </p>
              </div>
            )}
          </main>
        </div>
      )}
    </SidebarInset>
  );
}
