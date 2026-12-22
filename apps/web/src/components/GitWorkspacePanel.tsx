import {
  AuthSourceControlWriteScope,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
  type VcsWorkspaceBranchEntry,
  type VcsWorkspaceOverviewResult,
  type VcsWorkspaceWorktreeEntry,
} from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { useNavigate } from "@tanstack/react-router";
import { msg, part, plural, T, useGT, useMessages, Var } from "gt-react";
import {
  AlertTriangleIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
  CopyIcon,
  EraserIcon,
  FolderGit2Icon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  MessageSquareIcon,
  SearchIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { readLocalApi } from "~/localApi";
import { useQuietThreadShells } from "~/state/entities";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { vcsEnvironment } from "~/state/vcs";
import { buildThreadRouteParams } from "~/threadRoutes";
import { toBranchActionErrorMessage } from "./BranchToolbar.logic";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { Input } from "./ui/input";
import { MiddleTruncate } from "./ui/middle-truncate";
import { RefreshIcon } from "./ui/refresh-icon";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import { toastManager } from "./ui/toast";

type ActiveTab = "worktrees" | "branches";
type WorktreeFilter = "all" | "cleanable" | "dirty" | "stale";
type BranchFilter = "all" | "merged" | "gone" | "t3" | "unused";

interface GitTreeNode {
  readonly id: string;
  readonly kind: "branch" | "detached-worktree";
  readonly branch: VcsWorkspaceBranchEntry | null;
  readonly worktree: VcsWorkspaceWorktreeEntry | null;
  readonly parentBranch: string | null;
  readonly commitsAheadOfParent: number | null;
  readonly children: GitTreeNode[];
}

interface FilteredTreeNode {
  readonly node: GitTreeNode;
  readonly directMatch: boolean;
  readonly children: FilteredTreeNode[];
  readonly descendantCount: number;
  readonly descendantWorktreeCount: number;
}

function normalizePathKey(value: string): string {
  const normalized = value.replaceAll("\\", "/").replace(/\/+$/, "");
  return normalized.length > 0 ? normalized : value;
}

function isWorktreeCleanable(
  wt: VcsWorkspaceWorktreeEntry,
  linkedThreads: ReadonlyArray<EnvironmentThreadShell>,
): boolean {
  if (wt.isMain || wt.isCurrent || wt.locked) return false;
  if (linkedThreads.some((thread) => threadRuntimeIsActive(thread.runtime))) return false;
  if (wt.prunable) return true;
  if (wt.dirtyCount !== null && wt.dirtyCount > 0) return false;
  return wt.mergedIntoDefault === true || wt.commitsAheadOfParent === 0;
}

function isWorktreeRemovable(
  wt: VcsWorkspaceWorktreeEntry,
  linkedThreads: ReadonlyArray<EnvironmentThreadShell>,
): boolean {
  if (wt.isMain || wt.isCurrent || wt.locked) return false;
  if (linkedThreads.some((thread) => threadRuntimeIsActive(thread.runtime))) return false;
  return true;
}

function isBranchDeletable(branch: VcsWorkspaceBranchEntry): boolean {
  return !branch.current && !branch.isDefault && branch.worktreePath === null;
}

function matchesQuery(query: string, values: ReadonlyArray<string | null | undefined>): boolean {
  if (query.length === 0) return true;
  const lowered = query.toLowerCase();
  return values.some(
    (value) => value !== null && value !== undefined && value.toLowerCase().includes(lowered),
  );
}

function nodeSortWeight(node: GitTreeNode): number {
  if (node.branch?.isDefault) return 0;
  if (node.worktree?.isMain) return 1;
  if (node.worktree?.isCurrent) return 2;
  if (node.kind === "branch" && node.children.length > 0) return 3;
  if (node.worktree !== null && node.kind === "branch") return 4;
  if (node.kind === "detached-worktree") return 5;
  return 6;
}

function sortTreeNodes(nodes: GitTreeNode[]): void {
  nodes.sort((left, right) => {
    const weightDiff = nodeSortWeight(left) - nodeSortWeight(right);
    if (weightDiff !== 0) return weightDiff;
    const leftLabel = left.branch?.name ?? left.worktree?.path ?? left.id;
    const rightLabel = right.branch?.name ?? right.worktree?.path ?? right.id;
    return leftLabel.localeCompare(rightLabel);
  });
  for (const node of nodes) {
    if (node.children.length > 0) sortTreeNodes(node.children);
  }
}

function buildWorkspaceTree(overview: VcsWorkspaceOverviewResult): GitTreeNode[] {
  const branchNodes = new Map<string, GitTreeNode>();
  const primaryWorktreeByBranch = new Map<string, VcsWorkspaceWorktreeEntry>();
  const extraWorktrees: VcsWorkspaceWorktreeEntry[] = [];

  for (const wt of overview.worktrees) {
    if (wt.branch !== null && !wt.prunable && !primaryWorktreeByBranch.has(wt.branch)) {
      primaryWorktreeByBranch.set(wt.branch, wt);
    } else if (wt.branch !== null && !primaryWorktreeByBranch.has(wt.branch)) {
      primaryWorktreeByBranch.set(wt.branch, wt);
    } else {
      extraWorktrees.push(wt);
    }
  }

  for (const branch of overview.branches) {
    const attachedWorktree = primaryWorktreeByBranch.get(branch.name) ?? null;
    branchNodes.set(branch.name, {
      id: `branch:${branch.name}`,
      kind: "branch",
      branch,
      worktree: attachedWorktree,
      parentBranch: branch.parentBranch,
      commitsAheadOfParent: branch.commitsAheadOfParent,
      children: [],
    });
  }

  const roots: GitTreeNode[] = [];
  for (const node of branchNodes.values()) {
    const parent =
      node.parentBranch !== null && node.parentBranch !== node.branch?.name
        ? branchNodes.get(node.parentBranch)
        : undefined;
    if (parent) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }

  for (const wt of extraWorktrees) {
    const leaf: GitTreeNode = {
      id: `worktree:${wt.path}`,
      kind: "detached-worktree",
      branch: null,
      worktree: wt,
      parentBranch: wt.branch ?? wt.parentBranch,
      commitsAheadOfParent: wt.commitsAheadOfParent,
      children: [],
    };
    const parentName = wt.branch ?? wt.parentBranch;
    const parent = parentName !== null ? branchNodes.get(parentName) : undefined;
    if (parent) {
      parent.children.push(leaf);
    } else {
      roots.push(leaf);
    }
  }

  sortTreeNodes(roots);
  return roots;
}

function filterTreeNodes(
  nodes: ReadonlyArray<GitTreeNode>,
  predicate: (node: GitTreeNode) => boolean,
): FilteredTreeNode[] {
  const result: FilteredTreeNode[] = [];
  for (const node of nodes) {
    const filteredChildren = filterTreeNodes(node.children, predicate);
    const directMatch = predicate(node);
    if (!directMatch && filteredChildren.length === 0) continue;

    let descendantCount = 0;
    let descendantWorktreeCount = 0;
    for (const child of filteredChildren) {
      descendantCount += 1 + child.descendantCount;
      descendantWorktreeCount +=
        (child.node.worktree !== null ? 1 : 0) + child.descendantWorktreeCount;
    }

    result.push({
      node,
      directMatch,
      children: filteredChildren,
      descendantCount,
      descendantWorktreeCount,
    });
  }
  return result;
}

function collectExpandableIds(nodes: ReadonlyArray<FilteredTreeNode>): string[] {
  const ids: string[] = [];
  const walk = (list: ReadonlyArray<FilteredTreeNode>) => {
    for (const item of list) {
      if (item.children.length > 0) {
        ids.push(item.node.id);
        walk(item.children);
      }
    }
  };
  walk(nodes);
  return ids;
}

function CopyPathButton({ pathValue }: { readonly pathValue: string }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard<string>({ timeout: 1500 });
  return (
    <SharedTooltipTrigger
      render={
        <Button
          variant="ghost-muted"
          size="icon-micro"
          aria-label={gt`Copy path`}
          onClick={() => copyToClipboard(pathValue, pathValue)}
        >
          {isCopied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
        </Button>
      }
      label={isCopied ? gt`Copied` : gt`Copy path`}
    />
  );
}

export function GitWorkspacePanel({
  environmentId,
  projectId,
  projectName,
  cwd,
  activeThreadId,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly projectName: string | null;
  readonly cwd: string | null;
  readonly activeThreadId: ThreadId;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const nowMinute = useNowMinute();
  const nowMs = Date.parse(`${nowMinute}:00.000Z`);
  const canWriteSourceControl = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const allThreadShells = useQuietThreadShells(true);

  const loadWorkspaceOverview = useAtomCommand(vcsEnvironment.workspaceOverview, {
    reportFailure: false,
  });
  const removeWorktreeCommand = useAtomCommand(vcsEnvironment.removeWorktree, {
    reportFailure: false,
  });
  const pruneWorktreesCommand = useAtomCommand(vcsEnvironment.pruneWorktrees, {
    reportFailure: false,
  });
  const deleteLocalBranchCommand = useAtomCommand(vcsEnvironment.deleteLocalBranch, {
    reportFailure: false,
  });

  const [overview, setOverview] = useState<VcsWorkspaceOverviewResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>("worktrees");
  const [worktreeFilter, setWorktreeFilter] = useState<WorktreeFilter>("all");
  const [branchFilter, setBranchFilter] = useState<BranchFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [collapsedNodeIds, setCollapsedNodeIds] = useState<ReadonlySet<string>>(new Set());
  const [selectedWorktrees, setSelectedWorktrees] = useState<ReadonlySet<string>>(new Set());
  const [selectedBranches, setSelectedBranches] = useState<ReadonlySet<string>>(new Set());
  const [deleteBranchesWithWorktree, setDeleteBranchesWithWorktree] = useState(true);
  const loadRequestIdRef = useRef(0);

  const refreshOverview = async (
    targetEnvironmentId: EnvironmentId = environmentId,
    targetCwd: string | null = cwd,
  ) => {
    if (!targetCwd) {
      setOverview(null);
      setLoadError(null);
      setLoading(false);
      return;
    }
    const requestId = ++loadRequestIdRef.current;
    setLoading(true);
    setLoadError(null);
    const result = await loadWorkspaceOverview({
      environmentId: targetEnvironmentId,
      input: { cwd: targetCwd },
    });
    if (requestId !== loadRequestIdRef.current) return;
    setLoading(false);
    if (result._tag === "Success") {
      setOverview(result.value);
      const validWtPaths = new Set(result.value.worktrees.map((wt) => wt.path));
      const validBranchNames = new Set(result.value.branches.map((branch) => branch.name));
      setSelectedWorktrees((prev) => new Set([...prev].filter((item) => validWtPaths.has(item))));
      setSelectedBranches(
        (prev) => new Set([...prev].filter((item) => validBranchNames.has(item))),
      );
    } else if (!isAtomCommandInterrupted(result)) {
      setLoadError(toBranchActionErrorMessage(squashAtomCommandFailure(result), messages));
    }
  };
  const refreshOverviewStable = useStableCallback(refreshOverview);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches Git worktrees and local branches from the server when the active checkout changes
  useEffect(() => {
    void refreshOverviewStable(environmentId, cwd);
  }, [cwd, environmentId, refreshOverviewStable]);

  const threadsByWorktree = new Map<string, EnvironmentThreadShell[]>();
  const threadsByBranch = new Map<string, EnvironmentThreadShell[]>();
  for (const thread of allThreadShells) {
    if (thread.environmentId !== environmentId) continue;
    if (thread.worktreePath !== null) {
      const key = normalizePathKey(thread.worktreePath);
      const list = threadsByWorktree.get(key) ?? [];
      list.push(thread);
      threadsByWorktree.set(key, list);
    }
    if (projectId !== null && thread.projectId === projectId && thread.branch !== null) {
      const list = threadsByBranch.get(thread.branch) ?? [];
      list.push(thread);
      threadsByBranch.set(thread.branch, list);
    }
  }

  const worktrees = overview?.worktrees ?? [];
  const branches = overview?.branches ?? [];
  const repositoryCwd = overview?.repositoryRoot ?? cwd;
  const trimmedQuery = searchQuery.trim();

  const prunableWorktreeCount = worktrees.filter((wt) => wt.prunable).length;
  const cleanableWorktrees = worktrees.filter((wt) =>
    isWorktreeCleanable(wt, threadsByWorktree.get(normalizePathKey(wt.path)) ?? []),
  );
  const dirtyWorktreeCount = worktrees.filter(
    (wt) => wt.dirtyCount !== null && wt.dirtyCount > 0,
  ).length;

  const mergedDeletableBranches = branches.filter(
    (branch) => isBranchDeletable(branch) && branch.mergedIntoDefault === true,
  );
  const goneDeletableBranches = branches.filter(
    (branch) => isBranchDeletable(branch) && branch.upstreamGone,
  );
  const t3DeletableBranches = branches.filter(
    (branch) => isBranchDeletable(branch) && branch.isT3Managed,
  );

  const rawTree = overview?.isRepo ? buildWorkspaceTree(overview) : [];

  const filteredTree = filterTreeNodes(rawTree, (node) => {
    if (activeTab === "worktrees") {
      const wt = node.worktree;
      if (wt === null) return false;
      const linked = threadsByWorktree.get(normalizePathKey(wt.path)) ?? [];
      if (worktreeFilter === "cleanable" && !isWorktreeCleanable(wt, linked)) return false;
      if (worktreeFilter === "dirty" && !(wt.dirtyCount !== null && wt.dirtyCount > 0))
        return false;
      if (worktreeFilter === "stale" && !wt.prunable && !wt.detached) return false;
      return matchesQuery(trimmedQuery, [
        wt.path,
        wt.branch,
        wt.headSha,
        wt.parentBranch,
        node.branch?.subject,
        ...linked.map((thread) => thread.title),
      ]);
    }

    if (node.branch === null) {
      if (branchFilter !== "all") return false;
      const wt = node.worktree;
      if (wt === null) return false;
      const linked = threadsByWorktree.get(normalizePathKey(wt.path)) ?? [];
      return matchesQuery(trimmedQuery, [
        wt.path,
        wt.headSha,
        wt.parentBranch,
        ...linked.map((thread) => thread.title),
      ]);
    }

    const branch = node.branch;
    const linked = threadsByBranch.get(branch.name) ?? [];
    if (branchFilter === "merged" && branch.mergedIntoDefault !== true) return false;
    if (branchFilter === "gone" && !branch.upstreamGone) return false;
    if (branchFilter === "t3" && !branch.isT3Managed) return false;
    if (branchFilter === "unused" && !isBranchDeletable(branch)) return false;
    return matchesQuery(trimmedQuery, [
      branch.name,
      branch.upstreamRef,
      branch.subject,
      branch.headSha,
      branch.parentBranch,
      branch.worktreePath,
      ...linked.map((thread) => thread.title),
    ]);
  });

  const expandableIds = collectExpandableIds(filteredTree);
  const allCollapsed =
    expandableIds.length > 0 && expandableIds.every((id) => collapsedNodeIds.has(id));

  const toggleNodeCollapsed = (nodeId: string) => {
    setCollapsedNodeIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  };

  const toggleAllCollapsed = () => {
    if (allCollapsed) {
      setCollapsedNodeIds(new Set());
    } else {
      setCollapsedNodeIds(new Set(expandableIds));
    }
  };

  const openThread = (targetThreadId: ThreadId) => {
    if (targetThreadId === activeThreadId) return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, targetThreadId)),
    });
  };

  const handlePruneWorktrees = async () => {
    if (!repositoryCwd || busyAction) return;
    setBusyAction(true);
    const result = await pruneWorktreesCommand({
      environmentId,
      input: { cwd: repositoryCwd },
    });
    setBusyAction(false);
    if (result._tag === "Success") {
      toastManager.add({
        type: "success",
        title: gt`Pruned stale worktree metadata`,
      });
      await refreshOverview();
    } else if (!isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`Could not prune worktrees`,
        description: toBranchActionErrorMessage(squashAtomCommandFailure(result), messages),
      });
    }
  };

  const removeSingleWorktree = async (wt: VcsWorkspaceWorktreeEntry, alsoDeleteBranch: boolean) => {
    if (!repositoryCwd || busyAction) return;
    const isDirty = wt.dirtyCount !== null && wt.dirtyCount > 0;
    const label = wt.branch ?? wt.path;
    const confirmMessage = isDirty
      ? gt`Force remove dirty worktree ${{ label }}? Uncommitted changes (${{ count: wt.dirtyCount ?? 0 }}) will be lost.`
      : alsoDeleteBranch && wt.branch !== null
        ? gt`Remove worktree ${{ label }} and delete its local branch?`
        : gt`Remove worktree ${{ label }}?`;
    const confirmed = await readLocalApi()?.dialogs.confirm(confirmMessage, {
      variant: "destructive",
    });
    if (!confirmed) return;

    setBusyAction(true);
    const removeResult = await removeWorktreeCommand({
      environmentId,
      input: {
        cwd: repositoryCwd,
        path: wt.path,
        ...(isDirty || wt.prunable ? { force: true } : {}),
      },
    });
    if (removeResult._tag === "Failure") {
      setBusyAction(false);
      if (!isAtomCommandInterrupted(removeResult)) {
        toastManager.add({
          type: "error",
          title: gt`Could not remove worktree`,
          description: toBranchActionErrorMessage(squashAtomCommandFailure(removeResult), messages),
        });
      }
      return;
    }

    if (alsoDeleteBranch && wt.branch !== null && wt.branch !== overview?.defaultBranch) {
      const branchResult = await deleteLocalBranchCommand({
        environmentId,
        input: { cwd: repositoryCwd, refName: wt.branch, force: false },
      });
      if (branchResult._tag === "Failure" && !isAtomCommandInterrupted(branchResult)) {
        toastManager.add({
          type: "warning",
          title: gt`Worktree removed, branch kept`,
          description: toBranchActionErrorMessage(squashAtomCommandFailure(branchResult), messages),
        });
      } else {
        toastManager.add({
          type: "success",
          title: gt`Removed worktree and branch ${{ branch: wt.branch }}`,
        });
      }
    } else {
      toastManager.add({
        type: "success",
        title: gt`Removed worktree ${{ label }}`,
      });
    }
    setBusyAction(false);
    await refreshOverview();
  };

  const handleBulkRemoveWorktrees = async () => {
    if (!repositoryCwd || busyAction || selectedWorktrees.size === 0) return;
    const targets = worktrees.filter((wt) => selectedWorktrees.has(wt.path));
    if (targets.length === 0) return;
    const hasDirty = targets.some((wt) => wt.dirtyCount !== null && wt.dirtyCount > 0);
    const confirmMessage = hasDirty
      ? gt`Remove ${{ count: targets.length }} selected worktrees? Dirty worktrees will be force-removed and uncommitted changes lost.`
      : deleteBranchesWithWorktree
        ? gt`Remove ${{ count: targets.length }} selected worktrees and delete their merged local branches?`
        : gt`Remove ${{ count: targets.length }} selected worktrees?`;
    const confirmed = await readLocalApi()?.dialogs.confirm(confirmMessage, {
      variant: "destructive",
    });
    if (!confirmed) return;

    setBusyAction(true);
    let removedCount = 0;
    let deletedBranchCount = 0;
    let failedCount = 0;
    for (const wt of targets) {
      const isDirty = wt.dirtyCount !== null && wt.dirtyCount > 0;
      const result = await removeWorktreeCommand({
        environmentId,
        input: {
          cwd: repositoryCwd,
          path: wt.path,
          ...(isDirty || wt.prunable ? { force: true } : {}),
        },
      });
      if (result._tag === "Success") {
        removedCount++;
        if (
          deleteBranchesWithWorktree &&
          wt.branch !== null &&
          wt.branch !== overview?.defaultBranch
        ) {
          const branchRes = await deleteLocalBranchCommand({
            environmentId,
            input: { cwd: repositoryCwd, refName: wt.branch, force: false },
          });
          if (branchRes._tag === "Success") {
            deletedBranchCount++;
          }
        }
      } else {
        failedCount++;
      }
    }
    setSelectedWorktrees(new Set());
    setBusyAction(false);
    toastManager.add({
      type: failedCount > 0 ? "warning" : "success",
      title:
        deletedBranchCount > 0
          ? gt`Removed ${{ worktrees: removedCount }} worktrees and ${{ branches: deletedBranchCount }} branches`
          : gt`Removed ${{ count: removedCount }} worktrees`,
      ...(failedCount > 0
        ? {
            description: gt`${{ count: failedCount }} worktrees could not be removed.`,
          }
        : {}),
    });
    await refreshOverview();
  };

  const deleteSingleBranch = async (branch: VcsWorkspaceBranchEntry, force: boolean) => {
    if (!repositoryCwd || busyAction) return;
    const confirmMessage = force
      ? gt`Force delete unmerged local branch ${{ branch: branch.name }}? Commits unique to this branch may become unreachable.`
      : gt`Delete local branch ${{ branch: branch.name }}?`;
    const confirmed = await readLocalApi()?.dialogs.confirm(confirmMessage, {
      variant: "destructive",
    });
    if (!confirmed) return;

    setBusyAction(true);
    const result = await deleteLocalBranchCommand({
      environmentId,
      input: { cwd: repositoryCwd, refName: branch.name, ...(force ? { force: true } : {}) },
    });
    setBusyAction(false);
    if (result._tag === "Success") {
      toastManager.add({
        type: "success",
        title: gt`Deleted branch ${{ branch: branch.name }}`,
      });
      await refreshOverview();
    } else if (!isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`Could not delete branch`,
        description: toBranchActionErrorMessage(squashAtomCommandFailure(result), messages),
      });
    }
  };

  const handleBulkDeleteBranches = async (force: boolean) => {
    if (!repositoryCwd || busyAction || selectedBranches.size === 0) return;
    const targets = branches.filter(
      (branch) => selectedBranches.has(branch.name) && isBranchDeletable(branch),
    );
    if (targets.length === 0) return;
    const confirmMessage = force
      ? gt`Force delete ${{ count: targets.length }} selected local branches? Unmerged commits on these branches may become unreachable.`
      : gt`Delete ${{ count: targets.length }} selected local branches? Unmerged branches will be skipped safely.`;
    const confirmed = await readLocalApi()?.dialogs.confirm(confirmMessage, {
      variant: "destructive",
    });
    if (!confirmed) return;

    setBusyAction(true);
    let deletedCount = 0;
    let skippedCount = 0;
    for (const branch of targets) {
      const result = await deleteLocalBranchCommand({
        environmentId,
        input: { cwd: repositoryCwd, refName: branch.name, ...(force ? { force: true } : {}) },
      });
      if (result._tag === "Success") {
        deletedCount++;
      } else {
        skippedCount++;
      }
    }
    setSelectedBranches(new Set());
    setBusyAction(false);
    toastManager.add({
      type: skippedCount > 0 ? "warning" : "success",
      title: gt`Deleted ${{ count: deletedCount }} branches`,
      ...(skippedCount > 0
        ? {
            description: gt`${{ count: skippedCount }} branches were kept (unmerged or in use).`,
          }
        : {}),
    });
    await refreshOverview();
  };

  const toggleWorktreeSelection = (wtPath: string, checked: boolean) => {
    setSelectedWorktrees((prev) => {
      const next = new Set(prev);
      if (checked) next.add(wtPath);
      else next.delete(wtPath);
      return next;
    });
  };

  const toggleBranchSelection = (branchName: string, checked: boolean) => {
    setSelectedBranches((prev) => {
      const next = new Set(prev);
      if (checked) next.add(branchName);
      else next.delete(branchName);
      return next;
    });
  };

  const renderTreeNode = (item: FilteredTreeNode, depth: number) => {
    const { node, directMatch, children, descendantCount, descendantWorktreeCount } = item;
    const hasChildren = children.length > 0;
    const isCollapsed = trimmedQuery.length === 0 && collapsedNodeIds.has(node.id);
    const wt = node.worktree;
    const branch = node.branch;

    const linkedThreads =
      wt !== null
        ? (threadsByWorktree.get(normalizePathKey(wt.path)) ?? [])
        : branch !== null
          ? (threadsByBranch.get(branch.name) ?? [])
          : [];
    const hasActiveThread = linkedThreads.some((thread) => threadRuntimeIsActive(thread.runtime));
    const isDirty = wt !== null && wt.dirtyCount !== null && wt.dirtyCount > 0;
    const isContextOnlyBranch = activeTab === "worktrees" && !directMatch && wt === null;

    const showWorktreeCheckbox = canWriteSourceControl && activeTab === "worktrees" && wt !== null;
    const worktreeRemovable = wt !== null && isWorktreeRemovable(wt, linkedThreads);

    const showBranchCheckbox = canWriteSourceControl && activeTab === "branches" && branch !== null;
    const branchDeletable = branch !== null && isBranchDeletable(branch);

    const titleText = branch?.name ?? (wt?.detached ? gt`Detached HEAD` : gt`Unnamed worktree`);
    const shortSha = branch?.headSha ?? wt?.headSha ?? null;
    const ageLabel =
      branch?.committerDateIso != null
        ? formatRelativeTimeLabel(branch.committerDateIso, messages, nowMs)
        : null;

    const derivedPill =
      node.parentBranch !== null
        ? node.commitsAheadOfParent === 0
          ? gt`= ${{ parent: node.parentBranch }}`
          : node.commitsAheadOfParent !== null
            ? gt`+${{ count: node.commitsAheadOfParent }}`
            : null
        : null;

    return (
      <div key={node.id} className="min-w-0">
        <div
          className={cn(
            "group flex min-w-0 items-start gap-1.5 border-b border-border/40 px-2.5 py-2 transition-colors hover:bg-accent/30",
            isContextOnlyBranch && "bg-muted/20",
          )}
        >
          <div className="flex shrink-0 items-center gap-1 pt-0.5">
            {hasChildren ? (
              <button
                type="button"
                aria-label={isCollapsed ? gt`Expand subtree` : gt`Collapse subtree`}
                onClick={() => toggleNodeCollapsed(node.id)}
                className="inline-flex size-4 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                {isCollapsed ? (
                  <ChevronRightIcon className="size-3.5" />
                ) : (
                  <ChevronDownIcon className="size-3.5" />
                )}
              </button>
            ) : (
              <span className="inline-flex size-4 items-center justify-center text-border">
                {depth > 0 ? <span className="h-px w-2 bg-border/80" /> : null}
              </span>
            )}

            {showWorktreeCheckbox ? (
              <Checkbox
                checked={selectedWorktrees.has(wt.path)}
                disabled={!worktreeRemovable || busyAction}
                aria-label={gt`Select worktree ${{ label: wt.branch ?? wt.path }}`}
                onCheckedChange={(value) => toggleWorktreeSelection(wt.path, Boolean(value))}
              />
            ) : showBranchCheckbox ? (
              <Checkbox
                checked={selectedBranches.has(branch.name)}
                disabled={!branchDeletable || busyAction}
                aria-label={gt`Select branch ${{ branch: branch.name }}`}
                onCheckedChange={(value) => toggleBranchSelection(branch.name, Boolean(value))}
              />
            ) : null}
          </div>

          <div className="min-w-0 flex-1 space-y-1 overflow-hidden">
            <div className="flex min-w-0 items-center gap-1.5">
              <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                {node.kind === "detached-worktree" ? (
                  <GitCommitHorizontalIcon className="size-3.5 shrink-0 text-muted-foreground" />
                ) : wt !== null ? (
                  <FolderGit2Icon className="size-3.5 shrink-0 text-foreground/80" />
                ) : (
                  <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground" />
                )}

                <SharedTooltipTrigger
                  render={
                    <span
                      className={cn(
                        "min-w-0 truncate font-mono text-xs font-medium",
                        isContextOnlyBranch ? "text-muted-foreground" : "text-foreground",
                      )}
                    >
                      {titleText}
                    </span>
                  }
                  label={titleText}
                />

                {shortSha ? (
                  <span className="shrink-0 font-mono text-2xs text-muted-foreground">
                    {shortSha}
                  </span>
                ) : null}

                {hasChildren ? (
                  <span className="shrink-0 rounded-full bg-muted px-1.5 py-0 text-3xs font-medium text-muted-foreground">
                    {activeTab === "worktrees" ? descendantWorktreeCount : descendantCount}
                  </span>
                ) : null}
              </div>

              {canWriteSourceControl &&
              activeTab === "worktrees" &&
              wt !== null &&
              worktreeRemovable ? (
                <div className="flex shrink-0 items-center gap-0.5">
                  {wt.branch !== null && wt.branch !== overview?.defaultBranch ? (
                    <SharedTooltipTrigger
                      render={
                        <Button
                          variant="ghost-destructive"
                          size="micro"
                          disabled={busyAction}
                          onClick={() => void removeSingleWorktree(wt, true)}
                        >
                          <Trash2Icon aria-hidden="true" />
                          <span>
                            <T>+ Branch</T>
                          </span>
                        </Button>
                      }
                      label={gt`Remove worktree and delete merged local branch`}
                    />
                  ) : null}
                  <SharedTooltipTrigger
                    render={
                      <Button
                        variant="ghost-destructive"
                        size="icon-xs"
                        aria-label={gt`Remove worktree ${{ label: wt.branch ?? wt.path }}`}
                        disabled={busyAction}
                        onClick={() => void removeSingleWorktree(wt, false)}
                      >
                        <Trash2Icon aria-hidden="true" />
                      </Button>
                    }
                    label={isDirty ? gt`Force remove dirty worktree` : gt`Remove worktree`}
                  />
                </div>
              ) : canWriteSourceControl &&
                activeTab === "branches" &&
                branch !== null &&
                branchDeletable ? (
                <div className="flex shrink-0 items-center gap-0.5">
                  {branch.mergedIntoDefault === false ? (
                    <SharedTooltipTrigger
                      render={
                        <Button
                          variant="ghost-destructive"
                          size="micro"
                          disabled={busyAction}
                          onClick={() => void deleteSingleBranch(branch, true)}
                        >
                          <Trash2Icon aria-hidden="true" />
                          <span>
                            <T>Force</T>
                          </span>
                        </Button>
                      }
                      label={gt`Force delete unmerged branch (-D)`}
                    />
                  ) : (
                    <SharedTooltipTrigger
                      render={
                        <Button
                          variant="ghost-destructive"
                          size="icon-xs"
                          aria-label={gt`Delete local branch ${{ branch: branch.name }}`}
                          disabled={busyAction}
                          onClick={() => void deleteSingleBranch(branch, false)}
                        >
                          <Trash2Icon aria-hidden="true" />
                        </Button>
                      }
                      label={gt`Delete local branch (-d)`}
                    />
                  )}
                </div>
              ) : hasActiveThread ? (
                <Badge variant="info" size="sm">
                  <T>In use</T>
                </Badge>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {branch?.isDefault ? (
                <Badge variant="secondary" size="sm">
                  <T>Default</T>
                </Badge>
              ) : null}
              {wt?.isMain ? (
                <Badge variant="secondary" size="sm">
                  <T>Main</T>
                </Badge>
              ) : null}
              {wt?.isCurrent || (activeTab === "branches" && branch?.current) ? (
                <Badge variant="info" size="sm">
                  <T>Current</T>
                </Badge>
              ) : null}
              {activeTab === "branches" && wt !== null && !wt.isMain ? (
                <SharedTooltipTrigger
                  render={
                    <Badge variant="outline" size="sm">
                      <T>Worktree</T>
                    </Badge>
                  }
                  label={wt.path}
                />
              ) : null}
              {derivedPill ? (
                <SharedTooltipTrigger
                  render={
                    <Badge variant="outline" size="sm">
                      {derivedPill}
                    </Badge>
                  }
                  label={
                    node.commitsAheadOfParent === 0
                      ? gt`At the same commit as ${{ parent: node.parentBranch ?? "" }}`
                      : gt`${{ count: node.commitsAheadOfParent ?? 0 }} commits ahead of ${{ parent: node.parentBranch ?? "" }}`
                  }
                />
              ) : null}
              {wt?.prunable ? (
                <Badge variant="error" size="sm">
                  <T>Stale</T>
                </Badge>
              ) : null}
              {wt?.locked ? (
                <Badge variant="warning" size="sm">
                  <T>Locked</T>
                </Badge>
              ) : null}
              {(branch?.mergedIntoDefault ?? wt?.mergedIntoDefault) === true ? (
                <Badge variant="success" size="sm">
                  <T>Merged</T>
                </Badge>
              ) : null}
              {branch?.upstreamGone ? (
                <Badge variant="error" size="sm">
                  <T>Upstream gone</T>
                </Badge>
              ) : null}
              {branch?.isT3Managed ? (
                <Badge variant="outline" size="sm">
                  t3/*
                </Badge>
              ) : null}
              {isDirty ? (
                <Badge variant="warning" size="sm">
                  {gt`${plural(
                    { count: wt.dirtyCount ?? 0 },
                    {
                      one: part`${{ count: wt.dirtyCount ?? 0 }} change`,
                      other: part`${{ count: wt.dirtyCount ?? 0 }} changes`,
                    },
                  )}`}
                </Badge>
              ) : wt !== null && !wt.prunable && wt.dirtyCount === 0 ? (
                <Badge variant="outline" size="sm">
                  <T>Clean</T>
                </Badge>
              ) : null}
              {branch?.aheadCount != null && branch.aheadCount > 0 ? (
                <span className="font-mono text-2xs text-success-foreground">
                  +{branch.aheadCount}
                </span>
              ) : null}
              {branch?.behindCount != null && branch.behindCount > 0 ? (
                <span className="font-mono text-2xs text-warning-foreground">
                  -{branch.behindCount}
                </span>
              ) : null}
            </div>

            {wt !== null ? (
              <div className="flex min-w-0 items-center gap-1 overflow-hidden font-mono text-2xs text-muted-foreground">
                <MiddleTruncate value={wt.path} className="min-w-0 flex-1" />
                <CopyPathButton pathValue={wt.path} />
              </div>
            ) : branch !== null && (branch.subject || branch.upstreamRef || ageLabel) ? (
              <div className="flex min-w-0 items-center gap-2 overflow-hidden text-2xs text-muted-foreground">
                {branch.subject ? (
                  <span className="min-w-0 flex-1 truncate">{branch.subject}</span>
                ) : null}
                {branch.upstreamRef ? (
                  <span className="shrink-0 font-mono opacity-80">{branch.upstreamRef}</span>
                ) : null}
                {ageLabel ? <span className="shrink-0">{ageLabel}</span> : null}
              </div>
            ) : null}

            {wt?.prunableReason ? (
              <p className="truncate text-2xs text-destructive-foreground">{wt.prunableReason}</p>
            ) : null}

            {linkedThreads.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                {linkedThreads.slice(0, 3).map((thread) => {
                  const running = threadRuntimeIsActive(thread.runtime);
                  return (
                    <button
                      key={thread.id}
                      type="button"
                      onClick={() => openThread(thread.id)}
                      className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded border border-border/60 bg-muted/40 px-1.5 py-0.5 text-2xs text-foreground transition-colors hover:bg-accent"
                    >
                      <MessageSquareIcon className="size-3 shrink-0 text-muted-foreground" />
                      <span className="truncate">{thread.title}</span>
                      {running ? (
                        <span className="shrink-0 text-3xs text-info-foreground">
                          <T>running</T>
                        </span>
                      ) : thread.archivedAt !== null ? (
                        <span className="shrink-0 text-3xs text-muted-foreground">
                          <T>archived</T>
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        </div>

        {hasChildren && !isCollapsed ? (
          <div className={cn("min-w-0", depth < 4 && "ms-4 border-s border-border/60")}>
            {children.map((child) => renderTreeNode(child, depth + 1))}
          </div>
        ) : null}
      </div>
    );
  };

  if (!cwd) {
    return (
      <div className="flex h-full min-w-0 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
        <FolderGit2Icon className="size-6 opacity-50" />
        <p>
          <T>Select a project thread to inspect its Git worktrees and branches.</T>
        </p>
      </div>
    );
  }

  const hasSelectedUnmergedBranches = branches.some(
    (branch) => selectedBranches.has(branch.name) && branch.mergedIntoDefault === false,
  );

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-background">
      <div className="flex min-w-0 shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
          <FolderGit2Icon className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1 overflow-hidden">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-xs font-medium text-foreground">
                {projectName ?? gt`Git workspace`}
              </span>
              {overview?.defaultBranch ? (
                <Badge variant="secondary" size="sm">
                  {overview.defaultBranch}
                </Badge>
              ) : null}
            </div>
            {overview?.isRepo ? (
              <p className="truncate text-2xs text-muted-foreground">
                {gt`${plural(
                  { worktreeCount: worktrees.length },
                  {
                    one: part`${{ worktreeCount: worktrees.length }} worktree`,
                    other: part`${{ worktreeCount: worktrees.length }} worktrees`,
                  },
                )} · ${plural(
                  { branchCount: branches.length },
                  {
                    one: part`${{ branchCount: branches.length }} branch`,
                    other: part`${{ branchCount: branches.length }} branches`,
                  },
                )}`}
              </p>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {expandableIds.length > 0 ? (
            <SharedTooltipTrigger
              render={
                <Button
                  variant="ghost-muted"
                  size="icon-xs"
                  aria-label={allCollapsed ? gt`Expand all` : gt`Collapse all`}
                  onClick={toggleAllCollapsed}
                >
                  {allCollapsed ? (
                    <ChevronsUpDownIcon aria-hidden="true" />
                  ) : (
                    <ChevronsDownUpIcon aria-hidden="true" />
                  )}
                </Button>
              }
              label={allCollapsed ? gt`Expand all` : gt`Collapse all`}
            />
          ) : null}
          {canWriteSourceControl && overview?.isRepo ? (
            <SharedTooltipTrigger
              render={
                <Button
                  variant={prunableWorktreeCount > 0 ? "warning-outline" : "ghost-muted"}
                  size={prunableWorktreeCount > 0 ? "xs" : "icon-xs"}
                  aria-label={gt`Prune`}
                  disabled={busyAction}
                  onClick={() => void handlePruneWorktrees()}
                >
                  <EraserIcon aria-hidden="true" />
                  {prunableWorktreeCount > 0 ? (
                    <span>{gt`Prune (${{ count: prunableWorktreeCount }})`}</span>
                  ) : null}
                </Button>
              }
              label={gt`Run git worktree prune to remove stale metadata`}
            />
          ) : null}
          <SharedTooltipTrigger
            render={
              <Button
                variant="ghost-muted"
                size="icon-xs"
                aria-label={gt`Refresh Git workspace`}
                disabled={loading || busyAction}
                onClick={() => void refreshOverview()}
              >
                <RefreshIcon refreshing={loading} />
              </Button>
            }
            label={gt`Refresh`}
          />
        </div>
      </div>

      {loadError ? (
        <div className="m-3 flex min-w-0 items-start gap-2 rounded-md border border-destructive/30 bg-destructive/8 p-3 text-xs text-destructive-foreground">
          <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-medium">
              <T>Could not inspect Git repository</T>
            </p>
            <p className="break-words text-2xs opacity-85">{loadError}</p>
          </div>
        </div>
      ) : null}

      {overview !== null && !overview.isRepo ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
          <FolderGit2Icon className="size-6 opacity-50" />
          <p>
            <T>This folder is not a Git repository.</T>
          </p>
        </div>
      ) : (
        <>
          <div className="flex min-w-0 shrink-0 flex-col gap-2 border-b border-border/60 px-3 py-2">
            <div className="flex items-center gap-1" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "worktrees"}
                onClick={() => setActiveTab("worktrees")}
                className={cn(
                  "inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors",
                  activeTab === "worktrees"
                    ? "bg-accent text-foreground"
                    : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                )}
              >
                <FolderGit2Icon className="size-3.5 shrink-0" />
                <span>
                  <T>Worktrees</T>
                </span>
                <span className="text-2xs opacity-70">{worktrees.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "branches"}
                onClick={() => setActiveTab("branches")}
                className={cn(
                  "inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors",
                  activeTab === "branches"
                    ? "bg-accent text-foreground"
                    : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                )}
              >
                <GitBranchIcon className="size-3.5 shrink-0" />
                <span>
                  <T>Local branches</T>
                </span>
                <span className="text-2xs opacity-70">{branches.length}</span>
              </button>
            </div>

            <div className="relative flex min-w-0 items-center">
              <SearchIcon className="pointer-events-none absolute start-2.5 size-3.5 text-muted-foreground" />
              <div className="w-full min-w-0 [&_input]:ps-8 [&_input]:pe-7">
                <Input
                  size="sm"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder={
                    activeTab === "worktrees"
                      ? gt`Filter worktrees by branch, path, or thread...`
                      : gt`Filter branches by name, upstream, or commit...`
                  }
                />
              </div>
              {searchQuery.length > 0 ? (
                <div className="absolute end-1">
                  <Button
                    variant="ghost-muted"
                    size="icon-micro"
                    aria-label={gt`Clear search`}
                    onClick={() => setSearchQuery("")}
                  >
                    <XIcon aria-hidden="true" />
                  </Button>
                </div>
              ) : null}
            </div>

            {activeTab === "worktrees" ? (
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      { id: "all", label: msg("All"), count: worktrees.length },
                      {
                        id: "cleanable",
                        label: msg("Cleanable"),
                        count: cleanableWorktrees.length,
                      },
                      { id: "dirty", label: msg("Dirty"), count: dirtyWorktreeCount },
                      { id: "stale", label: msg("Stale"), count: prunableWorktreeCount },
                    ] as const
                  ).map((chip) => (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => setWorktreeFilter(chip.id)}
                      className={cn(
                        "inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-2xs transition-colors",
                        worktreeFilter === chip.id
                          ? "border-primary/40 bg-primary/10 font-medium text-foreground"
                          : "border-border/60 text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                      )}
                    >
                      <span>{messages(chip.label)}</span>
                      <span className="opacity-70">{chip.count}</span>
                    </button>
                  ))}
                </div>
                {canWriteSourceControl && cleanableWorktrees.length > 0 ? (
                  <Button
                    variant="ghost-muted"
                    size="micro"
                    onClick={() =>
                      setSelectedWorktrees(new Set(cleanableWorktrees.map((wt) => wt.path)))
                    }
                  >
                    <T>Select cleanable</T>
                  </Button>
                ) : null}
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      { id: "all", label: msg("All"), count: branches.length },
                      {
                        id: "merged",
                        label: msg("Merged"),
                        count: branches.filter((branch) => branch.mergedIntoDefault === true)
                          .length,
                      },
                      {
                        id: "gone",
                        label: msg("Upstream gone"),
                        count: branches.filter((branch) => branch.upstreamGone).length,
                      },
                      {
                        id: "t3",
                        label: msg("t3/*"),
                        count: branches.filter((branch) => branch.isT3Managed).length,
                      },
                      {
                        id: "unused",
                        label: msg("Unused"),
                        count: branches.filter((branch) => isBranchDeletable(branch)).length,
                      },
                    ] as const
                  ).map((chip) => (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => setBranchFilter(chip.id)}
                      className={cn(
                        "inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-2xs transition-colors",
                        branchFilter === chip.id
                          ? "border-primary/40 bg-primary/10 font-medium text-foreground"
                          : "border-border/60 text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                      )}
                    >
                      <span>{messages(chip.label)}</span>
                      <span className="opacity-70">{chip.count}</span>
                    </button>
                  ))}
                </div>
                {canWriteSourceControl ? (
                  <div className="flex flex-wrap items-center gap-1">
                    {mergedDeletableBranches.length > 0 ? (
                      <Button
                        variant="ghost-muted"
                        size="micro"
                        onClick={() =>
                          setSelectedBranches(
                            new Set(mergedDeletableBranches.map((branch) => branch.name)),
                          )
                        }
                      >
                        <T>Select merged</T>
                      </Button>
                    ) : null}
                    {goneDeletableBranches.length > 0 ? (
                      <Button
                        variant="ghost-muted"
                        size="micro"
                        onClick={() =>
                          setSelectedBranches(
                            new Set(goneDeletableBranches.map((branch) => branch.name)),
                          )
                        }
                      >
                        <T>Select gone</T>
                      </Button>
                    ) : null}
                    {t3DeletableBranches.length > 0 ? (
                      <Button
                        variant="ghost-muted"
                        size="micro"
                        onClick={() =>
                          setSelectedBranches(
                            new Set(t3DeletableBranches.map((branch) => branch.name)),
                          )
                        }
                      >
                        <T>Select t3/*</T>
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            )}
          </div>

          {activeTab === "worktrees" && selectedWorktrees.size > 0 && canWriteSourceControl ? (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-accent/35 px-3 py-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-medium">
                  <T>
                    <Var>{selectedWorktrees.size}</Var> selected
                  </T>
                </span>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-2xs text-muted-foreground">
                  <Checkbox
                    checked={deleteBranchesWithWorktree}
                    onCheckedChange={(checked) => setDeleteBranchesWithWorktree(Boolean(checked))}
                  />
                  <span>
                    <T>Also delete merged branches</T>
                  </span>
                </label>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="ghost-muted"
                  size="xs"
                  disabled={busyAction}
                  onClick={() => setSelectedWorktrees(new Set())}
                >
                  <T>Clear</T>
                </Button>
                <Button
                  variant="destructive"
                  size="xs"
                  disabled={busyAction}
                  onClick={() => void handleBulkRemoveWorktrees()}
                >
                  <Trash2Icon aria-hidden="true" />
                  <span>
                    <T>Remove selected</T>
                  </span>
                </Button>
              </div>
            </div>
          ) : null}

          {activeTab === "branches" && selectedBranches.size > 0 && canWriteSourceControl ? (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-accent/35 px-3 py-2">
              <span className="text-xs font-medium">
                <T>
                  <Var>{selectedBranches.size}</Var> selected
                </T>
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="ghost-muted"
                  size="xs"
                  disabled={busyAction}
                  onClick={() => setSelectedBranches(new Set())}
                >
                  <T>Clear</T>
                </Button>
                <Button
                  variant="destructive-outline"
                  size="xs"
                  disabled={busyAction}
                  onClick={() => void handleBulkDeleteBranches(false)}
                >
                  <Trash2Icon aria-hidden="true" />
                  <span>
                    <T>Delete safe</T>
                  </span>
                </Button>
                {hasSelectedUnmergedBranches ? (
                  <Button
                    variant="destructive"
                    size="xs"
                    disabled={busyAction}
                    onClick={() => void handleBulkDeleteBranches(true)}
                  >
                    <Trash2Icon aria-hidden="true" />
                    <span>
                      <T>Force delete</T>
                    </span>
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden">
            {filteredTree.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted-foreground">
                {loading ? (
                  activeTab === "worktrees" ? (
                    <T>Loading worktrees…</T>
                  ) : (
                    <T>Loading local branches…</T>
                  )
                ) : activeTab === "worktrees" ? (
                  <T>No matching worktrees.</T>
                ) : (
                  <T>No matching local branches.</T>
                )}
              </div>
            ) : (
              <div className="min-w-0">{filteredTree.map((item) => renderTreeNode(item, 0))}</div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
