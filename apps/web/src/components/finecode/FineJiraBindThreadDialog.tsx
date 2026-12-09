import type {
  EnvironmentId,
  FineJiraInboxItem,
  FineJiraOverviewResult,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { T, useGT, Var } from "gt-react";
import { BugIcon, ExternalLinkIcon, GitBranchIcon, Link2Icon, Unlink2Icon } from "lucide-react";
import { useEffect, useState } from "react";

import { usePreparedConnection } from "~/state/session";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { toastManager } from "../ui/toast";
import {
  bumpJiraRefreshVersion,
  closeBindJiraThreadDialog,
  openJiraWorkbench,
  setJiraThreadBindings,
  useBindJiraThreadDialogState,
  useThreadJiraBinding,
} from "./finecodeBus";
import { callJiraLinkThread, callJiraOverview, callJiraUnbindThread } from "./finecodeClient";
import { getLatestJiraRound, resolveJiraWorkflowKind } from "./fineJiraHelpers";

export function FineJiraBindThreadDialog() {
  const dialog = useBindJiraThreadDialogState();
  if (!dialog.open || dialog.environmentId === null || dialog.threadId === null) {
    return null;
  }
  return (
    <FineJiraBindThreadContent
      key={`${dialog.environmentId}:${dialog.threadId}`}
      environmentId={dialog.environmentId}
      threadId={dialog.threadId}
      projectId={dialog.projectId}
    />
  );
}

function FineJiraBindThreadContent({
  environmentId,
  threadId,
  projectId,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId | null;
}) {
  const gt = useGT();
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const currentBinding = useThreadJiraBinding(threadId);
  const [overview, setOverview] = useState<FineJiraOverviewResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [issueInput, setIssueInput] = useState("");
  const [accountId, setAccountId] = useState("auto");
  const [busy, setBusy] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fetch active Jira tasks and bindings once when opening the bind dialog.
  useEffect(() => {
    if (!prepared) return;
    let cancelled = false;
    void callJiraOverview(prepared, projectId ? { projectId } : {}).then((outcome) => {
      if (cancelled) return;
      if (outcome.ok) {
        setOverview(outcome.value);
        setJiraThreadBindings(outcome.value.threadBindings ?? []);
      }
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [prepared, projectId]);

  const accounts = overview?.accounts ?? [];
  const selectedAccountLabel =
    accountId === "auto"
      ? gt("Auto detect site")
      : (accounts.find((a) => a.id === accountId)?.name ?? accountId);

  const filterQuery = issueInput.trim().toLowerCase();
  const visibleItems = (overview?.items ?? []).filter((item) => {
    if (!filterQuery) return true;
    return (
      item.key.toLowerCase().includes(filterQuery) ||
      item.summary.toLowerCase().includes(filterQuery)
    );
  });

  const handleBind = async (target: {
    readonly issueKey: string;
    readonly accountId?: string | undefined;
  }) => {
    if (!prepared || busy) return;
    const rawKey = target.issueKey.trim();
    if (!rawKey) return;
    setBusy(true);
    const outcome = await callJiraLinkThread(prepared, {
      threadId,
      issueKey: rawKey,
      ...(target.accountId && target.accountId !== "auto" ? { accountId: target.accountId } : {}),
    });
    setBusy(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Failed to bind Jira task"),
        description: outcome.error,
      });
      return;
    }
    bumpJiraRefreshVersion();
    toastManager.add({
      type: "success",
      title: gt("Jira task bound"),
      description: gt("Thread title prefix synced."),
    });
    closeBindJiraThreadDialog();
  };

  const handleUnbind = async () => {
    if (!prepared || busy) return;
    setBusy(true);
    const outcome = await callJiraUnbindThread(prepared, { threadId });
    setBusy(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Failed to unbind Jira task"),
        description: outcome.error,
      });
      return;
    }
    bumpJiraRefreshVersion();
    toastManager.add({
      type: "success",
      title: gt("Jira task unbound"),
      description: gt("Thread title prefix removed."),
    });
    closeBindJiraThreadDialog();
  };

  const handleSelectItem = (item: FineJiraInboxItem) => {
    void handleBind({ issueKey: item.key, accountId: item.accountId });
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeBindJiraThreadDialog();
      }}
    >
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <T>Bind Jira task</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Each thread can optionally bind one Jira task. Binding automatically prefixes the
              thread title with the issue key; unbinding removes the prefix.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4">
            {currentBinding ? (
              <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/30 px-3 py-2">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    <Badge variant="info" size="sm">
                      {currentBinding.issueKey}
                    </Badge>
                    <span className="text-2xs text-muted-foreground">
                      <T>Currently bound</T>
                    </span>
                  </div>
                  {currentBinding.summary ? (
                    <div className="truncate text-xs text-foreground">{currentBinding.summary}</div>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      closeBindJiraThreadDialog();
                      openJiraWorkbench({
                        mode: currentBinding.workflowKind === "feature" ? "feature" : "bug",
                        tab: "tasks",
                        environmentId,
                        projectId,
                        selectedIssue: {
                          accountId: currentBinding.accountId,
                          issueKey: currentBinding.issueKey,
                        },
                      });
                    }}
                  >
                    <ExternalLinkIcon className="size-3" />
                    <T>Inspect</T>
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void handleUnbind()}
                  >
                    <Unlink2Icon className="size-3" />
                    <T>Unbind</T>
                  </Button>
                </div>
              </div>
            ) : null}

            <form
              className="space-y-2"
              onSubmit={(event) => {
                event.preventDefault();
                void handleBind({ issueKey: issueInput, accountId });
              }}
            >
              <div className="flex items-center gap-2">
                <Input
                  autoFocus
                  size="sm"
                  value={issueInput}
                  onChange={(event) => setIssueInput(event.target.value)}
                  placeholder={gt("Enter Jira key or URL (e.g. PROJ-101, BUG-101) or filter…")}
                  disabled={busy}
                />
                <Button size="sm" type="submit" disabled={busy || issueInput.trim().length === 0}>
                  <Link2Icon className="size-3.5" />
                  <T>Bind</T>
                </Button>
              </div>
              {accounts.length > 1 ? (
                <div className="flex items-center gap-2">
                  <span className="shrink-0 text-2xs text-muted-foreground">
                    <T>Jira site</T>
                  </span>
                  <Select value={accountId} onValueChange={(v) => setAccountId(v ?? "auto")}>
                    <SelectTrigger size="sm">
                      <SelectValue>{selectedAccountLabel}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value="auto">{gt("Auto detect site")}</SelectItem>
                      {accounts.map((acc) => (
                        <SelectItem key={acc.id} value={acc.id}>
                          {acc.name}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              ) : null}
            </form>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-2xs font-medium text-muted-foreground">
                <span>
                  <T>Active Jira tasks</T>
                </span>
                <span className="font-mono">{visibleItems.length}</span>
              </div>
              {loading ? (
                <div className="rounded-md border border-border/70 px-3 py-6 text-center text-xs text-muted-foreground">
                  <T>Loading...</T>
                </div>
              ) : visibleItems.length === 0 ? (
                <div className="rounded-md border border-border/70 px-3 py-6 text-center text-xs text-muted-foreground">
                  <T>No matching tasks in queue. You can still enter any Jira key or URL above.</T>
                </div>
              ) : (
                <div className="max-h-64 divide-y divide-border/60 overflow-y-auto rounded-md border border-border/80 bg-card">
                  {visibleItems.slice(0, 30).map((item) => {
                    const kind = resolveJiraWorkflowKind({
                      item,
                      round: getLatestJiraRound(item.rounds),
                    });
                    const isCurrent =
                      currentBinding?.accountId === item.accountId &&
                      currentBinding.issueKey === item.key;
                    return (
                      <button
                        key={`${item.projectId}:${item.accountId}:${item.key}`}
                        type="button"
                        disabled={busy}
                        onClick={() => handleSelectItem(item)}
                        className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-muted/40 disabled:opacity-50"
                      >
                        {kind === "feature" ? (
                          <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground" />
                        ) : (
                          <BugIcon className="size-3.5 shrink-0 text-muted-foreground" />
                        )}
                        <span className="shrink-0 font-mono text-xs font-semibold text-foreground">
                          {item.key}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-xs text-foreground/90">
                          {item.summary}
                        </span>
                        {isCurrent ? (
                          <Badge size="sm" variant="info">
                            <T>Bound</T>
                          </Badge>
                        ) : (
                          <span className="shrink-0 text-2xs text-muted-foreground">
                            <Var>{item.status}</Var>
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
