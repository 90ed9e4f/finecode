import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentId,
  FineJiraBugRound,
  FineJiraInboxItem,
  FineJiraIssueDetail,
  FineJiraOverviewResult,
  FineJiraRoundStepId,
  FineJiraRoundStepStatus,
  FineJiraTransition,
  FineJiraUserOption,
  ProjectId,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  AlertTriangleIcon,
  CheckCheckIcon,
  CheckIcon,
  ChevronLeftIcon,
  ClockIcon,
  ExternalLinkIcon,
  Link2Icon,
  MessageSquareTextIcon,
  MinusIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SettingsIcon,
  Unlink2Icon,
  UploadIcon,
  XCircleIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { type ComposerThreadTarget, useComposerDraftStore } from "~/composerDraftStore";
import { useHandleNewThread } from "~/hooks/useHandleNewThread";
import { newMessageId } from "~/lib/utils";
import { threadEnvironment } from "~/state/threads";
import { readThreadShell, useProjects } from "~/state/entities";
import { usePreparedConnection } from "~/state/session";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import {
  bumpJiraRefreshVersion,
  consumeJiraCreateFromChatRequest,
  type JiraWorkbenchTab,
  setFeatureUnreadCount,
  setJiraThreadBindings,
  setJiraUnreadCount,
  subscribeJiraRefresh,
  useJiraPanelFocusRequest,
  useThreadJiraBinding,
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
  callJiraRunDailyWorklog,
  callJiraStartRound,
  callJiraTransitionIssue,
  callJiraUnbindThread,
  callJiraUpdateRound,
  callJiraUploadAttachments,
} from "./finecodeClient";
import { FineFeatureConfigTab, FineJiraAccountsTab, FineJiraRulesTab } from "./FineJiraConfigTabs";
import { FineJiraCreateIssueDrawer } from "./FineJiraCreateIssueDrawer";
import {
  buildChatSummarizeAndCreateFeatureTaskPrompt,
  buildJiraFeatureAdoptPrompt,
  buildJiraIssueStartPrompt,
  buildJiraRoundThreadTitle,
  classifyJiraQueueBucket,
  countCompletedRoundSteps,
  formatWorklogHoursCompact,
  getJiraRoundStepIds,
  getLatestJiraRound,
  isJiraIssueReopened,
  type JiraQueueBucket,
  resolveJiraWorkflowKind,
  stripJiraInlineAttachmentTokens,
} from "./fineJiraHelpers";

export interface FineJiraRightPanelProps {
  readonly mode?: "bug" | "feature";
  readonly environmentId: EnvironmentId;
  readonly activeProjectId: ProjectId | null;
  readonly threadRef: ScopedThreadRef;
  readonly composerDraftTarget: ComposerThreadTarget;
}

const STEP_LABELS = {
  worktree: msg("Create worktree & thread"),
  reproduce: msg("Reproduce & triage"),
  fix: msg("Fix & test"),
  feature_design: msg("Feature design doc"),
  dev_doc: msg("Technical dev doc"),
  implement: msg("Implement & self-review"),
  verify: msg("Build, deploy & live verify"),
  report: msg("Upload screenshots & comment"),
  user_doc: msg("User doc & proof"),
  scan: msg("OpenCodeReview scan"),
  confirm_merge: msg("Confirm push to feature"),
  check_release: msg("Check local release"),
  check_feature: msg("Check local feature"),
  merge_push: msg("Merge & push branch"),
  transition: msg("Transition Jira status"),
  cleanup: msg("Clean worktree & archive"),
} as const satisfies Record<FineJiraRoundStepId, string>;

const STEP_SHORT_LABELS = {
  worktree: msg("Worktree"),
  reproduce: msg("Reproduce"),
  fix: msg("Fixing"),
  feature_design: msg("Design doc"),
  dev_doc: msg("Dev doc"),
  implement: msg("Coding"),
  verify: msg("Live verify"),
  report: msg("Upload proof"),
  user_doc: msg("Usage doc"),
  scan: msg("OpenCodeReview"),
  confirm_merge: msg("Confirm push"),
  check_release: msg("Check release"),
  check_feature: msg("Check feature"),
  merge_push: msg("Merge & push"),
  transition: msg("Transition"),
  cleanup: msg("Cleanup"),
} as const satisfies Record<FineJiraRoundStepId, string>;

const QUEUE_GROUP_LABELS = {
  attention: msg("Needs attention"),
  new_or_bounce: msg("Reopened / New"),
  running: msg("In progress"),
  waiting_qa: msg("Waiting QA"),
} as const satisfies Record<JiraQueueBucket, string>;

function renderStepIcon(status: FineJiraRoundStepStatus) {
  switch (status) {
    case "done":
    case "skipped":
      return <CheckIcon className="size-3.5 shrink-0 text-success-foreground" />;
    case "running":
      return <PlayIcon className="size-3.5 shrink-0 text-primary" />;
    case "paused":
      return <PauseIcon className="size-3.5 shrink-0 text-warning-foreground" />;
    case "failed":
      return <XIcon className="size-3.5 shrink-0 text-destructive-foreground" />;
    default:
      return <MinusIcon className="size-3.5 shrink-0 text-muted-foreground/50" />;
  }
}

function dirtyFlagLabel(status: "staged" | "unstaged" | "untracked"): string {
  if (status === "staged") return "S";
  if (status === "unstaged") return "M";
  return "?";
}

function dirtyFlagTone(status: "staged" | "unstaged" | "untracked"): string {
  if (status === "staged") return "text-success-foreground";
  if (status === "unstaged") return "text-warning-foreground";
  return "text-destructive-foreground";
}

function shortWorktreeName(worktreePath: string | null): string | null {
  if (!worktreePath) return null;
  const trimmed = worktreePath.replace(/\/+$/u, "");
  const parts = trimmed.split(/[/\\]/);
  return parts[parts.length - 1] || trimmed;
}

function syncJiraUnreadBadges(data: FineJiraOverviewResult) {
  let bugUnread = 0;
  let featureUnread = 0;
  for (const item of data.items) {
    if (!item.isUnread) continue;
    const kind = resolveJiraWorkflowKind({ item, round: getLatestJiraRound(item.rounds) });
    if (kind === "feature") featureUnread += 1;
    else bugUnread += 1;
  }
  setJiraUnreadCount(bugUnread);
  setFeatureUnreadCount(featureUnread + (data.worklog?.pendingDraft ? 1 : 0));
  setJiraThreadBindings(data.threadBindings ?? []);
}

export function FineJiraRightPanel({
  mode = "bug",
  environmentId,
  activeProjectId,
  threadRef,
  composerDraftTarget,
}: FineJiraRightPanelProps) {
  const isFeatureMode = mode === "feature";
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const projects = useProjects().filter((p) => p.environmentId === environmentId && !p.archivedAt);
  const { handleNewThread } = useHandleNewThread();
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const focusRequest = useJiraPanelFocusRequest();
  const currentThreadBinding = useThreadJiraBinding(threadRef?.threadId ?? null);
  const matchingFocusRequest = focusRequest && focusRequest.mode === mode ? focusRequest : null;
  const [bindingCurrentThread, setBindingCurrentThread] = useState(false);

  const [tab, setTab] = useState<JiraWorkbenchTab>(matchingFocusRequest?.tab ?? "tasks");
  const [overview, setOverview] = useState<FineJiraOverviewResult | null>(null);
  const [overviewSettled, setOverviewSettled] = useState(false);
  const [filterProjectId, setFilterProjectId] = useState<string>(
    matchingFocusRequest?.projectId ?? activeProjectId ?? "all",
  );
  const [searchText, setSearchText] = useState("");
  const [selectedRef, setSelectedRef] = useState<{
    readonly accountId: string;
    readonly issueKey: string;
  } | null>(matchingFocusRequest?.selectedIssue ?? null);
  const [appliedFocusId, setAppliedFocusId] = useState<number>(
    matchingFocusRequest?.requestId ?? 0,
  );

  const [detail, setDetail] = useState<FineJiraIssueDetail | null>(null);
  const [detailLoadedKey, setDetailLoadedKey] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailSubtab, setDetailSubtab] = useState<"pipeline" | "issue">("pipeline");
  const [selectedRoundNumber, setSelectedRoundNumber] = useState<number | null>(null);
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const [baseBranch, setBaseBranch] = useState(isFeatureMode ? "feature" : "release");
  const [polling, setPolling] = useState(false);
  const [startingRound, setStartingRound] = useState(false);
  const [sendingGateAction, setSendingGateAction] = useState(false);
  const [rewindingStepId, setRewindingStepId] = useState<FineJiraRoundStepId | null>(null);
  const [creatingIssue, setCreatingIssue] = useState(false);
  const [retryingWorklogDraft, setRetryingWorklogDraft] = useState(false);

  const [commentBody, setCommentBody] = useState("");
  const [submittingComment, setSubmittingComment] = useState(false);

  const [showTransitionBox, setShowTransitionBox] = useState(false);
  const [activeTransition, setActiveTransition] = useState<FineJiraTransition | null>(null);
  const [transitionComment, setTransitionComment] = useState("");
  const [transitionFields, setTransitionFields] = useState<Record<string, string>>({});
  const [submittingTransition, setSubmittingTransition] = useState(false);

  const [showReassignBox, setShowReassignBox] = useState(false);
  const [assigneeQuery, setAssigneeQuery] = useState("");
  const [assignableUsers, setAssignableUsers] = useState<ReadonlyArray<FineJiraUserOption>>([]);
  const [assigning, setAssigning] = useState(false);

  const [showUploadBox, setShowUploadBox] = useState(false);
  const [uploadPathsText, setUploadPathsText] = useState("");
  const [uploadingFiles, setUploadingFiles] = useState(false);

  const [attachmentPreviews, setAttachmentPreviews] = useState<Record<string, string>>({});
  const [loadingAttachmentId, setLoadingAttachmentId] = useState<string | null>(null);

  if (matchingFocusRequest !== null && matchingFocusRequest.requestId !== appliedFocusId) {
    setAppliedFocusId(matchingFocusRequest.requestId);
    setTab(matchingFocusRequest.tab);
    setCreatingIssue(false);
    if (matchingFocusRequest.projectId) {
      setFilterProjectId(matchingFocusRequest.projectId);
    }
    if (matchingFocusRequest.selectedIssue) {
      setSelectedRef(matchingFocusRequest.selectedIssue);
      setDetail(null);
      setDetailError(null);
      setDetailLoadedKey(null);
      setDetailSubtab("pipeline");
      setSelectedRoundNumber(null);
      setExpandedSteps({});
      setShowTransitionBox(false);
      setShowReassignBox(false);
      setShowUploadBox(false);
      setActiveTransition(null);
      setTransitionFields({});
      setTransitionComment("");
      setAttachmentPreviews({});
    }
  }

  const selectedRefKey = selectedRef ? `${selectedRef.accountId}::${selectedRef.issueKey}` : null;
  const detailLoading =
    selectedRefKey !== null && detailLoadedKey !== selectedRefKey && detailError === null;

  const selectIssueRef = (
    next: { readonly accountId: string; readonly issueKey: string } | null,
  ) => {
    setSelectedRef(next);
    setCreatingIssue(false);
    setDetail(null);
    setDetailError(null);
    setDetailLoadedKey(null);
    setDetailSubtab("pipeline");
    setSelectedRoundNumber(null);
    setExpandedSteps({});
    setShowTransitionBox(false);
    setShowReassignBox(false);
    setShowUploadBox(false);
    setActiveTransition(null);
    setTransitionFields({});
    setTransitionComment("");
    setAttachmentPreviews({});
    if (next) {
      const matchedItem = overview?.items.find(
        (item) => item.accountId === next.accountId && item.key === next.issueKey,
      );
      const kind = resolveJiraWorkflowKind({
        item: matchedItem,
        accountId: next.accountId,
        round: getLatestJiraRound(matchedItem?.rounds),
      });
      setBaseBranch(kind === "feature" ? "feature" : "release");
    }
  };

  const loadOverview = async () => {
    if (!prepared) return;
    const outcome = await callJiraOverview(prepared, {});
    if (outcome.ok) {
      setOverview(outcome.value);
      syncJiraUnreadBadges(outcome.value);
      bumpJiraRefreshVersion();
    }
  };

  const reloadDetail = async (accountId: string, issueKey: string) => {
    if (!prepared) return;
    const refreshed = await callJiraIssueDetail(prepared, { accountId, issueKey });
    if (refreshed.ok) {
      setDetail(refreshed.value);
      setDetailError(null);
      setDetailLoadedKey(`${accountId}::${issueKey}`);
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep right-panel Jira overview and pipeline steps in sync with server state updated by agents.
  useEffect(() => {
    if (!prepared) return;
    let cancelled = false;
    const fetchNow = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void callJiraOverview(prepared, {}).then((outcome) => {
        if (cancelled) return;
        setOverviewSettled(true);
        if (!outcome.ok) return;
        setOverview(outcome.value);
        syncJiraUnreadBadges(outcome.value);
      });
    };
    fetchNow();
    const timer = window.setInterval(fetchNow, 4_000);
    const unsubscribe = subscribeJiraRefresh(fetchNow);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      unsubscribe();
    };
  }, [prepared]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fetch full Jira issue details whenever the selected issue changes.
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
          syncJiraUnreadBadges(refreshed.value);
          bumpJiraRefreshVersion();
        }
      });
    });
    return () => {
      cancelled = true;
    };
  }, [prepared, selectedRef]);

  const items = (overview?.items ?? []).filter((item) => {
    const kind = resolveJiraWorkflowKind({ item, round: getLatestJiraRound(item.rounds) });
    return kind === mode;
  });
  const modeUnreadCount = items.filter((item) => item.isUnread).length;
  const q = searchText.trim().toLowerCase();
  const filteredItems = items.filter((item) => {
    if (filterProjectId !== "all" && item.projectId !== filterProjectId) return false;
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

  const bucketedItems: Record<JiraQueueBucket, FineJiraInboxItem[]> = {
    attention: [],
    new_or_bounce: [],
    running: [],
    waiting_qa: [],
  };
  for (const item of filteredItems) {
    bucketedItems[classifyJiraQueueBucket(item)].push(item);
  }

  const selectedInboxItem: FineJiraInboxItem | null = selectedRef
    ? (items.find(
        (item) => item.accountId === selectedRef.accountId && item.key === selectedRef.issueKey,
      ) ?? null)
    : null;

  const detailRounds = detail?.rounds ?? [];
  const inboxRounds = selectedInboxItem?.rounds ?? [];
  const latestDetailUpdated = getLatestJiraRound(detailRounds)?.updatedAt ?? "";
  const latestInboxUpdated = getLatestJiraRound(inboxRounds)?.updatedAt ?? "";
  const rounds: ReadonlyArray<FineJiraBugRound> =
    inboxRounds.length > 0 && latestInboxUpdated >= latestDetailUpdated
      ? inboxRounds
      : detailRounds.length > 0
        ? detailRounds
        : inboxRounds;
  const latestRound = getLatestJiraRound(rounds);
  const displayedRound =
    selectedRoundNumber !== null
      ? (rounds.find((r) => r.roundNumber === selectedRoundNumber) ?? latestRound)
      : latestRound;
  const viewingHistoricalRound =
    displayedRound !== null &&
    latestRound !== null &&
    displayedRound.roundNumber !== latestRound.roundNumber;
  const issueReopened =
    selectedInboxItem !== null
      ? isJiraIssueReopened(selectedInboxItem)
      : latestRound !== null &&
        (latestRound.status === "archived" || latestRound.status === "completed");
  const nextRoundNumber = rounds.length + 1;
  const isConfigTab = tab === "rules" || tab === "accounts";

  const navigateToThread = (targetThreadId: ThreadId) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId, threadId: targetThreadId },
    });
  };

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
    if (selectedRef) {
      await reloadDetail(selectedRef.accountId, selectedRef.issueKey);
    }
    toastManager.add({ type: "success", title: gt("Jira tasks refreshed") });
  };

  const handleMarkAllRead = async () => {
    if (!prepared) return;
    const outcome = await callJiraMarkRead(prepared, { all: true });
    if (outcome.ok) {
      await loadOverview();
    }
  };

  const activeWorkflowKind = resolveJiraWorkflowKind({
    round: displayedRound,
    item: selectedInboxItem,
    accountId: detail?.accountId ?? selectedRef?.accountId,
  });
  const activeStepIds = getJiraRoundStepIds(activeWorkflowKind);
  const activeDocDir = displayedRound?.docDir ?? selectedInboxItem?.docDir ?? "docs/features";

  const activeFeatureProjectId =
    (filterProjectId !== "all" ? (filterProjectId as ProjectId) : activeProjectId) ??
    projects[0]?.id ??
    null;
  const activeFeatureProfile =
    (overview?.featureProfiles ?? []).find((p) => p.projectId === activeFeatureProjectId) ?? null;

  const handleRequestChatSummarizeAndCreate = () => {
    const prompt = buildChatSummarizeAndCreateFeatureTaskPrompt(activeFeatureProfile);
    useComposerDraftStore.getState().setPrompt(composerDraftTarget, prompt);
    setCreatingIssue(false);
    toastManager.add({
      type: "success",
      title: gt("Task summary prompt ready in chat"),
      description: gt("Press Enter to let the current agent summarize and create the Jira task."),
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Insert chat-driven task summary prompt into composer once when triggered from thread menu or command palette.
  useEffect(() => {
    if (!isFeatureMode || !matchingFocusRequest?.openCreateFromChat) {
      return;
    }
    if (
      matchingFocusRequest.sourceThreadRef &&
      (matchingFocusRequest.sourceThreadRef.threadId !== threadRef.threadId ||
        matchingFocusRequest.sourceThreadRef.environmentId !== threadRef.environmentId)
    ) {
      return;
    }
    if (prepared !== null && !overviewSettled) {
      return;
    }
    if (!consumeJiraCreateFromChatRequest(matchingFocusRequest.requestId)) {
      return;
    }
    const targetProjectId = matchingFocusRequest.projectId ?? activeFeatureProjectId;
    const profile =
      (overview?.featureProfiles ?? []).find((p) => p.projectId === targetProjectId) ?? null;
    const prompt = buildChatSummarizeAndCreateFeatureTaskPrompt(profile);
    useComposerDraftStore.getState().setPrompt(composerDraftTarget, prompt);
    toastManager.add({
      type: "success",
      title: gt("Task summary prompt ready in chat"),
      description: gt("Press Enter to let the current agent summarize and create the Jira task."),
    });
  }, [
    isFeatureMode,
    matchingFocusRequest,
    threadRef.threadId,
    threadRef.environmentId,
    prepared,
    overviewSettled,
    activeFeatureProjectId,
    overview,
    composerDraftTarget,
    gt,
  ]);

  const handleInsertIntoCurrentChat = async () => {
    if (!prepared || !detail) return;
    const cleanBranch =
      baseBranch.trim() || (activeWorkflowKind === "feature" ? "feature" : "release");
    const currentThread = readThreadShell(threadRef);
    const prompt =
      activeWorkflowKind === "feature"
        ? buildJiraFeatureAdoptPrompt(detail, {
            roundNumber: nextRoundNumber,
            baseBranch: cleanBranch,
            docDir: activeDocDir,
          })
        : buildJiraIssueStartPrompt(detail, selectedInboxItem ?? undefined, {
            roundNumber: nextRoundNumber,
            baseBranch: cleanBranch,
            isReopened: issueReopened,
            workflowKind: activeWorkflowKind,
            docDir: activeDocDir,
          });
    useComposerDraftStore.getState().setPrompt(composerDraftTarget, prompt);
    if (activeWorkflowKind === "feature") {
      const threadTitle =
        currentThread?.title?.trim() ||
        buildJiraRoundThreadTitle(detail.key, detail.summary, false);
      await callJiraStartRound(prepared, {
        accountId: detail.accountId,
        issueKey: detail.key,
        workflowKind: "feature",
        baseBranch: cleanBranch,
        docDir: activeDocDir,
        trigger: issueReopened ? "reopened" : "new",
        threadId: threadRef.threadId,
        threadTitle,
        ...(currentThread?.worktreePath ? { worktreePath: currentThread.worktreePath } : {}),
      });
    } else {
      await callJiraLinkThread(prepared, {
        accountId: detail.accountId,
        issueKey: detail.key,
        threadId: threadRef.threadId,
      });
    }
    await reloadDetail(detail.accountId, detail.key);
    await loadOverview();
    toastManager.add({
      type: "success",
      title:
        activeWorkflowKind === "feature"
          ? gt("Adopted {key} in current chat", { key: detail.key })
          : gt("Inserted Jira BUG context into composer"),
      description:
        activeWorkflowKind === "feature"
          ? gt("Press Enter in composer to let the agent continue the remaining workflow steps.")
          : detail.key,
    });
  };

  const handleStartRound = async () => {
    if (!prepared || !detail || startingRound) return;
    const targetProjectId =
      selectedInboxItem?.projectId ??
      (filterProjectId !== "all" ? (filterProjectId as ProjectId) : activeProjectId) ??
      projects[0]?.id;
    if (!targetProjectId) {
      toastManager.add({
        type: "error",
        title: gt("No project available to start a thread"),
      });
      return;
    }

    setStartingRound(true);
    const cleanBranch =
      baseBranch.trim() || (activeWorkflowKind === "feature" ? "feature" : "release");
    const prompt = buildJiraIssueStartPrompt(detail, selectedInboxItem ?? undefined, {
      roundNumber: nextRoundNumber,
      baseBranch: cleanBranch,
      isReopened: issueReopened,
      workflowKind: activeWorkflowKind,
      docDir: activeDocDir,
    });
    const threadTitle = buildJiraRoundThreadTitle(detail.key, detail.summary, issueReopened);
    const created = await handleNewThread(scopeProjectRef(environmentId, targetProjectId), {
      envMode: "worktree",
      branch: cleanBranch,
      startFromOrigin: true,
      prompt,
    });
    const started = await callJiraStartRound(prepared, {
      accountId: detail.accountId,
      issueKey: detail.key,
      workflowKind: activeWorkflowKind,
      baseBranch: cleanBranch,
      ...(activeWorkflowKind === "feature" ? { docDir: activeDocDir } : {}),
      trigger: issueReopened ? "reopened" : "new",
      ...(created ? { threadId: created.threadId } : {}),
      threadTitle,
    });
    setStartingRound(false);
    if (!started.ok) {
      toastManager.add({
        type: "error",
        title: gt("Failed to start round"),
        description: started.error,
      });
      return;
    }
    setSelectedRoundNumber(started.value.roundNumber);
    await reloadDetail(detail.accountId, detail.key);
    await loadOverview();
    toastManager.add({
      type: "success",
      title: gt("Started round {round}", { round: started.value.roundNumber }),
      description: detail.key,
    });
  };

  const handleGateDecision = async (
    round: FineJiraBugRound,
    action:
      | "stash_continue"
      | "recheck"
      | "keep_paused"
      | "retry_step"
      | "confirm_merge_push"
      | "keep_experiment",
  ) => {
    if (!prepared || !detail || sendingGateAction) return;
    if (action === "keep_paused") {
      toastManager.add({ type: "info", title: gt("Kept paused, workspace untouched") });
      return;
    }

    const instructionMap: Record<
      "stash_continue" | "recheck" | "retry_step" | "confirm_merge_push" | "keep_experiment",
      string
    > = {
      stash_continue: `用户已决定：对本地 ${round.baseBranch} 工作区执行 git stash -u 保留现场，确认干净后继续合并、拉取远程并推送 ${round.baseBranch}，然后流转 Jira 并更新 fine_jira_round_update。`,
      recheck: `用户已手动处理本地 ${round.baseBranch} 工作区，请重新检查 git status；确认干净后继续合并推送并流转 Jira，并更新 fine_jira_round_update。`,
      confirm_merge_push: `用户已确认合入并推送到 ${round.baseBranch} 分支：请先将 confirm_merge 标为 done，再检查本地 ${round.baseBranch} 工作区是否干净（若脏则挂起 dirty_feature）；干净后先合并本地 ${round.baseBranch}，再拉取合并远程 ${round.baseBranch} 并推送，最后流转 Jira、清理 worktree 并归档。`,
      keep_experiment: `用户决定将其保留为实验分支，暂不推送到 ${round.baseBranch} 主线：请把当前实验分支名评论到 Jira 任务里，按需流转状态，通过 fine_jira_round_update 记录 experimentBranch、将 confirm_merge 标为 done、check_feature/merge_push 标为 skipped 并归档（停止后续自动工时登记）。`,
      retry_step: `请从上次失败的步骤（${round.gate?.stepId ?? round.currentStep ?? "transition"}）继续重试完成收尾，并更新 fine_jira_round_update。`,
    };
    const instruction = instructionMap[action];

    setSendingGateAction(true);
    await callJiraUpdateRound(prepared, {
      accountId: detail.accountId,
      issueKey: detail.key,
      roundNumber: round.roundNumber,
      status: "running",
      clearGate: true,
    });

    if (round.threadId) {
      const targetShell = readThreadShell(scopeThreadRef(environmentId, round.threadId));
      const dispatch = await startTurn({
        environmentId,
        input: {
          threadId: round.threadId,
          message: {
            messageId: newMessageId(),
            role: "user",
            text: instruction,
            attachments: [],
          },
          runtimeMode: targetShell?.runtimeMode ?? "full-access",
          interactionMode: targetShell?.interactionMode ?? "default",
          dispatchMode: "queue",
          createdAt: new Date().toISOString(),
        },
      });
      setSendingGateAction(false);
      await reloadDetail(detail.accountId, detail.key);
      await loadOverview();
      if (dispatch._tag === "Failure") {
        useComposerDraftStore.getState().setPrompt(composerDraftTarget, instruction);
        toastManager.add({
          type: "info",
          title: gt("Inserted resume instruction into composer"),
        });
        return;
      }
      toastManager.add({ type: "success", title: gt("Sent decision to round thread") });
      return;
    }

    setSendingGateAction(false);
    useComposerDraftStore.getState().setPrompt(composerDraftTarget, instruction);
    await reloadDetail(detail.accountId, detail.key);
    await loadOverview();
    toastManager.add({ type: "info", title: gt("Inserted resume instruction into composer") });
  };

  const handleToggleBindCurrentThread = async () => {
    if (!prepared || !detail || !threadRef || bindingCurrentThread) return;
    const isBoundHere =
      currentThreadBinding?.accountId === detail.accountId &&
      currentThreadBinding.issueKey === detail.key;
    setBindingCurrentThread(true);
    const outcome = isBoundHere
      ? await callJiraUnbindThread(prepared, { threadId: threadRef.threadId })
      : await callJiraLinkThread(prepared, {
          accountId: detail.accountId,
          issueKey: detail.key,
          threadId: threadRef.threadId,
        });
    setBindingCurrentThread(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: isBoundHere ? gt("Failed to unbind Jira task") : gt("Failed to bind Jira task"),
        description: outcome.error,
      });
      return;
    }
    bumpJiraRefreshVersion();
    await loadOverview();
    toastManager.add({
      type: "success",
      title: isBoundHere ? gt("Jira task unbound") : gt("Jira task bound"),
      description: isBoundHere
        ? gt("Thread title prefix removed.")
        : gt("Thread title prefix synced."),
    });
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
    await reloadDetail(detail.accountId, detail.key);
    await loadOverview();
    toastManager.add({ type: "success", title: gt("Comment posted to Jira") });
  };

  const handleUploadLocalFiles = async () => {
    if (!prepared || !detail || uploadingFiles) return;
    const paths = uploadPathsText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (paths.length === 0) return;

    setUploadingFiles(true);
    const outcome = await callJiraUploadAttachments(prepared, {
      accountId: detail.accountId,
      issueKey: detail.key,
      filePaths: paths,
    });
    setUploadingFiles(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Attachment upload failed"),
        description: outcome.error,
      });
      return;
    }
    setUploadPathsText("");
    setShowUploadBox(false);
    await reloadDetail(detail.accountId, detail.key);
    await loadOverview();
    toastManager.add({
      type: outcome.value.ok ? "success" : "warning",
      title: outcome.value.ok
        ? gt("Uploaded {count} attachment(s)", { count: outcome.value.uploadedCount })
        : gt("Attachment upload partially failed"),
    });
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
    setShowTransitionBox(false);
    setTransitionComment("");
    setTransitionFields({});
    await reloadDetail(detail.accountId, detail.key);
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
    setShowReassignBox(false);
    await reloadDetail(detail.accountId, detail.key);
    await loadOverview();
    toastManager.add({ type: "success", title: gt("Assignee updated") });
  };

  const handlePreviewAttachment = async (
    attachmentId: string,
    contentUrl: string,
    filename: string,
    mimeType: string,
  ) => {
    if (attachmentPreviews[attachmentId]) {
      setAttachmentPreviews((prev) => {
        const next = { ...prev };
        delete next[attachmentId];
        return next;
      });
      return;
    }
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

  const handleRewindToStep = async (stepId: FineJiraRoundStepId, stepIdx: number) => {
    if (!prepared || !detail || !displayedRound || rewindingStepId !== null) return;
    const stepLabel = m(STEP_LABELS[stepId]);
    setRewindingStepId(stepId);
    const outcome = await callJiraUpdateRound(prepared, {
      accountId: detail.accountId,
      issueKey: detail.key,
      roundNumber: displayedRound.roundNumber,
      workflowKind: activeWorkflowKind,
      rewindToStep: stepId,
      rewindReason: gt("Rewound to step {step} ({label}) for revision", {
        step: stepIdx + 1,
        label: stepLabel,
      }),
    });
    setRewindingStepId(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Failed to rewind workflow step"),
        description: outcome.error,
      });
      return;
    }
    await loadOverview();
    const prompt = gt(
      "Rewound {key} to step {step} ({label}) and reset downstream steps. Please revise based on my feedback below and continue the workflow:\n",
      {
        key: detail.key,
        step: stepIdx + 1,
        label: stepLabel,
      },
    );
    useComposerDraftStore.getState().setPrompt(composerDraftTarget, prompt);
    toastManager.add({
      type: "success",
      title: gt("Rewound to step {step}", { step: stepIdx + 1 }),
      description: stepLabel,
    });
  };

  const headerStatusBadge = () => {
    if (!displayedRound) {
      if (issueReopened) {
        return (
          <Badge size="sm" variant="error">
            <T>Reopened</T>
          </Badge>
        );
      }
      return detail?.status ? (
        <Badge size="sm" variant="outline">
          {detail.status}
        </Badge>
      ) : null;
    }
    const doneSteps = countCompletedRoundSteps(displayedRound);
    const totalSteps = activeStepIds.length;
    if (displayedRound.status === "paused") {
      return (
        <Badge size="sm" variant="warning">
          <T>
            Paused · <Var>{doneSteps}</Var>/<Var>{totalSteps}</Var>
          </T>
        </Badge>
      );
    }
    if (displayedRound.status === "failed") {
      return (
        <Badge size="sm" variant="error">
          <T>
            Failed · <Var>{doneSteps}</Var>/<Var>{totalSteps}</Var>
          </T>
        </Badge>
      );
    }
    if (displayedRound.status === "running" || displayedRound.status === "pending") {
      return (
        <Badge size="sm" variant="info">
          {doneSteps}/{totalSteps}
        </Badge>
      );
    }
    return (
      <Badge size="sm" variant="success">
        {activeWorkflowKind === "feature" ? <T>Archived</T> : <T>Waiting QA</T>}
      </Badge>
    );
  };

  const handleRetryWorklogDraft = async () => {
    if (!prepared || retryingWorklogDraft) return;
    setRetryingWorklogDraft(true);
    const outcome = await callJiraRunDailyWorklog(prepared, { retryPendingDraft: true });
    setRetryingWorklogDraft(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Worklog retry failed"),
        description: outcome.error,
      });
      return;
    }
    await loadOverview();
    toastManager.add({
      type: outcome.value.ok ? "success" : "warning",
      title: outcome.value.ok ? gt("Pending worklog posted") : gt("Some worklog items failed"),
      description: outcome.value.error ?? undefined,
    });
  };

  const cleanDescription = detail
    ? stripJiraInlineAttachmentTokens(detail.descriptionMarkdown)
    : "";
  const latestCommentsNewestFirst = detail ? [...detail.comments].toReversed() : [];
  const latestQaComment = latestCommentsNewestFirst[0] ?? null;
  const activeStepMap = new Map((displayedRound?.steps ?? []).map((step) => [step.id, step]));
  const bugRuleCount = (overview?.rules ?? []).filter(
    (rule) =>
      (rule.workflowKind ?? (rule.accountId === "fineres-work" ? "feature" : "bug")) === "bug",
  ).length;
  const boundFeatureProfileCount = (overview?.featureProfiles ?? []).filter((profile) =>
    Boolean(profile.parentIssueKey),
  ).length;

  return (
    <div className="flex h-full min-h-0 flex-col bg-background @container">
      {/* Single Compact Topbar */}
      <div className="flex h-10 shrink-0 items-center gap-1.5 border-b border-border/70 px-2.5">
        {isConfigTab ? (
          <>
            <Button size="xs" variant="ghost" onClick={() => setTab("tasks")}>
              <ChevronLeftIcon className="size-3.5" />
              <T>Back</T>
            </Button>
            <div className="ml-1 flex items-center gap-1">
              <Button
                size="xs"
                variant={tab === "rules" ? "secondary" : "ghost"}
                onClick={() => setTab("rules")}
              >
                {isFeatureMode ? <T>Parent binding</T> : <T>Project rules</T>}
                {overview ? ` (${isFeatureMode ? boundFeatureProfileCount : bugRuleCount})` : ""}
              </Button>
              <Button
                size="xs"
                variant={tab === "accounts" ? "secondary" : "ghost"}
                onClick={() => setTab("accounts")}
              >
                <T>Jira sites</T>
              </Button>
            </div>
          </>
        ) : selectedRef ? (
          <>
            <Button size="xs" variant="ghost" onClick={() => selectIssueRef(null)}>
              <ChevronLeftIcon className="size-3.5" />
              <T>Back to list</T>
            </Button>
            <span className="font-mono text-xs font-semibold text-foreground">
              {selectedRef.issueKey}
            </span>
            {headerStatusBadge()}
          </>
        ) : creatingIssue ? (
          <>
            <Button size="xs" variant="ghost" onClick={() => setCreatingIssue(false)}>
              <ChevronLeftIcon className="size-3.5" />
              <T>Back to list</T>
            </Button>
            <span className="text-xs font-semibold text-foreground">
              <T>New task</T>
            </span>
          </>
        ) : (
          <>
            <span className="pl-1 text-xs font-semibold text-foreground">
              {isFeatureMode ? <T>Feature dev</T> : <T>Bug queue</T>}
            </span>
            <Badge size="sm" variant="outline">
              {filteredItems.length}
            </Badge>
          </>
        )}

        <div className="ml-auto flex items-center gap-0.5">
          {isFeatureMode && !isConfigTab && !selectedRef && !creatingIssue ? (
            <>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt("Summarize in chat and create task")}
                onClick={handleRequestChatSummarizeAndCreate}
              >
                <MessageSquareTextIcon className="size-3.5" />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt("New feature or refactor task")}
                disabled={!prepared}
                onClick={() => setCreatingIssue(true)}
              >
                <PlusIcon className="size-3.5" />
              </Button>
            </>
          ) : null}
          {!isConfigTab && selectedRef && detail ? (
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt("Open in Jira")}
              render={<a href={detail.url} target="_blank" rel="noreferrer" />}
            >
              <ExternalLinkIcon className="size-3.5" />
            </Button>
          ) : null}
          {!isConfigTab && !selectedRef && modeUnreadCount > 0 ? (
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt("Mark all read")}
              onClick={() => void handleMarkAllRead()}
            >
              <CheckCheckIcon className="size-3.5" />
            </Button>
          ) : null}
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt("Poll now")}
            disabled={polling || !prepared}
            onClick={() => void handlePollNow()}
          >
            <RefreshCwIcon className="size-3.5" />
          </Button>
          <Button
            size="icon-xs"
            variant={isConfigTab ? "secondary" : "ghost"}
            aria-label={gt("Project rules and Jira sites")}
            onClick={() => setTab(isConfigTab ? "tasks" : "rules")}
          >
            <SettingsIcon className="size-3.5" />
          </Button>
        </div>
      </div>

      {/* Config View (Rules / Sites) */}
      {tab === "accounts" ? (
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          <FineJiraAccountsTab
            prepared={prepared}
            accounts={overview?.accounts ?? []}
            onMutated={loadOverview}
          />
        </div>
      ) : tab === "rules" ? (
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {isFeatureMode ? (
            <FineFeatureConfigTab
              environmentId={environmentId}
              prepared={prepared}
              overview={overview}
              initialProjectId={activeProjectId}
              onMutated={loadOverview}
            />
          ) : (
            <FineJiraRulesTab
              environmentId={environmentId}
              prepared={prepared}
              overview={overview}
              initialProjectId={activeProjectId}
              onMutated={loadOverview}
            />
          )}
        </div>
      ) : isFeatureMode && creatingIssue ? (
        <FineJiraCreateIssueDrawer
          prepared={prepared}
          accounts={overview?.accounts ?? []}
          projectId={activeFeatureProjectId}
          featureProfile={activeFeatureProfile}
          currentThreadRef={threadRef}
          onRequestChatSummarize={handleRequestChatSummarizeAndCreate}
          onCancel={() => setCreatingIssue(false)}
          onCreated={async ({ issue, afterCreate, baseBranch: createdBranch, docDir }) => {
            setCreatingIssue(false);
            await loadOverview();
            if (afterCreate === "adopt_current" && prepared) {
              const currentThread = readThreadShell(threadRef);
              const threadTitle =
                currentThread?.title?.trim() ||
                buildJiraRoundThreadTitle(issue.key, issue.summary, false);
              await callJiraStartRound(prepared, {
                accountId: issue.accountId,
                issueKey: issue.key,
                workflowKind: "feature",
                baseBranch: createdBranch,
                docDir,
                trigger: "new",
                threadId: threadRef.threadId,
                threadTitle,
                ...(currentThread?.worktreePath
                  ? { worktreePath: currentThread.worktreePath }
                  : {}),
              });
              const adoptPrompt = buildJiraFeatureAdoptPrompt(
                {
                  accountId: issue.accountId,
                  key: issue.key,
                  summary: issue.summary,
                  url: issue.url,
                  status: issue.status,
                },
                {
                  roundNumber: 1,
                  baseBranch: createdBranch,
                  docDir,
                },
              );
              useComposerDraftStore.getState().setPrompt(composerDraftTarget, adoptPrompt);
              await loadOverview();
              selectIssueRef({ accountId: issue.accountId, issueKey: issue.key });
              toastManager.add({
                type: "success",
                title: gt("Created {key} and adopted current chat", { key: issue.key }),
                description: gt(
                  "Press Enter in composer to let the agent continue the remaining workflow steps.",
                ),
              });
            } else if (afterCreate === "new_thread") {
              const targetProjectId =
                (filterProjectId !== "all" ? (filterProjectId as ProjectId) : activeProjectId) ??
                projects[0]?.id;
              const detailRes = prepared
                ? await callJiraIssueDetail(prepared, {
                    accountId: issue.accountId,
                    issueKey: issue.key,
                  })
                : null;
              if (targetProjectId && prepared && detailRes?.ok) {
                const prompt = buildJiraIssueStartPrompt(detailRes.value, undefined, {
                  roundNumber: 1,
                  baseBranch: createdBranch,
                  workflowKind: "feature",
                  docDir,
                });
                const threadTitle = buildJiraRoundThreadTitle(issue.key, issue.summary, false);
                const createdThread = await handleNewThread(
                  scopeProjectRef(environmentId, targetProjectId),
                  {
                    envMode: "worktree",
                    branch: createdBranch,
                    startFromOrigin: true,
                    prompt,
                  },
                );
                await callJiraStartRound(prepared, {
                  accountId: issue.accountId,
                  issueKey: issue.key,
                  workflowKind: "feature",
                  baseBranch: createdBranch,
                  docDir,
                  trigger: "new",
                  ...(createdThread ? { threadId: createdThread.threadId } : {}),
                  threadTitle,
                });
                await loadOverview();
              }
              selectIssueRef({ accountId: issue.accountId, issueKey: issue.key });
              toastManager.add({
                type: "success",
                title: gt("Created {key} and started feature round", { key: issue.key }),
              });
            } else {
              selectIssueRef({ accountId: issue.accountId, issueKey: issue.key });
              toastManager.add({
                type: "success",
                title: gt("Created {key}", { key: issue.key }),
                description: issue.assigneeUsername
                  ? gt("Assigned to {user}", { user: issue.assigneeUsername })
                  : undefined,
              });
            }
          }}
        />
      ) : !selectedRef ? (
        /* Queue View */
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          {isFeatureMode && overview?.worklog?.pendingDraft ? (
            <div className="space-y-1.5 rounded-md border border-border border-l-2 border-l-warning bg-muted/25 p-2.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <AlertTriangleIcon className="size-3.5 shrink-0 text-warning-foreground" />
                <T>
                  Pending worklog draft (<Var>{overview.worklog.pendingDraft.dateKey}</Var>)
                </T>
              </div>
              {overview.worklog.pendingDraft.error ? (
                <div className="text-2xs text-muted-foreground">
                  {overview.worklog.pendingDraft.error}
                </div>
              ) : null}
              <div className="flex flex-wrap items-center gap-1.5">
                <Button size="xs" variant="outline" onClick={() => setTab("accounts")}>
                  <T>Jira sites</T>
                </Button>
                <Button
                  size="xs"
                  disabled={retryingWorklogDraft}
                  onClick={() => void handleRetryWorklogDraft()}
                >
                  <T>Retry draft</T>
                </Button>
              </div>
            </div>
          ) : null}

          <div className="flex items-center gap-1.5">
            <div className="min-w-0 flex-1">
              <Input
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder={
                  isFeatureMode
                    ? gt("Filter by key or title...")
                    : gt("Filter by key, title, or plugin ID...")
                }
              />
            </div>
            {projects.length > 1 ? (
              <div className="w-36 shrink-0">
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
            ) : null}
          </div>

          {filteredItems.length === 0 ? (
            <div className="space-y-2.5 rounded-md border border-dashed border-border/70 p-4 text-center text-xs text-muted-foreground">
              <div>
                {isFeatureMode ? (
                  boundFeatureProfileCount === 0 ? (
                    <T>No parent task bound yet.</T>
                  ) : (
                    <T>No matching subtasks under bound parent tasks.</T>
                  )
                ) : bugRuleCount === 0 ? (
                  <T>No Jira rules configured.</T>
                ) : (
                  <T>No matching issues.</T>
                )}
              </div>
              <div className="flex justify-center gap-2">
                <Button size="xs" variant="outline" onClick={() => setTab("accounts")}>
                  <T>Jira sites</T>
                </Button>
                {isFeatureMode && boundFeatureProfileCount > 0 ? (
                  <Button size="xs" onClick={() => setCreatingIssue(true)}>
                    <PlusIcon className="size-3.5" />
                    <T>New task</T>
                  </Button>
                ) : null}
                <Button
                  size="xs"
                  variant={isFeatureMode && boundFeatureProfileCount > 0 ? "outline" : "default"}
                  onClick={() => setTab("rules")}
                >
                  {isFeatureMode ? <T>Parent binding</T> : <T>Project rules</T>}
                </Button>
              </div>
            </div>
          ) : (
            (["attention", "new_or_bounce", "running", "waiting_qa"] as const).map((bucket) => {
              const groupItems = bucketedItems[bucket];
              if (groupItems.length === 0) return null;
              return (
                <div key={bucket} className="space-y-1">
                  <div className="flex items-center justify-between px-0.5 text-2xs font-medium text-muted-foreground">
                    <span>{m(QUEUE_GROUP_LABELS[bucket])}</span>
                    <span className="font-mono">{groupItems.length}</span>
                  </div>
                  <div className="divide-y divide-border/60 overflow-hidden rounded-md border border-border/80 bg-card">
                    {groupItems.map((item) => {
                      const latest = getLatestJiraRound(item.rounds);
                      const reopened = isJiraIssueReopened(item);
                      const itemKind = resolveJiraWorkflowKind({ item, round: latest });
                      const totalSteps = getJiraRoundStepIds(itemKind).length;
                      const roundTag = latest ? `R${latest.roundNumber}` : null;
                      const stepProgress = latest
                        ? `${countCompletedRoundSteps(latest)}/${totalSteps}`
                        : null;
                      return (
                        <button
                          key={`${item.projectId}:${item.accountId}:${item.key}`}
                          type="button"
                          onClick={() =>
                            selectIssueRef({ accountId: item.accountId, issueKey: item.key })
                          }
                          className="flex w-full flex-col gap-1 px-2.5 py-2 text-left transition-colors hover:bg-muted/40"
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-xs font-semibold text-foreground">
                              {item.key}
                            </span>
                            {itemKind === "feature" ? (
                              <Badge size="sm" variant="outline">
                                <T>Feature</T>
                              </Badge>
                            ) : null}
                            {bucket === "attention" && latest?.gate ? (
                              <Badge
                                size="sm"
                                variant={latest.status === "failed" ? "error" : "warning"}
                              >
                                <AlertTriangleIcon className="size-3" />
                                {latest.gate.title}
                              </Badge>
                            ) : bucket === "new_or_bounce" && reopened ? (
                              <Badge size="sm" variant="error">
                                <RotateCcwIcon className="size-3" />
                                <T>Reopened</T>
                              </Badge>
                            ) : bucket === "running" && latest?.currentStep ? (
                              <Badge size="sm" variant="info">
                                {m(STEP_SHORT_LABELS[latest.currentStep])}
                              </Badge>
                            ) : bucket === "waiting_qa" ? (
                              <Badge size="sm" variant="success">
                                <T>Archived</T>
                              </Badge>
                            ) : item.priority ? (
                              <Badge size="sm" variant="outline">
                                {item.priority}
                              </Badge>
                            ) : null}
                            <span className="ml-auto font-mono text-2xs text-muted-foreground">
                              {bucket === "running" ? stepProgress : (roundTag ?? item.status)}
                            </span>
                          </div>
                          <div className="truncate text-xs text-foreground/90">{item.summary}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}

          {isFeatureMode && overview?.worklog ? (
            <button
              type="button"
              onClick={() => setTab("rules")}
              className="flex w-full items-center justify-between rounded-md border border-border/70 bg-muted/20 px-2.5 py-1.5 text-2xs text-muted-foreground transition-colors hover:border-border hover:text-foreground"
            >
              <span className="flex items-center gap-1.5">
                <ClockIcon className="size-3" />
                {gt("Auto worklog {time}", {
                  time: `${String(overview.worklog.config.hour).padStart(2, "0")}:${String(overview.worklog.config.minute).padStart(2, "0")}`,
                })}
              </span>
              <span className="font-mono">
                {formatWorklogHoursCompact(overview.worklog.loggedTodaySeconds)} /{" "}
                {overview.worklog.config.targetDailyHours}h
              </span>
            </button>
          ) : null}
        </div>
      ) : (
        /* Detail View */
        <div className="flex min-h-0 flex-1 flex-col">
          {detailLoading ? (
            <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
              <T>Loading...</T>
            </div>
          ) : detailError ? (
            <div className="space-y-2 p-4 text-xs text-destructive-foreground">
              <div>{detailError}</div>
              <Button size="xs" variant="outline" onClick={() => setTab("accounts")}>
                <T>Check Jira connection</T>
              </Button>
            </div>
          ) : detail ? (
            <>
              {/* Issue Title + Round Switcher */}
              <div className="shrink-0 space-y-2 border-b border-border/70 px-3.5 py-2.5">
                <div className="text-xs font-semibold leading-snug text-foreground">
                  {detail.summary}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {rounds.length > 0 ? (
                    <div className="inline-flex overflow-hidden rounded-md border border-border">
                      {[...rounds].toReversed().map((r) => {
                        const active = displayedRound?.roundNumber === r.roundNumber;
                        return (
                          <button
                            key={r.roundNumber}
                            type="button"
                            onClick={() => setSelectedRoundNumber(r.roundNumber)}
                            className={`border-r border-border px-2 py-0.5 text-2xs last:border-r-0 ${
                              active
                                ? "bg-muted font-semibold text-foreground"
                                : "bg-background text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {r.status === "archived"
                              ? gt("Round {round} · Archived", { round: r.roundNumber })
                              : gt("Round {round}", { round: r.roundNumber })}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <span className="text-2xs text-muted-foreground">
                      <T>Not started</T>
                    </span>
                  )}
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-2xs text-muted-foreground">
                      {displayedRound?.baseBranch ?? baseBranch}
                      {detail.priority ? ` · ${detail.priority}` : ""}
                    </span>
                    {threadRef ? (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={bindingCurrentThread}
                        onClick={() => void handleToggleBindCurrentThread()}
                      >
                        {currentThreadBinding?.accountId === detail.accountId &&
                        currentThreadBinding.issueKey === detail.key ? (
                          <>
                            <Unlink2Icon className="size-3" />
                            <T>Unbind chat</T>
                          </>
                        ) : (
                          <>
                            <Link2Icon className="size-3" />
                            <T>Bind current chat</T>
                          </>
                        )}
                      </Button>
                    ) : null}
                  </div>
                </div>
              </div>

              {/* Clean 2-tab underline navigation */}
              <div className="flex shrink-0 gap-4 border-b border-border/70 px-3.5">
                <button
                  type="button"
                  onClick={() => setDetailSubtab("pipeline")}
                  className={`relative py-2 text-xs font-medium ${
                    detailSubtab === "pipeline"
                      ? "font-semibold text-foreground after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:bg-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <T>Pipeline</T>
                </button>
                <button
                  type="button"
                  onClick={() => setDetailSubtab("issue")}
                  className={`relative py-2 text-xs font-medium ${
                    detailSubtab === "issue"
                      ? "font-semibold text-foreground after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:bg-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <T>
                    Issue & comments (<Var>{detail.comments.length}</Var>)
                  </T>
                </button>
              </div>

              {/* Tab Body */}
              {detailSubtab === "pipeline" ? (
                <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-3.5 py-3">
                  {/* Gate / Primary Action Card */}
                  {viewingHistoricalRound && displayedRound ? (
                    <div className="space-y-2 rounded-md border border-border border-l-2 border-l-success bg-muted/25 p-2.5">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                        <CheckIcon className="size-3.5 text-success-foreground" />
                        <T>
                          Round <Var>{displayedRound.roundNumber}</Var> archived
                        </T>
                        {displayedRound.commitSha ? (
                          <span className="ml-auto font-mono text-2xs font-normal text-muted-foreground">
                            {displayedRound.commitSha.slice(0, 8)}
                          </span>
                        ) : null}
                      </div>
                      {displayedRound.threadTitle ? (
                        <div className="text-xs text-muted-foreground">
                          {displayedRound.threadTitle}
                        </div>
                      ) : null}
                      {displayedRound.threadId ? (
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => navigateToThread(displayedRound.threadId!)}
                        >
                          <T>Open thread</T>
                        </Button>
                      ) : null}
                    </div>
                  ) : displayedRound?.gate ? (
                    <div
                      className={`space-y-2 rounded-md border border-border border-l-2 bg-muted/25 p-2.5 ${
                        displayedRound.status === "failed" ||
                        displayedRound.gate.kind === "push_or_transition_failed"
                          ? "border-l-destructive"
                          : "border-l-warning"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                        {displayedRound.status === "failed" ||
                        displayedRound.gate.kind === "push_or_transition_failed" ? (
                          <XCircleIcon className="size-3.5 shrink-0 text-destructive-foreground" />
                        ) : (
                          <AlertTriangleIcon className="size-3.5 shrink-0 text-warning-foreground" />
                        )}
                        <span>{displayedRound.gate.title}</span>
                      </div>
                      {displayedRound.gate.detail ? (
                        <div className="text-xs text-muted-foreground">
                          {displayedRound.gate.detail}
                        </div>
                      ) : null}
                      {displayedRound.gate.dirtyFiles.length > 0 ? (
                        <div className="space-y-0.5 rounded border border-border bg-background px-2 py-1.5 font-mono text-2xs">
                          {displayedRound.gate.dirtyFiles.map((file) => (
                            <div key={`${file.status}:${file.path}`} className="flex gap-2">
                              <span
                                className={`w-3 text-center font-semibold ${dirtyFlagTone(file.status)}`}
                              >
                                {dirtyFlagLabel(file.status)}
                              </span>
                              <span className="truncate text-foreground/85">{file.path}</span>
                            </div>
                          ))}
                        </div>
                      ) : null}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {displayedRound.gate.kind === "confirm_merge_feature" ? (
                          <>
                            <Button
                              size="xs"
                              disabled={sendingGateAction}
                              onClick={() =>
                                void handleGateDecision(displayedRound, "confirm_merge_push")
                              }
                            >
                              <T>Merge & push feature</T>
                            </Button>
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={sendingGateAction}
                              onClick={() =>
                                void handleGateDecision(displayedRound, "keep_experiment")
                              }
                            >
                              <T>Keep experiment branch</T>
                            </Button>
                          </>
                        ) : displayedRound.gate.kind === "dirty_release" ||
                          displayedRound.gate.kind === "dirty_feature" ? (
                          <>
                            <Button
                              size="xs"
                              disabled={sendingGateAction}
                              onClick={() =>
                                void handleGateDecision(displayedRound, "stash_continue")
                              }
                            >
                              <T>Stash & continue</T>
                            </Button>
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={sendingGateAction}
                              onClick={() => void handleGateDecision(displayedRound, "recheck")}
                            >
                              <T>Re-check</T>
                            </Button>
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => void handleGateDecision(displayedRound, "keep_paused")}
                            >
                              <T>Keep paused</T>
                            </Button>
                          </>
                        ) : displayedRound.gate.kind === "push_or_transition_failed" ? (
                          <>
                            <Button size="xs" variant="outline" onClick={() => setTab("accounts")}>
                              <T>Jira sites</T>
                            </Button>
                            <Button
                              size="xs"
                              disabled={sendingGateAction}
                              onClick={() => void handleGateDecision(displayedRound, "retry_step")}
                            >
                              <T>Retry failed step</T>
                            </Button>
                          </>
                        ) : (
                          <Button
                            size="xs"
                            disabled={sendingGateAction}
                            onClick={() => void handleGateDecision(displayedRound, "retry_step")}
                          >
                            <T>Resume</T>
                          </Button>
                        )}
                      </div>
                    </div>
                  ) : !displayedRound ||
                    displayedRound.status === "archived" ||
                    displayedRound.status === "completed" ? (
                    <div
                      className={`space-y-2 rounded-md border border-border border-l-2 bg-muted/25 p-2.5 ${
                        issueReopened
                          ? "border-l-destructive"
                          : displayedRound
                            ? "border-l-success"
                            : "border-l-primary"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                        {issueReopened ? (
                          <>
                            <RotateCcwIcon className="size-3.5 text-destructive-foreground" />
                            <span>
                              {latestQaComment?.author
                                ? gt("Reopened · {author}", { author: latestQaComment.author })
                                : gt("Reopened")}
                            </span>
                            {latestQaComment ? (
                              <span className="ml-auto font-mono text-2xs font-normal text-muted-foreground">
                                {latestQaComment.created.slice(5, 16).replace("T", " ")}
                              </span>
                            ) : null}
                          </>
                        ) : displayedRound ? (
                          <>
                            <CheckIcon className="size-3.5 text-success-foreground" />
                            <T>
                              Round <Var>{displayedRound.roundNumber}</Var> archived · Waiting QA
                            </T>
                            {displayedRound.commitSha ? (
                              <span className="ml-auto font-mono text-2xs font-normal text-muted-foreground">
                                {displayedRound.commitSha.slice(0, 8)}
                              </span>
                            ) : null}
                          </>
                        ) : (
                          <T>
                            Ready for round <Var>{nextRoundNumber}</Var>
                          </T>
                        )}
                      </div>
                      {issueReopened && latestQaComment ? (
                        <div className="line-clamp-3 text-xs text-muted-foreground">
                          {stripJiraInlineAttachmentTokens(latestQaComment.bodyMarkdown)}
                        </div>
                      ) : null}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <div className="w-28">
                          <Input
                            value={baseBranch}
                            onChange={(e) => setBaseBranch(e.target.value)}
                            placeholder="release"
                          />
                        </div>
                        <Button
                          size="xs"
                          disabled={startingRound}
                          onClick={() => void handleStartRound()}
                        >
                          <T>
                            Start round <Var>{nextRoundNumber}</Var>
                          </T>
                        </Button>
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => void handleInsertIntoCurrentChat()}
                        >
                          {activeWorkflowKind === "feature" ? (
                            <T>Adopt current chat</T>
                          ) : (
                            <T>Send to chat</T>
                          )}
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  {/* Flat Pipeline Step List (10-step Bug / 12-step Feature) */}
                  <div className="divide-y divide-border/60 overflow-hidden rounded-md border border-border/80 bg-card">
                    {activeStepIds.map((stepId, stepIdx) => {
                      const stepState = activeStepMap.get(stepId);
                      const status: FineJiraRoundStepStatus = stepState?.status ?? "todo";
                      const meta =
                        stepState?.meta ??
                        (stepId === "worktree" && displayedRound
                          ? (shortWorktreeName(displayedRound.worktreePath) ??
                            displayedRound.baseBranch)
                          : (stepId === "report" || stepId === "user_doc") &&
                              displayedRound?.commentId
                            ? `#${displayedRound.commentId}`
                            : stepId === "scan" &&
                                displayedRound?.highRiskCount !== null &&
                                displayedRound?.highRiskCount !== undefined
                              ? gt("{count} high-risk", { count: displayedRound.highRiskCount })
                              : stepId === "confirm_merge" && displayedRound?.experimentBranch
                                ? displayedRound.experimentBranch
                                : stepId === "merge_push" && displayedRound?.commitSha
                                  ? displayedRound.commitSha.slice(0, 8)
                                  : null);
                      const stepAttachments =
                        (stepId === "report" || stepId === "user_doc") &&
                        displayedRound &&
                        displayedRound.attachmentNames.length > 0
                          ? detail.attachments.filter((att) =>
                              displayedRound.attachmentNames.includes(att.filename),
                            )
                          : [];
                      const stepDocPaths =
                        (stepId === "feature_design" ||
                          stepId === "dev_doc" ||
                          stepId === "user_doc") &&
                        displayedRound?.docPaths?.length
                          ? displayedRound.docPaths.filter((p) => {
                              const lower = p.toLowerCase();
                              if (stepId === "feature_design") return lower.includes("design");
                              if (stepId === "dev_doc") return lower.includes("dev");
                              return lower.includes("usage") || lower.includes("user");
                            })
                          : [];
                      const canRewindStep = Boolean(
                        displayedRound &&
                        !viewingHistoricalRound &&
                        (status === "done" ||
                          status === "paused" ||
                          status === "failed" ||
                          (status === "running" && stepIdx < activeStepIds.length - 1)),
                      );
                      const hasExtra =
                        Boolean(stepState?.detail) ||
                        stepAttachments.length > 0 ||
                        stepDocPaths.length > 0 ||
                        canRewindStep;
                      const isExpanded =
                        expandedSteps[stepId] ??
                        (status === "running" ||
                          status === "paused" ||
                          status === "failed" ||
                          stepAttachments.length > 0);

                      return (
                        <div key={stepId}>
                          <button
                            type="button"
                            disabled={!hasExtra}
                            onClick={() =>
                              setExpandedSteps((prev) => ({ ...prev, [stepId]: !isExpanded }))
                            }
                            className="flex w-full items-center gap-2 px-2.5 py-2 text-left transition-colors enabled:hover:bg-muted/35"
                          >
                            {renderStepIcon(status)}
                            <span
                              className={`text-xs ${
                                status === "todo" ? "text-muted-foreground" : "text-foreground"
                              }`}
                            >
                              {stepIdx + 1}. {m(STEP_LABELS[stepId])}
                            </span>
                            {meta ? (
                              <span className="ml-auto font-mono text-2xs text-muted-foreground">
                                {meta}
                              </span>
                            ) : null}
                          </button>

                          {hasExtra && isExpanded ? (
                            <div className="space-y-1.5 px-2.5 pb-2.5 pl-8 text-xs text-muted-foreground">
                              {stepState?.detail ? <div>{stepState.detail}</div> : null}
                              {stepDocPaths.length > 0 ? (
                                <div className="space-y-0.5 font-mono text-2xs text-foreground/80">
                                  {stepDocPaths.map((docPath) => (
                                    <div key={docPath} className="truncate">
                                      {docPath}
                                    </div>
                                  ))}
                                </div>
                              ) : null}
                              {stepAttachments.length > 0 ? (
                                <div className="space-y-1.5">
                                  <div className="flex flex-wrap gap-1">
                                    {stepAttachments.map((att) => (
                                      <button
                                        key={att.id}
                                        type="button"
                                        disabled={loadingAttachmentId === att.id}
                                        onClick={() =>
                                          void handlePreviewAttachment(
                                            att.id,
                                            att.contentUrl,
                                            att.filename,
                                            att.mimeType,
                                          )
                                        }
                                        className="rounded border border-border bg-muted/40 px-2 py-0.5 font-mono text-2xs text-foreground/85 hover:border-foreground/30"
                                      >
                                        {att.filename}
                                      </button>
                                    ))}
                                  </div>
                                  {stepAttachments.map((att) =>
                                    attachmentPreviews[att.id] ? (
                                      <img
                                        key={`preview-${att.id}`}
                                        src={attachmentPreviews[att.id]}
                                        alt={att.filename}
                                        className="max-h-56 rounded border border-border object-contain"
                                      />
                                    ) : null,
                                  )}
                                </div>
                              ) : null}
                              {canRewindStep ? (
                                <div className="pt-0.5">
                                  <Button
                                    size="xs"
                                    variant="outline"
                                    disabled={rewindingStepId !== null || !prepared}
                                    onClick={() => void handleRewindToStep(stepId, stepIdx)}
                                  >
                                    <RotateCcwIcon className="size-3" />
                                    <T>Rewind to this step</T>
                                  </Button>
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                /* Tab 2: Issue & Comments */
                <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground">
                      {detail.assignee ?? gt("Unassigned")}
                      {detail.reporter ? ` · ${detail.reporter}` : ""}
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        size="xs"
                        variant={showTransitionBox ? "secondary" : "outline"}
                        onClick={() => {
                          setShowTransitionBox((prev) => !prev);
                          setShowReassignBox(false);
                        }}
                      >
                        <T>Transition</T>
                      </Button>
                      <Button
                        size="xs"
                        variant={showReassignBox ? "secondary" : "outline"}
                        onClick={() => {
                          setShowReassignBox((prev) => !prev);
                          setShowTransitionBox(false);
                        }}
                      >
                        <T>Reassign</T>
                      </Button>
                      <Button
                        size="xs"
                        variant={showUploadBox ? "secondary" : "outline"}
                        onClick={() => setShowUploadBox((prev) => !prev)}
                      >
                        <UploadIcon className="size-3" />
                        <T>Upload</T>
                      </Button>
                    </div>
                  </div>

                  {/* On-demand Transition Box */}
                  {showTransitionBox && detail.transitions.length > 0 ? (
                    <div className="space-y-2 rounded-md border border-border bg-muted/25 p-2.5">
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
                          </Button>
                        ))}
                      </div>
                      {activeTransition ? (
                        <div className="space-y-2 border-t border-border/60 pt-2">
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
                                    field.schemaType === "user" ? gt("Jira username") : field.name
                                  }
                                />
                              )}
                            </div>
                          ))}
                          <Textarea
                            rows={2}
                            value={transitionComment}
                            onChange={(e) => setTransitionComment(e.target.value)}
                            placeholder={gt("Transition comment (optional)")}
                          />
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

                  {/* On-demand Reassign Box */}
                  {showReassignBox ? (
                    <div className="space-y-2 rounded-md border border-border bg-muted/25 p-2.5">
                      <Input
                        value={assigneeQuery}
                        onChange={(e) => void handleSearchAssignable(e.target.value)}
                        placeholder={gt("Search user by name or username...")}
                      />
                      {assignableUsers.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {assignableUsers.slice(0, 8).map((u) => (
                            <Button
                              key={u.username}
                              size="xs"
                              variant="outline"
                              disabled={assigning}
                              onClick={() => void handleAssignUser(u.username)}
                            >
                              {u.displayName} ({u.username})
                            </Button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {/* On-demand Local Attachment Upload */}
                  {showUploadBox ? (
                    <div className="space-y-2 rounded-md border border-border bg-muted/25 p-2.5">
                      <Textarea
                        rows={2}
                        value={uploadPathsText}
                        onChange={(e) => setUploadPathsText(e.target.value)}
                        placeholder={gt("Local file paths (one per line)...")}
                      />
                      <div className="flex justify-end gap-1.5">
                        <Button size="xs" variant="ghost" onClick={() => setShowUploadBox(false)}>
                          <T>Cancel</T>
                        </Button>
                        <Button
                          size="xs"
                          disabled={uploadingFiles || !uploadPathsText.trim()}
                          onClick={() => void handleUploadLocalFiles()}
                        >
                          <T>Upload to Jira</T>
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  {/* Description & Attachment Chips */}
                  {cleanDescription || detail.attachments.length > 0 ? (
                    <div className="space-y-2">
                      {cleanDescription ? (
                        <div className="whitespace-pre-wrap text-xs leading-relaxed text-foreground">
                          {cleanDescription}
                        </div>
                      ) : null}
                      {detail.attachments.length > 0 ? (
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap gap-1">
                            {detail.attachments.map((att) => (
                              <button
                                key={att.id}
                                type="button"
                                disabled={!att.isImage || loadingAttachmentId === att.id}
                                onClick={() =>
                                  void handlePreviewAttachment(
                                    att.id,
                                    att.contentUrl,
                                    att.filename,
                                    att.mimeType,
                                  )
                                }
                                className="rounded border border-border bg-muted/35 px-2 py-0.5 font-mono text-2xs text-foreground/85 hover:border-foreground/30 disabled:opacity-60"
                              >
                                {att.filename}
                              </button>
                            ))}
                          </div>
                          {detail.attachments.map((att) =>
                            attachmentPreviews[att.id] ? (
                              <img
                                key={`att-img-${att.id}`}
                                src={attachmentPreviews[att.id]}
                                alt={att.filename}
                                className="max-h-60 rounded border border-border object-contain"
                              />
                            ) : null,
                          )}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {/* Comments (newest first) */}
                  <div className="space-y-2">
                    {latestCommentsNewestFirst.map((comment) => (
                      <div
                        key={comment.id}
                        className="space-y-1 rounded-md border border-border/80 bg-muted/20 p-2.5 text-xs"
                      >
                        <div className="flex items-center justify-between text-2xs text-muted-foreground">
                          <span className="font-medium text-foreground">
                            {comment.author ?? gt("Unknown")}
                          </span>
                          <span className="font-mono">
                            {comment.created.slice(5, 16).replace("T", " ")}
                          </span>
                        </div>
                        <div className="whitespace-pre-wrap leading-relaxed text-foreground/90">
                          {stripJiraInlineAttachmentTokens(comment.bodyMarkdown)}
                        </div>
                      </div>
                    ))}
                    <div className="space-y-1.5 pt-1">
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

                  {/* Filtered Custom Fields */}
                  {detail.customFields.length > 0 ? (
                    <div className="flex flex-wrap gap-1 border-t border-border/60 pt-2">
                      {detail.customFields.slice(0, 6).map((cf) => (
                        <Badge key={cf.key} size="sm" variant="outline">
                          {cf.name}: {cf.value}
                        </Badge>
                      ))}
                    </div>
                  ) : null}
                </div>
              )}

              {/* Sticky Compact Footer */}
              <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-t border-border/70 bg-muted/25 px-3">
                <span className="truncate font-mono text-2xs text-muted-foreground">
                  {displayedRound?.worktreePath
                    ? `worktree: ${shortWorktreeName(displayedRound.worktreePath)}`
                    : displayedRound?.threadTitle
                      ? displayedRound.threadTitle
                      : detail.linkedThreadIds.length > 0
                        ? gt("{count} linked thread(s)", { count: detail.linkedThreadIds.length })
                        : gt("No active round")}
                </span>
                {displayedRound?.threadId ? (
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => navigateToThread(displayedRound.threadId!)}
                  >
                    <T>Open thread</T>
                  </Button>
                ) : detail.linkedThreadIds[0] ? (
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => navigateToThread(detail.linkedThreadIds[0]!)}
                  >
                    <T>Open thread</T>
                  </Button>
                ) : (
                  <Button
                    size="xs"
                    disabled={startingRound}
                    onClick={() => void handleStartRound()}
                  >
                    <T>
                      Start round <Var>{nextRoundNumber}</Var>
                    </T>
                  </Button>
                )}
              </div>
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
