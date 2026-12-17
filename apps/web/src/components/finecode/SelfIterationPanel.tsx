import { useAtomValue } from "@effect/atom-react";
import {
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type EnvironmentId,
  type FineSelfIterationOverviewResult,
  type FineSelfIterationProposal,
  type FineSelfIterationProposalKind,
  type FineSelfIterationProposalStatus,
  type ModelSelection,
} from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { T, useGT } from "gt-react";
import {
  AlertTriangleIcon,
  ArrowUpRightIcon,
  CheckCircle2Icon,
  ClockIcon,
  Loader2Icon,
  PauseCircleIcon,
  PlayIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  Settings2Icon,
  Trash2Icon,
  XCircleIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { useEnvironmentSettings } from "~/hooks/useSettings";
import { getCustomModelOptionsByInstance, selectsPlanAgent } from "~/modelSelection";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import { usePreparedConnection } from "~/state/session";
import { buildThreadRouteParams } from "~/threadRoutes";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../settings/settingsLayout";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import {
  bumpSelfIterationRefreshVersion,
  setSelfIterationPendingCount,
  subscribeSelfIterationRefresh,
} from "./finecodeBus";
import {
  callSelfIterationApproveProposal,
  callSelfIterationDeleteProposal,
  callSelfIterationMarkRead,
  callSelfIterationOverview,
  callSelfIterationScanNow,
  callSelfIterationUpdateConfig,
  callSelfIterationUpdateProposalStatus,
} from "./finecodeClient";

type ProposalFilter = "pending" | "developing" | "ready" | "archived";

const PROPOSAL_FILTERS: ReadonlyArray<ProposalFilter> = [
  "pending",
  "developing",
  "ready",
  "archived",
];

const PROPOSAL_KINDS: ReadonlyArray<FineSelfIterationProposalKind> = [
  "feature",
  "mcp_tool",
  "skill",
  "workflow",
];

function formatShortTime(iso: string | null): string {
  if (!iso) return "-";
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return iso;
  return new Date(parsed).toLocaleString(undefined, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function matchesFilter(proposal: FineSelfIterationProposal, filter: ProposalFilter): boolean {
  switch (filter) {
    case "pending":
      return proposal.status === "pending";
    case "developing":
      return proposal.status === "developing";
    case "ready":
      return proposal.status === "ready" || proposal.status === "failed";
    case "archived":
      return proposal.status === "snoozed" || proposal.status === "dismissed";
  }
}

function ProposalStatusIcon({ status }: { readonly status: FineSelfIterationProposalStatus }) {
  switch (status) {
    case "pending":
      return <ClockIcon className="size-3.5 text-muted-foreground" />;
    case "developing":
      return <Loader2Icon className="size-3.5 animate-spin text-primary" />;
    case "ready":
      return <CheckCircle2Icon className="size-3.5 text-success" />;
    case "failed":
      return <AlertTriangleIcon className="size-3.5 text-destructive" />;
    case "snoozed":
      return <PauseCircleIcon className="size-3.5 text-muted-foreground" />;
    case "dismissed":
      return <XCircleIcon className="size-3.5 text-muted-foreground" />;
  }
}

export function SelfIterationPanel({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const navigate = useNavigate();
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));

  const [overview, setOverview] = useState<FineSelfIterationOverviewResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ProposalFilter>("pending");
  const [scanning, setScanning] = useState(false);
  const [busyProposalId, setBusyProposalId] = useState<string | null>(null);
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [kindOverrideById, setKindOverrideById] = useState<
    Record<string, FineSelfIterationProposalKind>
  >({});
  const [configOpen, setConfigOpen] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads and refreshes self-iteration overview from the FineCode server
  useEffect(() => {
    if (!prepared) return;
    let cancelled = false;
    const load = async () => {
      const outcome = await callSelfIterationOverview(prepared, {});
      if (cancelled) return;
      setLoading(false);
      if (!outcome.ok) {
        setError(outcome.error);
        return;
      }
      setError(null);
      setOverview(outcome.value);
      setSelfIterationPendingCount(outcome.value.pendingCount);
      if (outcome.value.unreadCount > 0) {
        void callSelfIterationMarkRead(prepared, { all: true }).then((res) => {
          if (!cancelled && res.ok) {
            setOverview(res.value);
            setSelfIterationPendingCount(res.value.pendingCount);
          }
        });
      }
    };
    void load();
    const unsub = subscribeSelfIterationRefresh(() => {
      void load();
    });
    const pollMs = overview?.isScanning || (overview?.developingCount ?? 0) > 0 ? 5_000 : 30_000;
    const timer = window.setInterval(() => {
      void load();
    }, pollMs);
    return () => {
      cancelled = true;
      unsub();
      window.clearInterval(timer);
    };
  }, [prepared, overview?.isScanning, overview?.developingCount]);

  const openThread = (threadId: string) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams({
        environmentId,
        threadId: ThreadId.make(threadId),
      }),
    });
  };

  const handleToggleEnabled = async (enabled: boolean) => {
    if (!prepared) return;
    const outcome = await callSelfIterationUpdateConfig(prepared, { enabled });
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Failed to update schedule`,
        description: outcome.error,
      });
      return;
    }
    setOverview(outcome.value);
    bumpSelfIterationRefreshVersion();
  };

  const handleScanNow = async () => {
    if (!prepared || scanning) return;
    setScanning(true);
    const outcome = await callSelfIterationScanNow(prepared, { force: true });
    setScanning(false);
    if (!outcome.ok) {
      toastManager.add({ type: "error", title: gt`Scan failed`, description: outcome.error });
      return;
    }
    setOverview(outcome.value.overview);
    setSelfIterationPendingCount(outcome.value.overview.pendingCount);
    bumpSelfIterationRefreshVersion();
    if (outcome.value.started) {
      toastManager.add({
        type: "info",
        title: gt`History scan started`,
        description: outcome.value.scanRun?.summary ?? undefined,
      });
    } else if (outcome.value.skippedReason) {
      toastManager.add({
        type: "info",
        title: gt`No new sessions to scan`,
        description: outcome.value.skippedReason,
      });
    }
  };

  const handleApprove = async (proposal: FineSelfIterationProposal) => {
    if (!prepared || busyProposalId) return;
    setBusyProposalId(proposal.id);
    const note = notesById[proposal.id]?.trim();
    const kind = kindOverrideById[proposal.id] ?? proposal.kind;
    const outcome = await callSelfIterationApproveProposal(prepared, {
      proposalId: proposal.id,
      kind,
      ...(note ? { userNotes: note } : {}),
    });
    setBusyProposalId(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Failed to start development`,
        description: outcome.error,
      });
      return;
    }
    setOverview(outcome.value.overview);
    setSelfIterationPendingCount(outcome.value.overview.pendingCount);
    setFilter("developing");
    bumpSelfIterationRefreshVersion();
    toastManager.add({
      type: "success",
      title: gt`Self-development started`,
      description: proposal.title,
      actionProps: {
        children: gt`Open thread`,
        onClick: () => openThread(outcome.value.devThreadId),
      },
    });
  };

  const handleStatusChange = async (
    proposalId: string,
    status: FineSelfIterationProposalStatus,
  ) => {
    if (!prepared || busyProposalId) return;
    setBusyProposalId(proposalId);
    const outcome = await callSelfIterationUpdateProposalStatus(prepared, {
      proposalId,
      status,
    });
    setBusyProposalId(null);
    if (!outcome.ok) {
      toastManager.add({ type: "error", title: gt`Action failed`, description: outcome.error });
      return;
    }
    setOverview(outcome.value);
    setSelfIterationPendingCount(outcome.value.pendingCount);
    bumpSelfIterationRefreshVersion();
  };

  const handleDelete = async (proposalId: string) => {
    if (!prepared || busyProposalId) return;
    setBusyProposalId(proposalId);
    const outcome = await callSelfIterationDeleteProposal(prepared, { proposalId });
    setBusyProposalId(null);
    if (!outcome.ok) {
      toastManager.add({ type: "error", title: gt`Delete failed`, description: outcome.error });
      return;
    }
    setOverview(outcome.value);
    setSelfIterationPendingCount(outcome.value.pendingCount);
    bumpSelfIterationRefreshVersion();
  };

  const kindLabel = (kind: FineSelfIterationProposalKind): string => {
    switch (kind) {
      case "feature":
        return gt`Feature`;
      case "mcp_tool":
        return gt`MCP Tool`;
      case "skill":
        return gt`Skill`;
      case "workflow":
        return gt`Workflow`;
    }
  };

  const filterLabel = (value: ProposalFilter): string => {
    switch (value) {
      case "pending":
        return gt`Pending`;
      case "developing":
        return gt`Developing`;
      case "ready":
        return gt`Completed`;
      case "archived":
        return gt`Dismissed`;
    }
  };

  const proposals = overview?.proposals ?? [];
  const filteredProposals = proposals.filter((p) => matchesFilter(p, filter));
  const counts: Record<ProposalFilter, number> = {
    pending: proposals.filter((p) => matchesFilter(p, "pending")).length,
    developing: proposals.filter((p) => matchesFilter(p, "developing")).length,
    ready: proposals.filter((p) => matchesFilter(p, "ready")).length,
    archived: proposals.filter((p) => matchesFilter(p, "archived")).length,
  };
  const activeScan = overview?.recentScans.find((scan) => scan.status === "running") ?? null;
  const latestScan = overview?.recentScans[0] ?? null;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-background/60 px-5 py-3">
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <label className="inline-flex cursor-pointer items-center gap-2 text-foreground">
            <Switch
              checked={overview?.config.enabled ?? true}
              onCheckedChange={(checked) => void handleToggleEnabled(checked)}
            />
            <span className="font-medium">
              <T>Scheduled scan</T>
            </span>
          </label>
          {overview ? (
            <>
              <span>
                {overview.config.dailyTime
                  ? gt`Daily ${{ time: overview.config.dailyTime }}`
                  : gt`Every ${{ hours: String(overview.config.intervalHours) }}h`}
                {" · "}
                {gt`Last ${{ days: String(overview.config.lookbackDays) }}d`}
              </span>
              {overview.resolvedTargetProject ? (
                <span>
                  {gt`Target`}:{" "}
                  <strong className="font-medium text-foreground">
                    {overview.resolvedTargetProject.title}
                  </strong>
                </span>
              ) : (
                <span className="text-destructive">
                  <T>Target repo not configured</T>
                </span>
              )}
              {overview.nextScanAt ? (
                <span>
                  {gt`Next`}: {formatShortTime(overview.nextScanAt)}
                </span>
              ) : null}
              {overview.config.analysisModelSelection ? (
                <span>
                  {gt`Analysis agent`}:{" "}
                  <strong className="font-medium text-foreground">
                    {overview.config.analysisModelSelection.model}
                  </strong>
                </span>
              ) : null}
              {overview.config.devModelSelection ? (
                <span>
                  {gt`Development agent`}:{" "}
                  <strong className="font-medium text-foreground">
                    {overview.config.devModelSelection.model}
                  </strong>
                </span>
              ) : null}
            </>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button onClick={() => setConfigOpen(true)} size="xs" variant="outline">
            <Settings2Icon className="size-3.5" />
            <span>
              <T>Schedule</T>
            </span>
          </Button>
          <Button
            disabled={scanning || Boolean(overview?.isScanning) || !prepared}
            onClick={() => void handleScanNow()}
            size="xs"
            variant="default"
          >
            {scanning || overview?.isScanning ? (
              <Loader2Icon className="size-3.5 animate-spin" />
            ) : (
              <PlayIcon className="size-3.5" />
            )}
            <span>{scanning || overview?.isScanning ? gt`Scanning…` : gt`Scan now`}</span>
          </Button>
          <Button
            disabled={loading}
            onClick={() => bumpSelfIterationRefreshVersion()}
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Refresh`}
          >
            <RefreshCwIcon className={loading ? "size-3.5 animate-spin" : "size-3.5"} />
          </Button>
        </div>
      </div>

      {activeScan ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/40 px-5 py-2 text-xs">
          <div className="flex min-w-0 items-center gap-2 text-foreground">
            <Loader2Icon className="size-3.5 shrink-0 animate-spin text-primary" />
            <span className="truncate">{activeScan.summary ?? gt`Analyzing history…`}</span>
          </div>
          {activeScan.analysisThreadId ? (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => openThread(activeScan.analysisThreadId!)}
            >
              <span>
                <T>View thread</T>
              </span>
              <ArrowUpRightIcon className="size-3.5" />
            </Button>
          ) : null}
        </div>
      ) : latestScan && latestScan.status === "failed" && latestScan.error ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-destructive/5 px-5 py-2 text-xs text-destructive">
          <span className="truncate">{latestScan.error}</span>
          {latestScan.analysisThreadId ? (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => openThread(latestScan.analysisThreadId!)}
            >
              <span>
                <T>View thread</T>
              </span>
              <ArrowUpRightIcon className="size-3.5" />
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-5 py-2">
        <div className="flex items-center gap-1">
          {PROPOSAL_FILTERS.map((item) => {
            const selected = filter === item;
            return (
              <button
                key={item}
                type="button"
                onClick={() => setFilter(item)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                  selected
                    ? "border-primary/40 bg-primary/10 text-foreground"
                    : "border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                }`}
              >
                <span>{filterLabel(item)}</span>
                <span className="text-2xs tabular-nums opacity-75">{counts[item]}</span>
              </button>
            );
          })}
        </div>
        {latestScan && latestScan.status !== "running" ? (
          <div className="flex items-center gap-2 text-2xs text-muted-foreground">
            <span>
              {gt`Last scan`}: {formatShortTime(latestScan.completedAt ?? latestScan.startedAt)} (
              {gt`${{ count: String(latestScan.scannedThreads) }} threads`})
            </span>
            {latestScan.analysisThreadId ? (
              <button
                type="button"
                className="inline-flex items-center gap-0.5 text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                onClick={() => openThread(latestScan.analysisThreadId!)}
              >
                <span>
                  <T>Log</T>
                </span>
                <ArrowUpRightIcon className="size-3" />
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 scrollbar-gutter-both">
        {error ? (
          <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
            {error}
          </div>
        ) : loading && !overview ? (
          <div className="flex items-center justify-center py-12 text-xs text-muted-foreground">
            <Loader2Icon className="mr-2 size-4 animate-spin" />
            <T>Loading…</T>
          </div>
        ) : filteredProposals.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 py-14 text-center">
            <p className="text-sm text-muted-foreground">
              {filter === "pending"
                ? gt`No pending proposals yet.`
                : gt`No proposals in this category.`}
            </p>
            {filter === "pending" ? (
              <Button
                size="xs"
                variant="outline"
                disabled={scanning || Boolean(overview?.isScanning)}
                onClick={() => void handleScanNow()}
              >
                <PlayIcon className="size-3.5" />
                <span>
                  <T>Scan recent sessions</T>
                </span>
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="mx-auto flex max-w-4xl flex-col gap-3">
            {filteredProposals.map((proposal) => {
              const busy = busyProposalId === proposal.id;
              const selectedKind = kindOverrideById[proposal.id] ?? proposal.kind;
              const canApprove = proposal.status === "pending" || proposal.status === "failed";
              return (
                <article
                  key={proposal.id}
                  className="rounded-lg border border-border bg-card p-4 transition-colors"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <ProposalStatusIcon status={proposal.status} />
                        <h3 className="text-sm font-semibold text-foreground">{proposal.title}</h3>
                        <Badge size="sm" variant="secondary">
                          {kindLabel(selectedKind)}
                        </Badge>
                        {proposal.frequency ? (
                          <span className="text-2xs text-muted-foreground">
                            {proposal.frequency}
                          </span>
                        ) : null}
                      </div>
                      <p className="text-xs text-muted-foreground">{proposal.summary}</p>
                    </div>
                    <span className="shrink-0 text-2xs text-muted-foreground">
                      {formatShortTime(proposal.updatedAt)}
                    </span>
                  </div>

                  <div className="mt-3 grid gap-2.5 text-xs md:grid-cols-2">
                    <div className="rounded-md bg-muted/40 p-2.5">
                      <div className="mb-1 text-2xs font-medium text-muted-foreground">
                        <T>Observed pattern</T>
                      </div>
                      <p className="text-foreground/90">{proposal.problem}</p>
                    </div>
                    <div className="rounded-md bg-muted/40 p-2.5">
                      <div className="mb-1 text-2xs font-medium text-muted-foreground">
                        <T>Proposed implementation</T>
                      </div>
                      <p className="text-foreground/90">{proposal.proposal}</p>
                    </div>
                  </div>

                  {proposal.acceptanceCriteria.length > 0 ? (
                    <ul className="mt-2.5 space-y-1 text-xs text-muted-foreground">
                      {proposal.acceptanceCriteria.map((criterion) => (
                        <li key={criterion} className="flex items-start gap-1.5">
                          <span className="text-foreground/50">-</span>
                          <span>{criterion}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  {proposal.evidence.length > 0 ? (
                    <div className="mt-3 flex flex-wrap items-center gap-1.5">
                      <span className="text-2xs text-muted-foreground">
                        <T>Evidence</T>:
                      </span>
                      {proposal.evidence.map((item) => (
                        <SharedTooltipTrigger
                          key={item.threadId}
                          label={item.snippet}
                          render={
                            <button
                              type="button"
                              onClick={() => openThread(item.threadId)}
                              className="inline-flex max-w-xs items-center gap-1 rounded border border-border bg-background px-2 py-0.5 text-2xs text-foreground/85 hover:border-primary/40 hover:text-foreground"
                            >
                              <span className="truncate">{item.threadTitle}</span>
                              <ArrowUpRightIcon className="size-3 shrink-0 text-muted-foreground" />
                            </button>
                          }
                        />
                      ))}
                    </div>
                  ) : null}

                  {proposal.devSummary ? (
                    <div className="mt-3 rounded-md border border-success/25 bg-success/10 px-3 py-2 text-xs text-foreground">
                      {proposal.devSummary}
                    </div>
                  ) : null}

                  {proposal.devError ? (
                    <div className="mt-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                      {proposal.devError}
                    </div>
                  ) : null}

                  {canApprove ? (
                    <div className="mt-3 flex flex-col gap-2 border-t border-border/70 pt-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-2xs text-muted-foreground">
                          <T>Type</T>:
                        </span>
                        {PROPOSAL_KINDS.map((kind) => (
                          <button
                            key={kind}
                            type="button"
                            onClick={() =>
                              setKindOverrideById((prev) => ({ ...prev, [proposal.id]: kind }))
                            }
                            className={`rounded border px-2 py-0.5 text-2xs transition-colors ${
                              selectedKind === kind
                                ? "border-primary/40 bg-primary/10 text-foreground"
                                : "border-border text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {kindLabel(kind)}
                          </button>
                        ))}
                      </div>
                      <Textarea
                        size="sm"
                        rows={2}
                        value={notesById[proposal.id] ?? proposal.userNotes ?? ""}
                        onChange={(e) =>
                          setNotesById((prev) => ({ ...prev, [proposal.id]: e.target.value }))
                        }
                        placeholder={gt`Optional requirements or constraints before development…`}
                      />
                    </div>
                  ) : null}

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {canApprove ? (
                        <Button
                          size="xs"
                          variant="default"
                          disabled={busy}
                          onClick={() => void handleApprove(proposal)}
                        >
                          {busy ? (
                            <Loader2Icon className="size-3.5 animate-spin" />
                          ) : (
                            <PlayIcon className="size-3.5" />
                          )}
                          <span>
                            {proposal.status === "failed"
                              ? gt`Retry development`
                              : gt`Confirm & develop`}
                          </span>
                        </Button>
                      ) : null}

                      {proposal.devThreadId ? (
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => openThread(proposal.devThreadId!)}
                        >
                          <span>
                            <T>Open dev thread</T>
                          </span>
                          <ArrowUpRightIcon className="size-3.5" />
                        </Button>
                      ) : null}

                      {proposal.status === "developing" ? (
                        <Button
                          size="xs"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => void handleStatusChange(proposal.id, "ready")}
                        >
                          <CheckCircle2Icon className="size-3.5" />
                          <span>
                            <T>Mark ready</T>
                          </span>
                        </Button>
                      ) : null}

                      {proposal.status === "pending" ? (
                        <>
                          <Button
                            size="xs"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => void handleStatusChange(proposal.id, "snoozed")}
                          >
                            <PauseCircleIcon className="size-3.5" />
                            <span>
                              <T>Snooze</T>
                            </span>
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => void handleStatusChange(proposal.id, "dismissed")}
                          >
                            <XCircleIcon className="size-3.5" />
                            <span>
                              <T>Dismiss</T>
                            </span>
                          </Button>
                        </>
                      ) : null}

                      {proposal.status === "snoozed" || proposal.status === "dismissed" ? (
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void handleStatusChange(proposal.id, "pending")}
                        >
                          <RotateCcwIcon className="size-3.5" />
                          <span>
                            <T>Restore</T>
                          </span>
                        </Button>
                      ) : null}
                    </div>

                    {proposal.status === "snoozed" ||
                    proposal.status === "dismissed" ||
                    proposal.status === "failed" ||
                    proposal.status === "ready" ? (
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        disabled={busy}
                        aria-label={gt`Delete proposal`}
                        onClick={() => void handleDelete(proposal.id)}
                      >
                        <Trash2Icon className="size-3.5 text-muted-foreground" />
                      </Button>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {overview && configOpen ? (
        <SelfIterationConfigDialog
          open
          environmentId={environmentId}
          overview={overview}
          onClose={() => setConfigOpen(false)}
          onSave={async (patch) => {
            if (!prepared) return;
            const outcome = await callSelfIterationUpdateConfig(prepared, patch);
            if (!outcome.ok) {
              toastManager.add({
                type: "error",
                title: gt`Failed to save settings`,
                description: outcome.error,
              });
              return;
            }
            setOverview(outcome.value);
            bumpSelfIterationRefreshVersion();
            setConfigOpen(false);
            toastManager.add({ type: "success", title: gt`Schedule updated` });
          }}
        />
      ) : null}
    </div>
  );
}

function AgentSelectionField({
  environmentId,
  label,
  selection,
  fallbackSelection,
  instanceEntries,
  providers,
  settings,
  disabled,
  onChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly selection: ModelSelection | null;
  readonly fallbackSelection: ModelSelection | null;
  readonly instanceEntries: ReturnType<typeof providerInstanceEntriesFor>;
  readonly providers: typeof EMPTY_SERVER_PROVIDERS;
  readonly settings: Parameters<typeof getCustomModelOptionsByInstance>[0];
  readonly disabled: boolean;
  readonly onChange: (next: ModelSelection | null) => void;
}) {
  const gt = useGT();
  const effective =
    selection &&
    instanceEntries.some((entry) => entry.instanceId === selection.instanceId && entry.enabled)
      ? selection
      : fallbackSelection;
  const firstInstance = instanceEntries.find((entry) => entry.enabled) ?? instanceEntries[0];
  const activeInstanceId =
    effective?.instanceId ?? firstInstance?.instanceId ?? ("" as ProviderInstanceId);
  const activeModel = effective?.model ?? "";
  const activeEntry = instanceEntries.find((entry) => entry.instanceId === activeInstanceId);
  const modelOptionsByInstance = getCustomModelOptionsByInstance(
    settings,
    providers,
    activeInstanceId,
    activeModel,
  );

  return (
    <div className="space-y-1.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted-foreground">{label}</span>
        {selection !== null ? (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange(null)}
            className="text-2xs text-muted-foreground hover:text-foreground"
          >
            <T>Use default</T>
          </button>
        ) : (
          <span className="text-2xs text-muted-foreground">
            <T>Default</T>
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <ProviderModelPicker
          environmentId={environmentId}
          disabled={disabled || instanceEntries.length === 0}
          activeInstanceId={activeInstanceId}
          model={activeModel}
          lockedProvider={null}
          instanceEntries={instanceEntries}
          modelOptionsByInstance={modelOptionsByInstance}
          isComposerOwned={false}
          triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
          onInstanceModelChange={(instanceId, model) => {
            onChange(createModelSelection(instanceId, model));
          }}
        />
        {effective && activeEntry ? (
          <TraitsPicker
            provider={activeEntry.driverKind}
            models={activeEntry.models}
            model={activeModel}
            modelOptions={effective.options ?? []}
            allowPromptInjectedEffort={false}
            includePlanAgent={selectsPlanAgent(effective.options)}
            disabled={disabled}
            triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
            onModelOptionsChange={(options) =>
              onChange(createModelSelection(activeInstanceId, activeModel, options))
            }
          />
        ) : null}
      </div>
      {instanceEntries.length === 0 ? (
        <p className="text-2xs text-muted-foreground">{gt`No active agents available.`}</p>
      ) : null}
    </div>
  );
}

function SelfIterationConfigDialog({
  open,
  environmentId,
  overview,
  onClose,
  onSave,
}: {
  readonly open: boolean;
  readonly environmentId: EnvironmentId;
  readonly overview: FineSelfIterationOverviewResult;
  readonly onClose: () => void;
  readonly onSave: (patch: {
    enabled: boolean;
    dailyTime: string;
    intervalHours: number;
    lookbackDays: number;
    targetProjectId: string | null;
    analysisModelSelection: ModelSelection | null;
    devModelSelection: ModelSelection | null;
  }) => Promise<void>;
}) {
  const gt = useGT();
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const settings = useEnvironmentSettings(environmentId);

  const [enabled, setEnabled] = useState(overview.config.enabled);
  const [dailyTime, setDailyTime] = useState(overview.config.dailyTime);
  const [intervalHours, setIntervalHours] = useState(String(overview.config.intervalHours));
  const [lookbackDays, setLookbackDays] = useState(String(overview.config.lookbackDays));
  const [targetProjectId, setTargetProjectId] = useState(overview.config.targetProjectId ?? "");
  const [analysisModelSelection, setAnalysisModelSelection] = useState<ModelSelection | null>(
    overview.config.analysisModelSelection,
  );
  const [devModelSelection, setDevModelSelection] = useState<ModelSelection | null>(
    overview.config.devModelSelection,
  );
  const [saving, setSaving] = useState(false);

  const effectiveProjectId = targetProjectId
    ? ProjectId.make(targetProjectId)
    : overview.resolvedTargetProject
      ? ProjectId.make(overview.resolvedTargetProject.id)
      : null;
  const instanceEntries = providerInstanceEntriesFor(providers, settings, effectiveProjectId);
  const firstEnabledEntry =
    instanceEntries.find((entry) => entry.enabled && entry.driverKind !== "replay") ??
    instanceEntries.find((entry) => entry.enabled) ??
    instanceEntries[0];
  const fallbackModelSelection: ModelSelection | null =
    settings.defaultModelSelection ??
    (firstEnabledEntry && firstEnabledEntry.models[0]
      ? createModelSelection(firstEnabledEntry.instanceId, firstEnabledEntry.models[0].slug)
      : null);

  const handleSubmit = async () => {
    setSaving(true);
    await onSave({
      enabled,
      dailyTime: dailyTime.trim(),
      intervalHours: Number(intervalHours) || 24,
      lookbackDays: Number(lookbackDays) || 7,
      targetProjectId: targetProjectId.trim() || null,
      analysisModelSelection,
      devModelSelection,
    });
    setSaving(false);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Self-iteration schedule</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4">
            <label className="flex items-center justify-between text-xs">
              <span className="font-medium text-foreground">
                <T>Enable scheduled scans</T>
              </span>
              <Switch checked={enabled} onCheckedChange={setEnabled} />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">
                  <T>Daily time (HH:mm)</T>
                </span>
                <Input
                  size="sm"
                  value={dailyTime}
                  onChange={(e) => setDailyTime(e.target.value)}
                  placeholder="09:30"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">
                  <T>Interval (hours)</T>
                </span>
                <Input
                  size="sm"
                  type="number"
                  min={1}
                  max={720}
                  value={intervalHours}
                  onChange={(e) => setIntervalHours(e.target.value)}
                />
              </label>
            </div>

            <label className="block space-y-1 text-xs">
              <span className="text-muted-foreground">
                <T>Lookback window (days)</T>
              </span>
              <Input
                size="sm"
                type="number"
                min={1}
                max={30}
                value={lookbackDays}
                onChange={(e) => setLookbackDays(e.target.value)}
              />
            </label>

            <label className="block space-y-1 text-xs">
              <span className="text-muted-foreground">
                <T>FineCode source project</T>
              </span>
              <select
                value={targetProjectId}
                onChange={(e) => setTargetProjectId(e.target.value)}
                className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground outline-none focus:border-ring"
              >
                <option value="">{gt`Auto-detect FineCode repository`}</option>
                {overview.availableProjects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.isFineCodeRepo
                      ? gt`${{ title: project.title }} (FineCode)`
                      : project.title}
                  </option>
                ))}
              </select>
            </label>

            <AgentSelectionField
              environmentId={environmentId}
              label={gt`Analysis agent`}
              selection={analysisModelSelection}
              fallbackSelection={fallbackModelSelection}
              instanceEntries={instanceEntries}
              providers={providers}
              settings={settings}
              disabled={saving}
              onChange={setAnalysisModelSelection}
            />

            <AgentSelectionField
              environmentId={environmentId}
              label={gt`Development agent`}
              selection={devModelSelection}
              fallbackSelection={fallbackModelSelection}
              instanceEntries={instanceEntries}
              providers={providers}
              settings={settings}
              disabled={saving}
              onChange={setDevModelSelection}
            />
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button size="xs" variant="ghost" onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button size="xs" variant="default" disabled={saving} onClick={() => void handleSubmit()}>
            {saving ? <Loader2Icon className="size-3.5 animate-spin" /> : null}
            <T>Save</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
