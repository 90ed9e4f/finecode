import type {
  EnvironmentId,
  FineSkillDetailResult,
  FineSkillOrigin,
  FineSkillRecord,
  FineSkillScope,
  FineSkillSourceKind,
  FineSkillSyncMode,
  FineSkillsOverviewResult,
} from "@t3tools/contracts";
import { useSearch } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  AlertTriangleIcon,
  BlocksIcon,
  CheckCircle2Icon,
  FolderOpenIcon,
  LayersIcon,
  Link2Icon,
  RefreshCwIcon,
  SearchIcon,
  Settings2Icon,
  ShieldAlertIcon,
  TagIcon,
  WrenchIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { useOpenInPreferredEditor } from "~/editorPreferences";
import { isElectron } from "~/env";
import { useProjects } from "~/state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { usePreparedConnection } from "~/state/session";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import {
  callSkillAdopt,
  callSkillDelete,
  callSkillDetail,
  callSkillToggleTarget,
  callSkillUpdateFromSource,
  callSkillUpdateMetadata,
  callSkillsDeleteTarget,
  callSkillsDoctorFix,
  callSkillsOverview,
  callSkillsUpdateCategories,
  callSkillsUpdateConfig,
  callSkillsUpsertTarget,
} from "./finecodeClient";
import { formatDoctorIssueKind, formatDoctorIssueMessage } from "./skillDoctorCopy";
import { SkillsAdoptDialog } from "./SkillsAdoptDialog";
import { SkillsCategoriesDialog } from "./SkillsCategoriesDialog";
import { SkillsDetailPanel } from "./SkillsDetailPanel";
import { SkillsSettingsDialog } from "./SkillsSettingsDialog";

export interface SkillsPageSearch {
  readonly view?: "skills" | "doctor";
  readonly adopt?: boolean;
}

type OriginFilter = "all" | FineSkillOrigin | "issues";

export function SkillsPage() {
  const search = useSearch({ from: "/_chat/skills" });
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const environmentId: EnvironmentId | null =
    primaryEnvironmentId ?? environments[0]?.environmentId ?? null;

  if (environmentId === null) {
    return (
      <SidebarInset className="flex h-full min-h-0 flex-col overflow-hidden">
        <WorkspacePageHeader electron={isElectron}>
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <BlocksIcon className="size-4" />
            <span>
              <T>Local skills</T>
            </span>
          </div>
        </WorkspacePageHeader>
        <div className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">
          <T>Connect to a local FineCode environment to manage local skills.</T>
        </div>
      </SidebarInset>
    );
  }

  return (
    <SkillsPageContent
      environmentId={environmentId}
      initialOpenAdopt={search.adopt === true}
      initialView={search.view === "doctor" ? "doctor" : "skills"}
    />
  );
}

function SkillsPageContent({
  environmentId,
  initialView,
  initialOpenAdopt,
}: {
  readonly environmentId: EnvironmentId;
  readonly initialView: "skills" | "doctor";
  readonly initialOpenAdopt: boolean;
}) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const { environments } = useEnvironments();
  const environment = environments.find((env) => env.environmentId === environmentId);
  const availableEditors = environment?.serverConfig?.availableEditors ?? [];
  const openInPreferredEditor = useOpenInPreferredEditor(environmentId, availableEditors);
  const projects = useProjects().filter(
    (project) => project.environmentId === environmentId && !project.archivedAt,
  );

  const [scope, setScope] = useState<FineSkillScope>("user");
  const [selectedProjectCwd, setSelectedProjectCwd] = useState<string>(
    projects[0]?.workspaceRoot ?? "",
  );
  const [overviewState, setOverviewState] = useState<{
    readonly key: string;
    readonly data: FineSkillsOverviewResult | null;
    readonly error: string | null;
  }>({ key: "", data: null, error: null });
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);

  const [rightView, setRightView] = useState<"skills" | "doctor">(initialView);
  const [originFilter, setOriginFilter] = useState<OriginFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [detailState, setDetailState] = useState<{
    readonly key: string;
    readonly data: FineSkillDetailResult | null;
  }>({ key: "", data: null });

  const [adoptOpen, setAdoptOpen] = useState(initialOpenAdopt);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [categoriesOpen, setCategoriesOpen] = useState(false);

  const effectiveWorkspaceRoot =
    scope === "project" ? selectedProjectCwd || projects[0]?.workspaceRoot || "" : undefined;
  const overviewKey = `${scope}::${effectiveWorkspaceRoot ?? ""}`;
  const missingProject = scope === "project" && !effectiveWorkspaceRoot;

  const overview = !missingProject && overviewState.key === overviewKey ? overviewState.data : null;
  const errorText = missingProject
    ? gt`Add at least one project in FineCode before switching to project scope.`
    : overviewState.key === overviewKey
      ? overviewState.error
      : null;
  const loading =
    manualRefreshing || (prepared !== null && !missingProject && overviewState.key !== overviewKey);

  const applyOverview = (nextOverview: FineSkillsOverviewResult) => {
    setOverviewState({ key: overviewKey, data: nextOverview, error: null });
    setSelectedSlug((prev) => {
      if (prev && nextOverview.skills.some((item) => item.slug === prev)) return prev;
      return nextOverview.skills[0]?.slug ?? null;
    });
  };

  const refreshOverview = async () => {
    if (!prepared || missingProject) return;
    setManualRefreshing(true);
    const outcome = await callSkillsOverview(prepared, {
      scope,
      ...(effectiveWorkspaceRoot ? { workspaceRoot: effectiveWorkspaceRoot } : {}),
    });
    setManualRefreshing(false);
    if (!outcome.ok) {
      setOverviewState({ key: overviewKey, data: null, error: outcome.error });
      return;
    }
    applyOverview(outcome.value);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads skills inventory from local server when connection or scope changes
  useEffect(() => {
    let cancelled = false;
    if (!prepared || missingProject) return;
    void callSkillsOverview(prepared, {
      scope,
      ...(effectiveWorkspaceRoot ? { workspaceRoot: effectiveWorkspaceRoot } : {}),
    }).then((outcome) => {
      if (cancelled) return;
      if (!outcome.ok) {
        setOverviewState({ key: overviewKey, data: null, error: outcome.error });
        return;
      }
      setOverviewState({ key: overviewKey, data: outcome.value, error: null });
      setSelectedSlug((prev) => {
        if (prev && outcome.value.skills.some((item) => item.slug === prev)) return prev;
        return outcome.value.skills[0]?.slug ?? null;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [prepared, scope, effectiveWorkspaceRoot, missingProject, overviewKey]);

  const selectedSkill: FineSkillRecord | null =
    overview?.skills.find((item) => item.slug === selectedSlug) ?? null;
  const selectedSkillSlug = selectedSkill?.slug ?? null;
  const selectedSkillPath = selectedSkill?.canonicalPath ?? null;
  const detailKey = selectedSkillSlug
    ? `${overviewKey}::${selectedSkillSlug}::${selectedSkillPath ?? ""}`
    : "";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads selected SKILL.md preview and file list from server
  useEffect(() => {
    let cancelled = false;
    if (!prepared || !selectedSkillSlug) return;
    void callSkillDetail(prepared, {
      slug: selectedSkillSlug,
      scope,
      ...(effectiveWorkspaceRoot ? { workspaceRoot: effectiveWorkspaceRoot } : {}),
      ...(selectedSkillPath ? { sourcePath: selectedSkillPath } : {}),
    }).then((outcome) => {
      if (cancelled) return;
      setDetailState({
        key: detailKey,
        data: outcome.ok ? outcome.value : null,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [prepared, selectedSkillSlug, selectedSkillPath, scope, effectiveWorkspaceRoot, detailKey]);

  const detail = detailKey && detailState.key === detailKey ? detailState.data : null;
  const detailLoading = Boolean(prepared && selectedSkillSlug && detailState.key !== detailKey);

  const handleOpenPath = (targetPath: string) => {
    if (!targetPath) return;
    void openInPreferredEditor(targetPath);
  };

  const handleToggleTarget = async (targetId: string, enabled: boolean) => {
    if (!prepared || !selectedSkill) return;
    setBusy(true);
    const outcome = await callSkillToggleTarget(prepared, {
      slug: selectedSkill.slug,
      targetIds: [targetId],
      enabled,
      scope,
      ...(effectiveWorkspaceRoot ? { workspaceRoot: effectiveWorkspaceRoot } : {}),
    });
    setBusy(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Sync failed`,
        description: outcome.error,
      });
      return;
    }
    applyOverview(outcome.value);
    toastManager.add({
      type: "success",
      title: enabled ? gt`Skill linked via symlink` : gt`Skill link removed`,
    });
  };

  const handleSyncAllDetected = async () => {
    if (!prepared || !selectedSkill || !overview) return;
    const candidateTargetIds = overview.targets
      .filter((target) => {
        if (!target.detected || !target.followsSymlinks) return false;
        if (scope === "project" && !target.projectRelativeDir) return false;
        const binding = selectedSkill.bindings.find((b) => b.targetId === target.id);
        return binding?.kind !== "inherited";
      })
      .map((target) => target.id);

    if (candidateTargetIds.length === 0) {
      toastManager.add({ type: "info", title: gt`No additional detected tools need linking` });
      return;
    }
    setBusy(true);
    const outcome = await callSkillToggleTarget(prepared, {
      slug: selectedSkill.slug,
      targetIds: candidateTargetIds,
      enabled: true,
      scope,
      ...(effectiveWorkspaceRoot ? { workspaceRoot: effectiveWorkspaceRoot } : {}),
    });
    setBusy(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Batch sync failed`,
        description: outcome.error,
      });
      return;
    }
    applyOverview(outcome.value);
    toastManager.add({
      type: "success",
      title: gt`Linked across ${{ count: candidateTargetIds.length }} detected tools`,
    });
  };

  const handleAdoptAllSafe = async () => {
    if (!prepared) return;
    setBusy(true);
    const outcome = await callSkillAdopt(prepared, {
      scope,
      ...(effectiveWorkspaceRoot ? { workspaceRoot: effectiveWorkspaceRoot } : {}),
      convertDuplicatesToSymlink: true,
    });
    setBusy(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Deduplication failed`,
        description: outcome.error,
      });
      return;
    }
    applyOverview(outcome.value.overview);
    toastManager.add({
      type: "success",
      title: gt`Adopted ${{ adopted: outcome.value.adoptedSlugs.length }} skills and replaced ${{ replaced: outcome.value.replacedCopies }} copies with symlinks`,
      ...(outcome.value.backupPath
        ? { description: gt`Backup saved to ${{ path: outcome.value.backupPath }}` }
        : {}),
    });
  };

  const handleAdoptOne = async (slug: string, preferredSourcePath: string) => {
    if (!prepared) return;
    setBusy(true);
    const outcome = await callSkillAdopt(prepared, {
      slug,
      preferredSourcePath,
      scope,
      ...(effectiveWorkspaceRoot ? { workspaceRoot: effectiveWorkspaceRoot } : {}),
      convertDuplicatesToSymlink: true,
    });
    setBusy(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Adopt failed`,
        description: outcome.error,
      });
      return;
    }
    applyOverview(outcome.value.overview);
    setSelectedSlug(slug);
    toastManager.add({
      type: "success",
      title: gt`Adopted ${{ slug }} into central store with symlinks`,
      ...(outcome.value.backupPath
        ? { description: gt`Backup saved to ${{ path: outcome.value.backupPath }}` }
        : {}),
    });
  };

  const handleDeleteSkill = async (slug: string) => {
    if (!prepared) return;
    setBusy(true);
    const outcome = await callSkillDelete(prepared, {
      slug,
      scope,
      ...(effectiveWorkspaceRoot ? { workspaceRoot: effectiveWorkspaceRoot } : {}),
      removeTargetLinks: true,
    });
    setBusy(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Delete failed`,
        description: outcome.error,
      });
      return;
    }
    applyOverview(outcome.value);
    setSelectedSlug(outcome.value.skills[0]?.slug ?? null);
    toastManager.add({
      type: "success",
      title: gt`Deleted ${{ slug }} and removed linked symlinks`,
    });
  };

  const handleFixDoctorIssue = async (issueId?: string) => {
    if (!prepared) return;
    setBusy(true);
    const outcome = await callSkillsDoctorFix(prepared, {
      ...(issueId ? { issueId } : {}),
      scope,
      ...(effectiveWorkspaceRoot ? { workspaceRoot: effectiveWorkspaceRoot } : {}),
    });
    setBusy(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Fix failed`,
        description: outcome.error,
      });
      return;
    }
    applyOverview(outcome.value.overview);
    toastManager.add({
      type: "success",
      title: gt`Fixed ${{ count: outcome.value.fixedCount }} health check issues`,
      ...(outcome.value.backupPath
        ? { description: gt`Backup saved to ${{ path: outcome.value.backupPath }}` }
        : {}),
    });
  };

  const handleSaveConfig = async (input: {
    readonly storeDir: string;
    readonly defaultSyncMode: FineSkillSyncMode;
  }) => {
    if (!prepared) return;
    setBusy(true);
    const outcome = await callSkillsUpdateConfig(prepared, {
      storeDir: input.storeDir,
      defaultSyncMode: input.defaultSyncMode,
      scope,
      ...(effectiveWorkspaceRoot ? { workspaceRoot: effectiveWorkspaceRoot } : {}),
    });
    setBusy(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Failed to save store config`,
        description: outcome.error,
      });
      return;
    }
    applyOverview(outcome.value);
    toastManager.add({ type: "success", title: gt`Central skills store config updated` });
  };

  const handleAddCustomTarget = async (input: {
    readonly label: string;
    readonly userDir: string;
    readonly projectRelativeDir: string;
    readonly followsSymlinks: boolean;
  }): Promise<boolean> => {
    if (!prepared) return false;
    setBusy(true);
    const outcome = await callSkillsUpsertTarget(prepared, {
      ...input,
      scope,
      ...(effectiveWorkspaceRoot ? { workspaceRoot: effectiveWorkspaceRoot } : {}),
    });
    setBusy(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Failed to add target`,
        description: outcome.error,
      });
      return false;
    }
    applyOverview(outcome.value);
    toastManager.add({
      type: "success",
      title: gt`Added target ${{ label: input.label }}`,
    });
    return true;
  };

  const handleDeleteCustomTarget = async (targetId: string) => {
    if (!prepared) return;
    setBusy(true);
    const outcome = await callSkillsDeleteTarget(prepared, {
      targetId,
      scope,
      ...(effectiveWorkspaceRoot ? { workspaceRoot: effectiveWorkspaceRoot } : {}),
    });
    setBusy(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Failed to remove target`,
        description: outcome.error,
      });
      return;
    }
    applyOverview(outcome.value);
    toastManager.add({ type: "success", title: gt`Removed custom target` });
  };

  const handleUpdateSkillMetadata = async (input: {
    readonly displayName?: string | null;
    readonly note?: string | null;
    readonly categoryId?: string | null;
    readonly sourceKind?: FineSkillSourceKind | null;
    readonly sourceLabel?: string | null;
    readonly sourceUrl?: string | null;
    readonly sourceSubpath?: string | null;
    readonly sourceRef?: string | null;
  }) => {
    if (!prepared || !selectedSkill) return;
    setBusy(true);
    const outcome = await callSkillUpdateMetadata(prepared, {
      slug: selectedSkill.slug,
      ...input,
      scope,
      ...(effectiveWorkspaceRoot ? { workspaceRoot: effectiveWorkspaceRoot } : {}),
    });
    setBusy(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Failed to update skill info`,
        description: outcome.error,
      });
      return;
    }
    applyOverview(outcome.value);
    toastManager.add({ type: "success", title: gt`Skill info updated` });
  };

  const handleUpdateSkillFromSource = async () => {
    if (!prepared || !selectedSkill) return;
    setBusy(true);
    const outcome = await callSkillUpdateFromSource(prepared, {
      slug: selectedSkill.slug,
      scope,
      ...(effectiveWorkspaceRoot ? { workspaceRoot: effectiveWorkspaceRoot } : {}),
    });
    setBusy(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`GitHub update failed`,
        description: outcome.error,
      });
      return;
    }
    applyOverview(outcome.value.overview);
    if (outcome.value.updated) {
      toastManager.add({
        type: "success",
        title: outcome.value.commitSha
          ? gt`Updated from GitHub (${{ commit: outcome.value.commitSha }})`
          : gt`Updated from GitHub`,
        ...(outcome.value.backupPath
          ? { description: gt`Backup saved to ${{ path: outcome.value.backupPath }}` }
          : {}),
      });
    } else {
      toastManager.add({
        type: "info",
        title: gt`Skill is already up to date`,
      });
    }
  };

  const handleSaveCategories = async (
    nextCategories: ReadonlyArray<{ readonly id?: string; readonly name: string }>,
  ): Promise<boolean> => {
    if (!prepared) return false;
    setBusy(true);
    const outcome = await callSkillsUpdateCategories(prepared, {
      categories: nextCategories,
      scope,
      ...(effectiveWorkspaceRoot ? { workspaceRoot: effectiveWorkspaceRoot } : {}),
    });
    setBusy(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Failed to save categories`,
        description: outcome.error,
      });
      return false;
    }
    applyOverview(outcome.value);
    if (
      categoryFilter !== "all" &&
      categoryFilter !== "uncategorized" &&
      !outcome.value.categories.some((c) => c.id === categoryFilter)
    ) {
      setCategoryFilter("all");
    }
    toastManager.add({ type: "success", title: gt`Skill categories saved` });
    return true;
  };

  const allSkills = overview?.skills ?? [];
  const categories = overview?.categories ?? [];
  const categoryNameById = new Map(categories.map((c) => [c.id, c.name]));
  const countByCategoryId = new Map<string, number>();
  let uncategorizedCount = 0;
  for (const skill of allSkills) {
    if (skill.categoryId && categoryNameById.has(skill.categoryId)) {
      countByCategoryId.set(skill.categoryId, (countByCategoryId.get(skill.categoryId) ?? 0) + 1);
    } else {
      uncategorizedCount += 1;
    }
  }
  const doctorIssues = overview?.doctorIssues ?? [];
  const duplicateGroups = overview?.duplicateGroups ?? [];
  const fixableIssueCount = doctorIssues.filter((issue) => issue.fixable).length;

  const issueCountBySlug = new Map<string, number>();
  for (const issue of doctorIssues) {
    issueCountBySlug.set(issue.slug, (issueCountBySlug.get(issue.slug) ?? 0) + 1);
  }

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredSkills = allSkills.filter((skill) => {
    if (originFilter === "issues") {
      if (
        (issueCountBySlug.get(skill.slug) ?? 0) === 0 &&
        !skill.hasConflict &&
        skill.duplicateCount === 0
      ) {
        return false;
      }
    } else if (originFilter !== "all" && skill.origin !== originFilter) {
      return false;
    }
    if (categoryFilter === "uncategorized") {
      if (skill.categoryId && categoryNameById.has(skill.categoryId)) {
        return false;
      }
    } else if (categoryFilter !== "all" && skill.categoryId !== categoryFilter) {
      return false;
    }
    if (!normalizedQuery) return true;
    return (
      skill.name.toLowerCase().includes(normalizedQuery) ||
      skill.slug.toLowerCase().includes(normalizedQuery) ||
      skill.description.toLowerCase().includes(normalizedQuery) ||
      (skill.displayName?.toLowerCase().includes(normalizedQuery) ?? false) ||
      (skill.note?.toLowerCase().includes(normalizedQuery) ?? false) ||
      (skill.source.label?.toLowerCase().includes(normalizedQuery) ?? false) ||
      (skill.source.url?.toLowerCase().includes(normalizedQuery) ?? false) ||
      skill.source.kind.toLowerCase().includes(normalizedQuery)
    );
  });

  const managedCount = allSkills.filter((s) => s.origin === "managed").length;
  const symlinkedSkillCount = allSkills.filter((s) =>
    s.bindings.some((b) => b.kind === "symlink"),
  ).length;
  const selectedSkillIssues = selectedSkill
    ? doctorIssues.filter((issue) => issue.slug === selectedSkill.slug)
    : [];

  return (
    <SidebarInset className="flex h-full min-h-0 flex-col overflow-hidden">
      <WorkspacePageHeader className="justify-between border-b border-border" electron={isElectron}>
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <BlocksIcon className="size-4 text-primary" />
            <span>
              <T>Local skills</T>
            </span>
          </div>

          <div className="flex items-center gap-1 rounded-md border border-border bg-muted/40 p-0.5">
            <Button
              onClick={() => setScope("user")}
              size="xs"
              variant={scope === "user" ? "secondary" : "ghost"}
            >
              <T>Global (User)</T>
            </Button>
            <Button
              onClick={() => {
                if (!selectedProjectCwd && projects[0]?.workspaceRoot) {
                  setSelectedProjectCwd(projects[0].workspaceRoot);
                }
                setScope("project");
              }}
              size="xs"
              variant={scope === "project" ? "secondary" : "ghost"}
            >
              <T>Project</T>
            </Button>
          </div>

          {scope === "project" ? (
            <div className="w-56">
              <Select
                onValueChange={(value) => {
                  if (typeof value === "string") setSelectedProjectCwd(value);
                }}
                value={effectiveWorkspaceRoot ?? ""}
              >
                <SelectTrigger size="sm">
                  <SelectValue placeholder={gt`Select project workspace`} />
                </SelectTrigger>
                <SelectPopup>
                  {projects.map((project) => (
                    <SelectItem key={project.id} value={project.workspaceRoot}>
                      {project.title}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            onClick={() => setAdoptOpen(true)}
            size="xs"
            variant={duplicateGroups.length > 0 ? "default" : "outline"}
          >
            <LayersIcon />
            <span>
              {duplicateGroups.length > 0 ? (
                <T>
                  Adopt &amp; dedupe (<Var>{duplicateGroups.length}</Var>)
                </T>
              ) : (
                <T>Adopt &amp; dedupe</T>
              )}
            </span>
          </Button>
          <Button
            onClick={() => setRightView(rightView === "doctor" ? "skills" : "doctor")}
            size="xs"
            variant={
              rightView === "doctor" ? "secondary" : doctorIssues.length > 0 ? "outline" : "ghost"
            }
          >
            <ShieldAlertIcon />
            <span>
              {doctorIssues.length > 0 ? (
                <T>
                  Doctor (<Var>{doctorIssues.length}</Var>)
                </T>
              ) : (
                <T>Doctor</T>
              )}
            </span>
          </Button>
          <Button onClick={() => setSettingsOpen(true)} size="xs" variant="outline">
            <Settings2Icon />
            <span>
              <T>Store &amp; targets</T>
            </span>
          </Button>
          <Button
            aria-label={gt`Refresh skills`}
            disabled={loading}
            onClick={() => void refreshOverview()}
            size="icon-xs"
            variant="ghost"
          >
            <RefreshCwIcon className={loading ? "animate-spin" : undefined} />
          </Button>
        </div>
      </WorkspacePageHeader>

      {overview ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/20 px-4 py-2 text-xs">
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <Link2Icon className="size-3.5 shrink-0 text-primary" />
              <span className="shrink-0">
                <T>Central store:</T>
              </span>
              <code className="truncate font-mono text-foreground">{overview.config.storeDir}</code>
            </span>
            <span>
              <T>
                <Var>{allSkills.length}</Var> total
              </T>
            </span>
            <span>
              <T>
                <Var>{managedCount}</Var> managed
              </T>
            </span>
            <span>
              <T>
                <Var>{symlinkedSkillCount}</Var> symlinked
              </T>
            </span>
            {duplicateGroups.length > 0 ? (
              <span className="text-warning-foreground">
                <T>
                  <Var>{duplicateGroups.length}</Var> duplicate groups
                </T>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-success-foreground">
                <CheckCircle2Icon className="size-3.5" />
                <span>
                  <T>Zero duplicates</T>
                </span>
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <Button onClick={() => setSettingsOpen(true)} size="micro" variant="outline">
              <Settings2Icon />
              <span>
                <T>Change directory</T>
              </span>
            </Button>
            <Button
              onClick={() => handleOpenPath(overview.config.storeDir)}
              size="micro"
              variant="ghost"
            >
              <FolderOpenIcon />
              <span>
                <T>Open store</T>
              </span>
            </Button>
          </div>
        </div>
      ) : null}

      {errorText ? (
        <div className="m-4 flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-xs text-destructive-foreground">
          <AlertTriangleIcon className="size-4 shrink-0" />
          <span>{errorText}</span>
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <aside className="flex w-80 shrink-0 flex-col border-r border-border bg-card/40">
          <div className="shrink-0 space-y-2 border-b border-border p-3">
            <InputGroup>
              <InputGroupAddon align="inline-start">
                <SearchIcon className="size-3.5 text-muted-foreground" />
              </InputGroupAddon>
              <InputGroupInput
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={gt`Search skills by name or description...`}
                size="sm"
                value={searchQuery}
              />
            </InputGroup>
            <div className="flex flex-wrap items-center gap-1">
              <Button
                onClick={() => setOriginFilter("all")}
                size="micro"
                variant={originFilter === "all" ? "secondary" : "ghost"}
              >
                <T>All</T>
              </Button>
              <Button
                onClick={() => setOriginFilter("managed")}
                size="micro"
                variant={originFilter === "managed" ? "secondary" : "ghost"}
              >
                <T>Managed</T>
              </Button>
              <Button
                onClick={() => setOriginFilter("unmanaged")}
                size="micro"
                variant={originFilter === "unmanaged" ? "secondary" : "ghost"}
              >
                <T>Unmanaged</T>
              </Button>
              <Button
                onClick={() => setOriginFilter("builtin")}
                size="micro"
                variant={originFilter === "builtin" ? "secondary" : "ghost"}
              >
                <T>Built-in</T>
              </Button>
              <Button
                onClick={() => setOriginFilter("issues")}
                size="micro"
                variant={originFilter === "issues" ? "secondary" : "ghost"}
              >
                <T context="skills health check filter">Issues</T>
              </Button>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="min-w-0 flex-1">
                <Select
                  onValueChange={(value) => {
                    if (typeof value === "string") setCategoryFilter(value);
                  }}
                  value={categoryFilter}
                >
                  <SelectTrigger size="sm">
                    <SelectValue>
                      {categoryFilter === "all" ? (
                        <T>
                          All categories (<Var>{allSkills.length}</Var>)
                        </T>
                      ) : categoryFilter === "uncategorized" ? (
                        <T>
                          Uncategorized (<Var>{uncategorizedCount}</Var>)
                        </T>
                      ) : (
                        `${categoryNameById.get(categoryFilter) ?? categoryFilter} (${countByCategoryId.get(categoryFilter) ?? 0})`
                      )}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value="all">
                      <T>
                        All categories (<Var>{allSkills.length}</Var>)
                      </T>
                    </SelectItem>
                    {categories.map((cat) => (
                      <SelectItem key={cat.id} value={cat.id}>
                        {cat.name} ({countByCategoryId.get(cat.id) ?? 0})
                      </SelectItem>
                    ))}
                    <SelectItem value="uncategorized">
                      <T>
                        Uncategorized (<Var>{uncategorizedCount}</Var>)
                      </T>
                    </SelectItem>
                  </SelectPopup>
                </Select>
              </div>
              <Button
                aria-label={gt`Manage categories`}
                onClick={() => setCategoriesOpen(true)}
                size="xs"
                variant="outline"
              >
                <TagIcon />
                <span>
                  <T>Categories</T>
                </span>
              </Button>
            </div>
          </div>

          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
            {loading && !overview ? (
              <div className="py-10 text-center text-xs text-muted-foreground">
                <T>Scanning local skills...</T>
              </div>
            ) : filteredSkills.length === 0 ? (
              <div className="space-y-2 py-10 text-center text-xs text-muted-foreground">
                <div>
                  <T>No skills match the current filter.</T>
                </div>
                {overview ? (
                  <div className="px-4 text-2xs leading-relaxed">
                    <T>
                      Place skill folders inside{" "}
                      <code className="font-mono">
                        <Var>{overview.config.storeDir}</Var>
                      </code>{" "}
                      or click Adopt &amp; dedupe to import existing CLI skills.
                    </T>
                  </div>
                ) : null}
              </div>
            ) : (
              filteredSkills.map((skill) => {
                const isSelected = rightView === "skills" && selectedSlug === skill.slug;
                const linkedCount = skill.bindings.filter(
                  (b) => b.kind === "symlink" || b.kind === "inherited",
                ).length;
                const skillIssueCount = issueCountBySlug.get(skill.slug) ?? 0;

                return (
                  <button
                    className={`w-full rounded-lg border px-3 py-2.5 text-left transition-colors ${
                      isSelected
                        ? "border-primary/50 bg-primary/10"
                        : "border-transparent hover:bg-muted/60"
                    }`}
                    key={skill.slug}
                    onClick={() => {
                      setSelectedSlug(skill.slug);
                      setRightView("skills");
                    }}
                    type="button"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium text-foreground">
                        {skill.displayName ?? skill.name}
                      </span>
                      <div className="flex shrink-0 items-center gap-1">
                        {skillIssueCount > 0 || skill.hasConflict ? (
                          <Badge size="sm" variant="warning">
                            {skill.hasConflict ? (
                              <T>Conflict</T>
                            ) : (
                              <T>
                                <Var>{skillIssueCount}</Var> alerts
                              </T>
                            )}
                          </Badge>
                        ) : null}
                        {skill.origin === "unmanaged" ? (
                          <Badge size="sm" variant="outline">
                            <T>Unmanaged</T>
                          </Badge>
                        ) : skill.origin === "builtin" ? (
                          <Badge size="sm" variant="info">
                            <T>Built-in</T>
                          </Badge>
                        ) : null}
                      </div>
                    </div>
                    {skill.note || skill.description ? (
                      <div className="mt-1 line-clamp-2 text-2xs leading-snug text-muted-foreground">
                        {skill.note ?? skill.description}
                      </div>
                    ) : null}
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-2xs text-muted-foreground">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate font-mono">${skill.slug}</span>
                        {skill.categoryId && categoryNameById.has(skill.categoryId) ? (
                          <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-2xs text-muted-foreground">
                            {categoryNameById.get(skill.categoryId)}
                          </span>
                        ) : null}
                        {skill.source.kind === "github" ? (
                          <span className="shrink-0 rounded bg-info/15 px-1 py-0.5 text-2xs text-info-foreground">
                            GitHub
                          </span>
                        ) : null}
                      </span>
                      <span className="shrink-0">
                        {linkedCount > 0 ? (
                          <T>
                            <Var>{linkedCount}</Var> tools
                          </T>
                        ) : (
                          <T>Not linked</T>
                        )}
                        {skill.duplicateCount > 0 ? (
                          <T>
                            {" "}
                            · <Var>{skill.duplicateCount}</Var> copies
                          </T>
                        ) : null}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        <main className="min-w-0 flex-1 overflow-hidden">
          {rightView === "doctor" ? (
            <div className="flex h-full min-h-0 flex-col overflow-hidden">
              <div className="flex shrink-0 items-center justify-between border-b border-border px-5 py-4">
                <div>
                  <h2 className="text-base font-semibold text-foreground">
                    <T>Skills health check (Doctor)</T>
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    <T>
                      Detects broken symlinks, redundant duplicate copies, drifted copies, shadowed
                      names, and invalid SKILL.md files.
                    </T>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {fixableIssueCount > 0 ? (
                    <Button disabled={busy} onClick={() => void handleFixDoctorIssue()} size="sm">
                      <WrenchIcon />
                      <span>
                        <T>
                          Fix <Var>{fixableIssueCount}</Var> issues
                        </T>
                      </span>
                    </Button>
                  ) : null}
                  <Button onClick={() => setRightView("skills")} size="sm" variant="outline">
                    <T>Back to skills</T>
                  </Button>
                </div>
              </div>

              <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-5">
                {doctorIssues.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border py-16 text-center">
                    <CheckCircle2Icon className="size-10 text-success-foreground" />
                    <div className="text-sm font-medium text-foreground">
                      <T>All checks passed</T>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      <T>No broken symlinks, redundant copies, drift, or format issues detected.</T>
                    </div>
                  </div>
                ) : (
                  doctorIssues.map((issue) => (
                    <div
                      className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3 text-xs"
                      key={issue.id}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge
                            size="sm"
                            variant={issue.severity === "error" ? "error" : "warning"}
                          >
                            {formatDoctorIssueKind(issue.kind, resolveMessage)}
                          </Badge>
                          <span className="font-mono text-muted-foreground">${issue.slug}</span>
                          <span className="font-medium text-foreground">
                            {formatDoctorIssueMessage(
                              issue,
                              overview?.targets ?? [],
                              resolveMessage,
                            )}
                          </span>
                        </div>
                        <div className="truncate font-mono text-2xs text-muted-foreground">
                          {issue.path}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <Button
                          onClick={() => {
                            setSelectedSlug(issue.slug);
                            setRightView("skills");
                          }}
                          size="xs"
                          variant="ghost"
                        >
                          <T>Inspect</T>
                        </Button>
                        {issue.fixable ? (
                          <Button
                            disabled={busy}
                            onClick={() => void handleFixDoctorIssue(issue.id)}
                            size="xs"
                            variant="outline"
                          >
                            <WrenchIcon />
                            <span>
                              <T>Fix</T>
                            </span>
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : selectedSkill && overview ? (
            <SkillsDetailPanel
              busy={busy}
              categories={categories}
              detail={detail}
              detailLoading={detailLoading}
              issues={selectedSkillIssues}
              onAdoptSingle={handleAdoptOne}
              onDeleteSkill={handleDeleteSkill}
              onFixIssue={(issueId) => handleFixDoctorIssue(issueId)}
              onOpenPath={handleOpenPath}
              onSyncAllDetected={handleSyncAllDetected}
              onToggleTarget={handleToggleTarget}
              onUpdateFromSource={handleUpdateSkillFromSource}
              onUpdateMetadata={handleUpdateSkillMetadata}
              scope={scope}
              skill={selectedSkill}
              targets={overview.targets}
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
              <BlocksIcon className="size-10 text-muted-foreground/60" />
              <div className="text-sm font-medium text-foreground">
                <T>Select a skill to configure cross-CLI symlinks</T>
              </div>
              <div className="max-w-md text-xs leading-relaxed text-muted-foreground">
                <T>
                  Maintain a single canonical copy in the central store and share it via symlinks
                  across Claude Code, Codex, Cursor, Antigravity, OpenCode, Pi, and custom local
                  tools.
                </T>
              </div>
              {duplicateGroups.length > 0 ? (
                <Button onClick={() => setAdoptOpen(true)} size="sm">
                  <LayersIcon />
                  <span>
                    <T>
                      Adopt &amp; dedupe <Var>{duplicateGroups.length}</Var> skill groups
                    </T>
                  </span>
                </Button>
              ) : null}
            </div>
          )}
        </main>
      </div>

      {overview ? (
        <>
          <SkillsAdoptDialog
            backupDir={overview.backupDir}
            busy={busy}
            duplicateGroups={overview.duplicateGroups}
            onAdoptAllSafe={handleAdoptAllSafe}
            onAdoptOne={handleAdoptOne}
            onOpenChange={setAdoptOpen}
            open={adoptOpen}
            storeDir={overview.config.storeDir}
          />
          <SkillsSettingsDialog
            busy={busy}
            config={overview.config}
            onAddCustomTarget={handleAddCustomTarget}
            onDeleteCustomTarget={handleDeleteCustomTarget}
            onOpenChange={setSettingsOpen}
            onOpenDirectory={handleOpenPath}
            onSaveConfig={handleSaveConfig}
            open={settingsOpen}
            targets={overview.targets}
          />
          <SkillsCategoriesDialog
            busy={busy}
            categories={categories}
            countByCategoryId={countByCategoryId}
            onOpenChange={setCategoriesOpen}
            onSave={handleSaveCategories}
            open={categoriesOpen}
          />
        </>
      ) : null}
    </SidebarInset>
  );
}
