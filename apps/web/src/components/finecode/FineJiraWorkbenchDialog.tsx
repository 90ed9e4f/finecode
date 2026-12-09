import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentId,
  FineJiraInboxItem,
  FineJiraIssueDetail,
  FineJiraOverviewResult,
  FineJiraTransition,
  FineJiraUserOption,
  ProjectId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { T, useGT, Var } from "gt-react";
import {
  ArrowRightLeftIcon,
  BugIcon,
  CheckCheckIcon,
  ExternalLinkIcon,
  FilterIcon,
  ImageIcon,
  KeyRoundIcon,
  MessageSquarePlusIcon,
  PlayCircleIcon,
  RefreshCwIcon,
  UserRoundCheckIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { useHandleNewThread } from "~/hooks/useHandleNewThread";
import { useProjects } from "~/state/entities";
import { usePrimaryEnvironmentId } from "~/state/environments";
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
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import {
  bumpJiraRefreshVersion,
  closeJiraWorkbench,
  type JiraWorkbenchTab,
  setJiraUnreadCount,
  useJiraWorkbenchState,
} from "./finecodeBus";
import {
  callJiraAddComment,
  callJiraAssignableUsers,
  callJiraAssignIssue,
  callJiraAttachmentData,
  callJiraIssueDetail,
  callJiraLinkThread,
  callJiraMarkRead,
  callJiraOverview,
  callJiraPollNow,
  callJiraTransitionIssue,
} from "./finecodeClient";
import { FineJiraAccountsTab, FineJiraRulesTab } from "./FineJiraConfigTabs";
import { buildJiraIssueStartPrompt, priorityBadgeClass } from "./fineJiraHelpers";

export function FineJiraWorkbenchDialog() {
  const workbench = useJiraWorkbenchState();
  const primaryEnvId = usePrimaryEnvironmentId();
  const environmentId: EnvironmentId | null = workbench.environmentId ?? primaryEnvId;

  if (!workbench.open || environmentId === null) return null;

  return (
    <FineJiraWorkbenchContent
      environmentId={environmentId}
      initialTab={workbench.tab}
      initialProjectId={workbench.projectId}
      initialIssue={workbench.selectedIssue}
    />
  );
}

function FineJiraWorkbenchContent({
  environmentId,
  initialTab,
  initialProjectId,
  initialIssue,
}: {
  readonly environmentId: EnvironmentId;
  readonly initialTab: JiraWorkbenchTab;
  readonly initialProjectId: ProjectId | null;
  readonly initialIssue: { readonly accountId: string; readonly issueKey: string } | null;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const projects = useProjects().filter((p) => p.environmentId === environmentId && !p.archivedAt);
  const { handleNewThread } = useHandleNewThread();

  const [tab, setTab] = useState<JiraWorkbenchTab>(initialTab);
  const [overview, setOverview] = useState<FineJiraOverviewResult | null>(null);
  const [filterProjectId, setFilterProjectId] = useState<string>(initialProjectId ?? "all");
  const [filterAccountId, setFilterAccountId] = useState<string>("all");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [selectedRef, setSelectedRef] = useState<{
    readonly accountId: string;
    readonly issueKey: string;
  } | null>(initialIssue);

  const [detail, setDetail] = useState<FineJiraIssueDetail | null>(null);
  const [detailLoadedKey, setDetailLoadedKey] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [polling, setPolling] = useState(false);
  const [useWorktreeOnStart, setUseWorktreeOnStart] = useState(false);
  const [startingThread, setStartingThread] = useState(false);

  const [commentBody, setCommentBody] = useState("");
  const [submittingComment, setSubmittingComment] = useState(false);

  const [activeTransition, setActiveTransition] = useState<FineJiraTransition | null>(null);
  const [transitionComment, setTransitionComment] = useState("");
  const [transitionFields, setTransitionFields] = useState<Record<string, string>>({});
  const [submittingTransition, setSubmittingTransition] = useState(false);

  const [assigneeQuery, setAssigneeQuery] = useState("");
  const [assignableUsers, setAssignableUsers] = useState<ReadonlyArray<FineJiraUserOption>>([]);
  const [assigning, setAssigning] = useState(false);

  const [attachmentPreviews, setAttachmentPreviews] = useState<Record<string, string>>({});
  const [loadingAttachmentId, setLoadingAttachmentId] = useState<string | null>(null);

  const selectedRefKey = selectedRef ? `${selectedRef.accountId}::${selectedRef.issueKey}` : null;
  const detailLoading =
    selectedRefKey !== null && detailLoadedKey !== selectedRefKey && detailError === null;

  const selectIssueRef = (
    next: { readonly accountId: string; readonly issueKey: string } | null,
  ) => {
    setSelectedRef(next);
    setDetail(null);
    setDetailError(null);
    setDetailLoadedKey(null);
    setActiveTransition(null);
    setTransitionFields({});
    setTransitionComment("");
    setAttachmentPreviews({});
  };

  const loadOverview = async () => {
    if (!prepared) return;
    const outcome = await callJiraOverview(prepared, {});
    if (outcome.ok) {
      setOverview(outcome.value);
      setJiraUnreadCount(outcome.value.unreadCount);
      bumpJiraRefreshVersion();
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fetch Jira accounts, rules, and cached inbox items when opening the workbench.
  useEffect(() => {
    if (!prepared) return;
    let cancelled = false;
    void callJiraOverview(prepared, {}).then((outcome) => {
      if (cancelled || !outcome.ok) return;
      setOverview(outcome.value);
      setJiraUnreadCount(outcome.value.unreadCount);
    });
    return () => {
      cancelled = true;
    };
  }, [prepared]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fetch full Jira issue details whenever the selected issue reference changes.
  useEffect(() => {
    if (!prepared || !selectedRef) return;
    const reqKey = `${selectedRef.accountId}::${selectedRef.issueKey}`;
    let cancelled = false;
    void callJiraIssueDetail(prepared, {
      accountId: selectedRef.accountId,
      issueKey: selectedRef.issueKey,
    }).then((outcome) => {
      if (cancelled) return;
      if (!outcome.ok) {
        setDetail(null);
        setDetailError(outcome.error);
        setDetailLoadedKey(reqKey);
        return;
      }
      setDetail(outcome.value);
      setDetailError(null);
      setDetailLoadedKey(reqKey);
      void callJiraOverview(prepared, {}).then((refreshed) => {
        if (!cancelled && refreshed.ok) {
          setOverview(refreshed.value);
          setJiraUnreadCount(refreshed.value.unreadCount);
          bumpJiraRefreshVersion();
        }
      });
    });
    return () => {
      cancelled = true;
    };
  }, [prepared, selectedRef]);

  const items = overview?.items ?? [];
  const q = searchText.trim().toLowerCase();
  const filteredItems = items.filter((item) => {
    if (filterProjectId !== "all" && item.projectId !== filterProjectId) return false;
    if (filterAccountId !== "all" && item.accountId !== filterAccountId) return false;
    if (unreadOnly && !item.isUnread) return false;
    if (
      q &&
      !item.key.toLowerCase().includes(q) &&
      !item.summary.toLowerCase().includes(q) &&
      !(item.pluginId ?? "").toLowerCase().includes(q)
    ) {
      return false;
    }
    return true;
  });

  const selectedInboxItem: FineJiraInboxItem | null = selectedRef
    ? (items.find(
        (item) => item.accountId === selectedRef.accountId && item.key === selectedRef.issueKey,
      ) ?? null)
    : null;

  const handlePollNow = async () => {
    if (!prepared || polling) return;
    setPolling(true);
    const outcome = await callJiraPollNow(
      prepared,
      filterProjectId !== "all" ? { projectId: filterProjectId as ProjectId } : {},
    );
    setPolling(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Jira refresh failed"),
        description: outcome.error,
      });
      return;
    }
    await loadOverview();
    toastManager.add({
      type: "success",
      title: gt("Jira tasks refreshed"),
    });
  };

  const handleMarkAllRead = async () => {
    if (!prepared) return;
    const outcome = await callJiraMarkRead(prepared, { all: true });
    if (outcome.ok) {
      await loadOverview();
    }
  };

  const handleStartProcessing = async () => {
    if (!prepared || !detail) return;
    const targetProjectId =
      selectedInboxItem?.projectId ??
      (filterProjectId !== "all" ? (filterProjectId as ProjectId) : projects[0]?.id);
    if (!targetProjectId) {
      toastManager.add({
        type: "error",
        title: gt("No project available to start a thread"),
      });
      return;
    }

    setStartingThread(true);
    let startError: unknown = null;
    try {
      const prompt = buildJiraIssueStartPrompt(detail, selectedInboxItem ?? undefined);
      const created = await handleNewThread(scopeProjectRef(environmentId, targetProjectId), {
        envMode: useWorktreeOnStart ? "worktree" : "local",
        prompt,
      });

      if (created) {
        await callJiraLinkThread(prepared, {
          accountId: detail.accountId,
          issueKey: detail.key,
          threadId: created.threadId,
        });
      }

      const matchingRule = overview?.rules.find((r) => r.id === selectedInboxItem?.ruleId);
      const autoTransName = matchingRule?.autoTransitionName?.trim();
      if (autoTransName) {
        const matchedTransition = detail.transitions.find(
          (tr) =>
            tr.name.toLowerCase() === autoTransName.toLowerCase() ||
            tr.toStatus.toLowerCase() === autoTransName.toLowerCase(),
        );
        if (matchedTransition && matchedTransition.fields.every((f) => !f.required)) {
          await callJiraTransitionIssue(prepared, {
            accountId: detail.accountId,
            issueKey: detail.key,
            transitionId: matchedTransition.id,
          });
        }
      }

      await loadOverview();
      closeJiraWorkbench();
      toastManager.add({
        type: "success",
        title: gt("Started thread for Jira task"),
        description: detail.key,
      });
    } catch (error) {
      startError = error;
    }
    setStartingThread(false);
    if (startError !== null) {
      throw startError;
    }
  };

  const handleAddComment = async () => {
    if (!prepared || !detail || !commentBody.trim()) return;
    setSubmittingComment(true);
    const outcome = await callJiraAddComment(prepared, {
      accountId: detail.accountId,
      issueKey: detail.key,
      body: commentBody.trim(),
    });
    setSubmittingComment(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Failed to add comment"),
        description: outcome.error,
      });
      return;
    }
    setCommentBody("");
    const refreshed = await callJiraIssueDetail(prepared, {
      accountId: detail.accountId,
      issueKey: detail.key,
    });
    if (refreshed.ok) setDetail(refreshed.value);
    toastManager.add({ type: "success", title: gt("Comment posted to Jira") });
  };

  const handleSubmitTransition = async () => {
    if (!prepared || !detail || !activeTransition) return;

    const fieldsPayload: Record<string, unknown> = {};
    for (const field of activeTransition.fields) {
      const rawValue = (transitionFields[field.key] ?? "").trim();
      if (field.required && !rawValue && !field.hasDefaultValue) {
        toastManager.add({
          type: "error",
          title: gt("Missing required transition field"),
          description: field.name,
        });
        return;
      }
      if (!rawValue) continue;
      if (field.allowedValues.length > 0) {
        const matched = field.allowedValues.find(
          (opt) => opt.id === rawValue || opt.name === rawValue,
        );
        if (
          field.schemaType === "array" ||
          field.key === "fixVersions" ||
          field.key === "versions"
        ) {
          fieldsPayload[field.key] = [matched ? { id: matched.id } : { name: rawValue }];
        } else {
          fieldsPayload[field.key] = matched ? { id: matched.id } : { name: rawValue };
        }
      } else if (field.schemaType === "user" || field.key === "assignee") {
        fieldsPayload[field.key] = { name: rawValue };
      } else {
        fieldsPayload[field.key] = rawValue;
      }
    }

    setSubmittingTransition(true);
    const outcome = await callJiraTransitionIssue(prepared, {
      accountId: detail.accountId,
      issueKey: detail.key,
      transitionId: activeTransition.id,
      ...(transitionComment.trim() ? { comment: transitionComment.trim() } : {}),
      ...(Object.keys(fieldsPayload).length > 0 ? { fields: fieldsPayload } : {}),
    });
    setSubmittingTransition(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Transition failed"),
        description: outcome.error,
      });
      return;
    }

    setActiveTransition(null);
    setTransitionComment("");
    setTransitionFields({});
    const refreshed = await callJiraIssueDetail(prepared, {
      accountId: detail.accountId,
      issueKey: detail.key,
    });
    if (refreshed.ok) setDetail(refreshed.value);
    await loadOverview();
    toastManager.add({
      type: "success",
      title: gt("Jira task transitioned"),
      description: `${detail.key} → ${activeTransition.toStatus}`,
    });
  };

  const handleSearchAssignable = async (query: string) => {
    setAssigneeQuery(query);
    if (!prepared || !detail) return;
    const outcome = await callJiraAssignableUsers(prepared, {
      accountId: detail.accountId,
      projectKey: detail.projectKey,
      query,
    });
    if (outcome.ok) {
      setAssignableUsers(outcome.value.users);
    }
  };

  const handleAssignUser = async (username: string | null) => {
    if (!prepared || !detail) return;
    setAssigning(true);
    const outcome = await callJiraAssignIssue(prepared, {
      accountId: detail.accountId,
      issueKey: detail.key,
      username,
    });
    setAssigning(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Failed to update assignee"),
        description: outcome.error,
      });
      return;
    }
    setAssignableUsers([]);
    setAssigneeQuery("");
    const refreshed = await callJiraIssueDetail(prepared, {
      accountId: detail.accountId,
      issueKey: detail.key,
    });
    if (refreshed.ok) setDetail(refreshed.value);
    await loadOverview();
    toastManager.add({ type: "success", title: gt("Assignee updated") });
  };

  const handlePreviewAttachment = async (
    attachmentId: string,
    contentUrl: string,
    filename: string,
    mimeType: string,
  ) => {
    if (!prepared || !detail) return;
    setLoadingAttachmentId(attachmentId);
    const outcome = await callJiraAttachmentData(prepared, {
      accountId: detail.accountId,
      contentUrl,
      filename,
      mimeType,
    });
    setLoadingAttachmentId(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Failed to load attachment"),
        description: outcome.error,
      });
      return;
    }
    setAttachmentPreviews((prev) => ({ ...prev, [attachmentId]: outcome.value.dataUrl }));
  };

  const projectNameById = new Map(projects.map((p) => [p.id, p.title]));

  return (
    <Dialog open onOpenChange={(open) => !open && closeJiraWorkbench()}>
      <DialogPopup className="max-w-5xl">
        <DialogHeader>
          <DialogTitle>
            <span className="inline-flex items-center gap-2">
              <BugIcon className="size-5 text-primary" />
              <T>Jira Workflow Center</T>
              {(overview?.unreadCount ?? 0) > 0 ? (
                <Badge size="sm" variant="error">
                  {overview?.unreadCount}
                </Badge>
              ) : null}
            </span>
          </DialogTitle>
          <DialogDescription>
            <T>
              Monitor your configured Jira sites with per-project JQL rules, start AI threads with
              full BUG context, and execute workflow transitions directly.
            </T>
          </DialogDescription>
        </DialogHeader>

        <DialogPanel>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-3">
            <div className="flex flex-wrap gap-1.5">
              <Button
                size="xs"
                variant={tab === "tasks" ? "default" : "outline"}
                onClick={() => setTab("tasks")}
              >
                <BugIcon className="size-3.5" />
                <T>Tasks</T>
                {overview ? ` (${overview.items.length})` : ""}
              </Button>
              <Button
                size="xs"
                variant={tab === "rules" ? "default" : "outline"}
                onClick={() => setTab("rules")}
              >
                <FilterIcon className="size-3.5" />
                <T>Project rules</T>
                {overview ? ` (${overview.rules.length})` : ""}
              </Button>
              <Button
                size="xs"
                variant={tab === "accounts" ? "default" : "outline"}
                onClick={() => setTab("accounts")}
              >
                <KeyRoundIcon className="size-3.5" />
                <T>Jira sites</T>
                {overview ? ` (${overview.accounts.length})` : ""}
              </Button>
            </div>

            {tab === "tasks" ? (
              <div className="flex items-center gap-1.5">
                {(overview?.unreadCount ?? 0) > 0 ? (
                  <Button size="xs" variant="ghost" onClick={() => void handleMarkAllRead()}>
                    <CheckCheckIcon className="size-3.5" />
                    <T>Mark all read</T>
                  </Button>
                ) : null}
                <Button
                  size="xs"
                  variant="outline"
                  disabled={polling || !prepared}
                  onClick={() => void handlePollNow()}
                >
                  <RefreshCwIcon className="size-3.5" />
                  <T>Poll now</T>
                </Button>
              </div>
            ) : null}
          </div>

          {tab === "accounts" ? (
            <FineJiraAccountsTab
              prepared={prepared}
              accounts={overview?.accounts ?? []}
              onMutated={loadOverview}
            />
          ) : tab === "rules" ? (
            <FineJiraRulesTab
              environmentId={environmentId}
              prepared={prepared}
              overview={overview}
              initialProjectId={initialProjectId}
              onMutated={loadOverview}
            />
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="w-44">
                  <Select
                    value={filterProjectId}
                    onValueChange={(value) => setFilterProjectId(value ?? "all")}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder={gt("All projects")} />
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value="all">
                        <T>All projects</T>
                      </SelectItem>
                      {projects.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.title}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>

                <div className="w-48">
                  <Select
                    value={filterAccountId}
                    onValueChange={(value) => setFilterAccountId(value ?? "all")}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder={gt("All Jira sites")} />
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value="all">
                        <T>All Jira sites</T>
                      </SelectItem>
                      {(overview?.accounts ?? []).map((acc) => (
                        <SelectItem key={acc.id} value={acc.id}>
                          {acc.name}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>

                <div className="min-w-44 flex-1">
                  <Input
                    value={searchText}
                    onChange={(e) => setSearchText(e.target.value)}
                    placeholder={gt("Search key, title, or plugin ID...")}
                  />
                </div>

                <Button
                  size="xs"
                  variant={unreadOnly ? "default" : "outline"}
                  onClick={() => setUnreadOnly((prev) => !prev)}
                >
                  <T>Unread only</T>
                </Button>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                <div className="max-h-[58vh] space-y-1.5 overflow-y-auto pr-1 md:col-span-5">
                  {filteredItems.length === 0 ? (
                    <div className="space-y-2 rounded-md border border-dashed border-border/70 p-4 text-center text-xs text-muted-foreground">
                      <div>
                        {(overview?.rules.length ?? 0) === 0 ? (
                          <T>
                            No Jira filter rules configured yet. Configure your Jira credentials and
                            bind a project JQL rule to start polling tasks.
                          </T>
                        ) : (
                          <T>No tasks match the current filters.</T>
                        )}
                      </div>
                      <div className="flex justify-center gap-2">
                        <Button size="xs" variant="outline" onClick={() => setTab("accounts")}>
                          <T>Configure Jira sites</T>
                        </Button>
                        <Button size="xs" onClick={() => setTab("rules")}>
                          <T>Bind project rules</T>
                        </Button>
                      </div>
                    </div>
                  ) : (
                    filteredItems.map((item) => {
                      const active =
                        selectedRef?.accountId === item.accountId &&
                        selectedRef?.issueKey === item.key;
                      return (
                        <button
                          key={`${item.projectId}:${item.accountId}:${item.key}`}
                          type="button"
                          onClick={() =>
                            selectIssueRef({ accountId: item.accountId, issueKey: item.key })
                          }
                          className={`flex w-full flex-col gap-1 rounded-md border p-2.5 text-left transition-colors ${
                            active
                              ? "border-primary/60 bg-primary/5"
                              : "border-border/70 bg-background/60 hover:bg-accent/40"
                          }`}
                        >
                          <div className="flex items-center gap-1.5">
                            {item.isUnread ? (
                              <span className="size-2 shrink-0 rounded-full bg-destructive" />
                            ) : null}
                            <span className="font-mono text-xs font-semibold text-foreground">
                              {item.key}
                            </span>
                            {item.priority ? (
                              <span
                                className={`rounded border px-1.5 py-0 text-3xs leading-4 ${priorityBadgeClass(item.priority)}`}
                              >
                                {item.priority}
                              </span>
                            ) : null}
                            <span className="ml-auto truncate text-3xs text-muted-foreground">
                              {item.status}
                            </span>
                          </div>
                          <div className="line-clamp-2 text-xs text-foreground">{item.summary}</div>
                          <div className="flex flex-wrap items-center gap-1.5 text-3xs text-muted-foreground">
                            <span>{projectNameById.get(item.projectId) ?? item.projectId}</span>
                            <span>·</span>
                            <span>{item.siteHost}</span>
                            {item.linkedThreadIds.length > 0 ? (
                              <Badge size="sm" variant="info">
                                <T>
                                  <Var>{item.linkedThreadIds.length}</Var> thread(s)
                                </T>
                              </Badge>
                            ) : null}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>

                <div className="max-h-[58vh] overflow-y-auto rounded-md border border-border/70 bg-muted/15 p-3 md:col-span-7">
                  {!selectedRef ? (
                    <div className="flex h-full min-h-48 items-center justify-center text-xs text-muted-foreground">
                      <T>
                        Select a Jira task on the left to inspect details, start a thread, or
                        transition status.
                      </T>
                    </div>
                  ) : detailLoading ? (
                    <div className="flex h-full min-h-48 items-center justify-center text-xs text-muted-foreground">
                      <T>Loading Jira issue details...</T>
                    </div>
                  ) : detailError ? (
                    <div className="space-y-2 p-2 text-xs text-destructive">
                      <div>{detailError}</div>
                      <Button size="xs" variant="outline" onClick={() => setTab("accounts")}>
                        <T>Check Jira connection</T>
                      </Button>
                    </div>
                  ) : detail ? (
                    <div className="space-y-4">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs font-semibold">{detail.key}</span>
                          <Badge size="sm" variant="secondary">
                            {detail.status}
                          </Badge>
                          {detail.priority ? (
                            <span
                              className={`rounded border px-1.5 py-0 text-2xs leading-5 ${priorityBadgeClass(detail.priority)}`}
                            >
                              {detail.priority}
                            </span>
                          ) : null}
                          <a
                            href={detail.url}
                            target="_blank"
                            rel="noreferrer"
                            className="ml-auto inline-flex items-center gap-1 text-xs text-primary hover:underline"
                          >
                            <ExternalLinkIcon className="size-3" />
                            <T>Open in Jira</T>
                          </a>
                        </div>
                        <div className="text-sm font-semibold text-foreground">
                          {detail.summary}
                        </div>
                        <div className="flex flex-wrap gap-x-3 gap-y-1 text-2xs text-muted-foreground">
                          <span>
                            <T>Assignee</T>: {detail.assignee ?? gt("Unassigned")}
                          </span>
                          <span>
                            <T>Reporter</T>: {detail.reporter ?? "-"}
                          </span>
                          {detail.pluginId ? (
                            <span className="font-mono">
                              <T>Plugin ID</T>: {detail.pluginId}
                            </span>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 bg-background/70 p-2.5">
                        <div className="flex items-center gap-3">
                          <Button
                            size="xs"
                            disabled={startingThread}
                            onClick={() => void handleStartProcessing()}
                          >
                            <PlayCircleIcon className="size-3.5" />
                            <T>Start thread</T>
                          </Button>
                          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            <input
                              type="checkbox"
                              checked={useWorktreeOnStart}
                              onChange={(e) => setUseWorktreeOnStart(e.target.checked)}
                            />
                            <T>New worktree</T>
                          </label>
                        </div>

                        {detail.linkedThreadIds.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-1">
                            {detail.linkedThreadIds.map((threadId, idx) => (
                              <Button
                                key={threadId}
                                size="xs"
                                variant="outline"
                                onClick={() => {
                                  closeJiraWorkbench();
                                  void navigate({
                                    to: "/$environmentId/$threadId",
                                    params: { environmentId, threadId },
                                  });
                                }}
                              >
                                <T>
                                  Thread #<Var>{idx + 1}</Var>
                                </T>
                              </Button>
                            ))}
                          </div>
                        ) : null}
                      </div>

                      {detail.transitions.length > 0 ? (
                        <div className="space-y-2">
                          <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                            <ArrowRightLeftIcon className="size-3.5" />
                            <T>Workflow transitions</T>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {detail.transitions.map((tr) => (
                              <Button
                                key={tr.id}
                                size="xs"
                                variant={activeTransition?.id === tr.id ? "default" : "outline"}
                                onClick={() => {
                                  setActiveTransition((prev) => (prev?.id === tr.id ? null : tr));
                                  setTransitionFields({});
                                  setTransitionComment("");
                                }}
                              >
                                {tr.name}
                                {tr.toStatus !== tr.name ? ` → ${tr.toStatus}` : ""}
                              </Button>
                            ))}
                          </div>

                          {activeTransition ? (
                            <div className="space-y-2.5 rounded-md border border-primary/40 bg-background/80 p-3">
                              <div className="text-xs font-medium">
                                <T>
                                  Transition to <Var>{activeTransition.toStatus}</Var>
                                </T>
                              </div>
                              {activeTransition.fields.map((field) => (
                                <div key={field.key} className="grid gap-1">
                                  <Label>
                                    {field.name}
                                    {field.required ? " *" : ""}
                                  </Label>
                                  {field.allowedValues.length > 0 ? (
                                    <Select
                                      value={transitionFields[field.key] ?? ""}
                                      onValueChange={(value) =>
                                        setTransitionFields((prev) => ({
                                          ...prev,
                                          [field.key]: value ?? "",
                                        }))
                                      }
                                    >
                                      <SelectTrigger>
                                        <SelectValue placeholder={gt("Select value")} />
                                      </SelectTrigger>
                                      <SelectPopup>
                                        {field.allowedValues.map((opt) => (
                                          <SelectItem key={opt.id} value={opt.id}>
                                            {opt.name}
                                          </SelectItem>
                                        ))}
                                      </SelectPopup>
                                    </Select>
                                  ) : (
                                    <Input
                                      value={transitionFields[field.key] ?? ""}
                                      onChange={(e) =>
                                        setTransitionFields((prev) => ({
                                          ...prev,
                                          [field.key]: e.target.value,
                                        }))
                                      }
                                      placeholder={
                                        field.schemaType === "user"
                                          ? gt("Jira username")
                                          : field.name
                                      }
                                    />
                                  )}
                                </div>
                              ))}
                              <div className="grid gap-1">
                                <Label>
                                  <T>Transition comment (optional)</T>
                                </Label>
                                <Textarea
                                  rows={2}
                                  value={transitionComment}
                                  onChange={(e) => setTransitionComment(e.target.value)}
                                  placeholder={gt("Describe the fix, root cause, or test notes...")}
                                />
                              </div>
                              <div className="flex justify-end gap-1.5">
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  onClick={() => setActiveTransition(null)}
                                >
                                  <T>Cancel</T>
                                </Button>
                                <Button
                                  size="xs"
                                  disabled={submittingTransition}
                                  onClick={() => void handleSubmitTransition()}
                                >
                                  <T>Confirm transition</T>
                                </Button>
                              </div>
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      <div className="space-y-1.5">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                          <UserRoundCheckIcon className="size-3.5" />
                          <T>Reassign</T>
                        </div>
                        <div className="flex gap-1.5">
                          <Input
                            value={assigneeQuery}
                            onChange={(e) => void handleSearchAssignable(e.target.value)}
                            placeholder={gt("Search assignable user by name or username...")}
                          />
                        </div>
                        {assignableUsers.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {assignableUsers.slice(0, 8).map((u) => (
                              <Button
                                key={u.username}
                                size="xs"
                                variant="secondary"
                                disabled={assigning}
                                onClick={() => void handleAssignUser(u.username)}
                              >
                                {u.displayName} ({u.username})
                              </Button>
                            ))}
                          </div>
                        ) : null}
                      </div>

                      {detail.customFields.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {detail.customFields.slice(0, 8).map((cf) => (
                            <Badge key={cf.key} size="sm" variant="outline">
                              {cf.name}: {cf.value}
                            </Badge>
                          ))}
                        </div>
                      ) : null}

                      {detail.descriptionMarkdown ? (
                        <div className="space-y-1">
                          <div className="text-xs font-medium text-muted-foreground">
                            <T>Description</T>
                          </div>
                          <pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded-md border border-border/60 bg-background/70 p-2.5 font-sans text-xs leading-relaxed text-foreground">
                            {detail.descriptionMarkdown}
                          </pre>
                        </div>
                      ) : null}

                      {detail.attachments.length > 0 ? (
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                            <ImageIcon className="size-3.5" />
                            <T>
                              Attachments (<Var>{detail.attachments.length}</Var>)
                            </T>
                          </div>
                          <div className="space-y-2">
                            {detail.attachments.map((att) => (
                              <div
                                key={att.id}
                                className="rounded-md border border-border/60 bg-background/70 p-2 text-xs"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="truncate font-mono text-2xs">
                                    {att.filename}
                                  </span>
                                  {att.isImage && !attachmentPreviews[att.id] ? (
                                    <Button
                                      size="xs"
                                      variant="outline"
                                      disabled={loadingAttachmentId === att.id}
                                      onClick={() =>
                                        void handlePreviewAttachment(
                                          att.id,
                                          att.contentUrl,
                                          att.filename,
                                          att.mimeType,
                                        )
                                      }
                                    >
                                      <T>Preview image</T>
                                    </Button>
                                  ) : null}
                                </div>
                                {attachmentPreviews[att.id] ? (
                                  <img
                                    src={attachmentPreviews[att.id]}
                                    alt={att.filename}
                                    className="mt-2 max-h-64 rounded border border-border/60 object-contain"
                                  />
                                ) : null}
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : null}

                      <div className="space-y-2">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                          <MessageSquarePlusIcon className="size-3.5" />
                          <T>
                            Comments (<Var>{detail.comments.length}</Var>)
                          </T>
                        </div>
                        {detail.comments.length > 0 ? (
                          <div className="space-y-2">
                            {detail.comments.map((comment) => (
                              <div
                                key={comment.id}
                                className="rounded-md border border-border/60 bg-background/70 p-2.5 text-xs"
                              >
                                <div className="mb-1 flex items-center justify-between text-2xs text-muted-foreground">
                                  <span className="font-medium text-foreground">
                                    {comment.author ?? gt("Unknown")}
                                  </span>
                                  <span>{comment.created.slice(0, 16).replace("T", " ")}</span>
                                </div>
                                <div className="whitespace-pre-wrap text-foreground/90">
                                  {comment.bodyMarkdown}
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : null}
                        <div className="space-y-1.5">
                          <Textarea
                            rows={2}
                            value={commentBody}
                            onChange={(e) => setCommentBody(e.target.value)}
                            placeholder={gt("Write a comment to post on Jira...")}
                          />
                          <div className="flex justify-end">
                            <Button
                              size="xs"
                              disabled={submittingComment || !commentBody.trim()}
                              onClick={() => void handleAddComment()}
                            >
                              <T>Add comment</T>
                            </Button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
