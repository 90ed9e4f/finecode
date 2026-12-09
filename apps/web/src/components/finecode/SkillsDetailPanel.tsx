import type {
  FineSkillDetailResult,
  FineSkillDoctorIssue,
  FineSkillRecord,
  FineSkillScope,
  FineSkillTarget,
  FineSkillTargetBinding,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  ExternalLinkIcon,
  FileTextIcon,
  FolderOpenIcon,
  Link2Icon,
  RefreshCwIcon,
  Trash2Icon,
  WrenchIcon,
} from "lucide-react";
import { useState } from "react";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";

interface SkillsDetailPanelProps {
  readonly skill: FineSkillRecord;
  readonly scope: FineSkillScope;
  readonly targets: ReadonlyArray<FineSkillTarget>;
  readonly detail: FineSkillDetailResult | null;
  readonly detailLoading: boolean;
  readonly issues: ReadonlyArray<FineSkillDoctorIssue>;
  readonly busy: boolean;
  readonly onToggleTarget: (targetId: string, enabled: boolean) => Promise<void>;
  readonly onSyncAllDetected: () => Promise<void>;
  readonly onAdoptSingle: (slug: string, sourcePath: string) => Promise<void>;
  readonly onDeleteSkill: (slug: string) => Promise<void>;
  readonly onFixIssue: (issueId: string) => Promise<void>;
  readonly onOpenPath?: (path: string) => void;
}

function bindingVariant(
  binding: FineSkillTargetBinding,
): "success" | "warning" | "error" | "info" | "secondary" {
  switch (binding.kind) {
    case "symlink":
      return "success";
    case "inherited":
      return "info";
    case "copy":
    case "external":
      return "warning";
    case "broken-symlink":
      return "error";
    case "absent":
      return "secondary";
  }
}

export function SkillsDetailPanel({
  skill,
  scope,
  targets,
  detail,
  detailLoading,
  issues,
  busy,
  onToggleTarget,
  onSyncAllDetected,
  onAdoptSingle,
  onDeleteSkill,
  onFixIssue,
  onOpenPath,
}: SkillsDetailPanelProps) {
  const gt = useGT();
  const [activeTab, setActiveTab] = useState<"sync" | "preview" | "files">("sync");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const targetLabels = new Map(targets.map((target) => [target.id, target.label]));
  const bindingByTargetId = new Map(skill.bindings.map((binding) => [binding.targetId, binding]));

  const activeLinkCount = skill.bindings.filter(
    (b) => b.kind === "symlink" || b.kind === "copy" || b.kind === "external",
  ).length;
  const inheritedCount = skill.bindings.filter((b) => b.kind === "inherited").length;

  const renderBindingLabel = (binding: FineSkillTargetBinding) => {
    switch (binding.kind) {
      case "symlink":
        return binding.pointsToStore ? <T>Symlinked</T> : <T>External symlink</T>;
      case "inherited": {
        const fromLabel = binding.inheritedFromTargetId
          ? (targetLabels.get(binding.inheritedFromTargetId) ?? binding.inheritedFromTargetId)
          : gt("compatible root");
        return (
          <T>
            Shared via <Var>{fromLabel}</Var>
          </T>
        );
      }
      case "copy":
        return binding.drifted ? <T>Drifted copy</T> : <T>Duplicate copy</T>;
      case "external":
        return <T>Unmanaged copy</T>;
      case "broken-symlink":
        return <T>Broken symlink</T>;
      case "absent":
        return <T>Off</T>;
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <div className="shrink-0 space-y-3 border-b border-border px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-base font-semibold text-foreground">{skill.name}</h2>
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                ${skill.slug}
              </code>
              {skill.origin === "managed" ? (
                <Badge size="sm" variant="success">
                  <T>Managed (SSOT)</T>
                </Badge>
              ) : skill.origin === "builtin" ? (
                <Badge size="sm" variant="info">
                  <T>Built-in (read-only)</T>
                </Badge>
              ) : (
                <Badge size="sm" variant="warning">
                  <T>Unmanaged</T>
                </Badge>
              )}
              {skill.hasConflict ? (
                <Badge size="sm" variant="error">
                  <T>Conflict</T>
                </Badge>
              ) : null}
            </div>
            {skill.description ? (
              <p className="text-xs leading-relaxed text-muted-foreground">{skill.description}</p>
            ) : (
              <p className="text-xs italic text-muted-foreground">
                <T>No description specified in SKILL.md frontmatter.</T>
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {skill.origin === "unmanaged" && skill.canonicalPath ? (
              <Button
                disabled={busy}
                onClick={() => void onAdoptSingle(skill.slug, skill.canonicalPath ?? "")}
                size="xs"
              >
                <Link2Icon />
                <span>
                  <T>Adopt &amp; symlink</T>
                </span>
              </Button>
            ) : (
              <Button
                disabled={busy}
                onClick={() => void onSyncAllDetected()}
                size="xs"
                variant="outline"
              >
                <RefreshCwIcon />
                <span>
                  <T>Link all detected tools</T>
                </span>
              </Button>
            )}
            {onOpenPath && skill.canonicalPath ? (
              <Button
                onClick={() => onOpenPath(detail?.skillMdPath ?? skill.canonicalPath ?? "")}
                size="xs"
                variant="outline"
              >
                <ExternalLinkIcon />
                <span>
                  <T>Open SKILL.md</T>
                </span>
              </Button>
            ) : null}
            {onOpenPath && skill.canonicalPath ? (
              <Button
                onClick={() => onOpenPath(skill.canonicalPath ?? "")}
                size="xs"
                variant="ghost"
              >
                <FolderOpenIcon />
                <span>
                  <T>Folder</T>
                </span>
              </Button>
            ) : null}
            {skill.origin !== "builtin" ? (
              confirmDelete ? (
                <div className="flex items-center gap-1">
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setConfirmDelete(false);
                      void onDeleteSkill(skill.slug);
                    }}
                    size="xs"
                    variant="destructive"
                  >
                    <T>Confirm delete</T>
                  </Button>
                  <Button onClick={() => setConfirmDelete(false)} size="xs" variant="ghost">
                    <T>Cancel</T>
                  </Button>
                </div>
              ) : (
                <Button
                  aria-label={gt("Delete skill")}
                  disabled={busy}
                  onClick={() => setConfirmDelete(true)}
                  size="icon-xs"
                  variant="ghost-destructive"
                >
                  <Trash2Icon />
                </Button>
              )
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-2xs text-muted-foreground">
          {skill.canonicalPath ? (
            <span className="truncate font-mono">
              <T>
                Source: <Var>{skill.canonicalPath}</Var>
              </T>
            </span>
          ) : null}
          {skill.contentHash ? (
            <span className="font-mono">#{skill.contentHash.slice(0, 8)}</span>
          ) : null}
          <span>
            <T>
              <Var>{skill.fileCount}</Var> files
            </T>
          </span>
          <span>
            <T>
              Direct links: <Var>{activeLinkCount}</Var>
            </T>
            {inheritedCount > 0 ? (
              <T>
                {" "}
                · Inherited: <Var>{inheritedCount}</Var>
              </T>
            ) : null}
          </span>
        </div>

        <div className="flex items-center gap-1 pt-1">
          <Button
            onClick={() => setActiveTab("sync")}
            size="xs"
            variant={activeTab === "sync" ? "secondary" : "ghost"}
          >
            <Link2Icon />
            <span>
              <T>Symlink matrix</T>
            </span>
          </Button>
          <Button
            onClick={() => setActiveTab("preview")}
            size="xs"
            variant={activeTab === "preview" ? "secondary" : "ghost"}
          >
            <FileTextIcon />
            <span>
              <T>SKILL.md preview</T>
            </span>
          </Button>
          <Button
            onClick={() => setActiveTab("files")}
            size="xs"
            variant={activeTab === "files" ? "secondary" : "ghost"}
          >
            <FolderOpenIcon />
            <span>
              <T>
                Files (<Var>{detail?.files.length ?? skill.fileCount}</Var>)
              </T>
            </span>
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
        {issues.length > 0 ? (
          <div className="space-y-2">
            {issues.map((issue) => (
              <div
                className="flex items-center justify-between gap-3 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs"
                key={issue.id}
              >
                <div className="flex min-w-0 items-start gap-2">
                  <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-medium text-foreground">{issue.message}</div>
                    <div className="truncate font-mono text-2xs text-muted-foreground">
                      {issue.path}
                    </div>
                  </div>
                </div>
                {issue.fixable ? (
                  <Button
                    disabled={busy}
                    onClick={() => void onFixIssue(issue.id)}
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
            ))}
          </div>
        ) : null}

        {activeTab === "sync" ? (
          <div className="space-y-2.5">
            <div className="text-xs text-muted-foreground">
              <T>
                Enabling a target creates a directory symlink pointing to the single central store
                so edits apply everywhere immediately.
              </T>
            </div>

            <div className="divide-y divide-border rounded-lg border border-border bg-card">
              {targets.map((target) => {
                const binding = bindingByTargetId.get(target.id);
                if (!binding) return null;
                const isDirectActive =
                  binding.kind === "symlink" ||
                  binding.kind === "copy" ||
                  binding.kind === "external";
                const unavailableInProject = scope === "project" && !target.projectRelativeDir;

                return (
                  <div
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                    key={target.id}
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-foreground">{target.label}</span>
                        {target.isUniversal ? (
                          <Badge size="sm" variant="outline">
                            <T>Universal</T>
                          </Badge>
                        ) : null}
                        {target.detected ? (
                          <Badge size="sm" variant="secondary">
                            <T>Detected</T>
                          </Badge>
                        ) : null}
                        <Badge size="sm" variant={bindingVariant(binding)}>
                          {renderBindingLabel(binding)}
                        </Badge>
                      </div>
                      <div className="truncate font-mono text-2xs text-muted-foreground">
                        {binding.path}
                      </div>
                      {binding.linkTarget ? (
                        <div className="truncate font-mono text-2xs text-muted-foreground">
                          → {binding.linkTarget}
                        </div>
                      ) : null}
                      {!target.followsSymlinks && scope === "user" ? (
                        <div className="text-2xs text-muted-foreground">
                          <T>
                            Note: <Var>{target.label}</Var> native user dir does not follow
                            symlinks; share via a compatible root (Agents / Claude / Codex) for pure
                            symlinks, or toggle here to copy.
                          </T>
                        </div>
                      ) : null}
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {binding.kind === "inherited" ? (
                        <span className="inline-flex items-center gap-1 text-2xs text-info-foreground">
                          <CheckCircle2Icon className="size-3.5" />
                          <span>
                            <T>No duplicate link needed</T>
                          </span>
                        </span>
                      ) : null}
                      <Switch
                        aria-label={gt("Toggle {skill} for {target}", {
                          skill: skill.name,
                          target: target.label,
                        })}
                        checked={isDirectActive}
                        disabled={busy || unavailableInProject}
                        onCheckedChange={(checked) => {
                          void onToggleTarget(target.id, Boolean(checked));
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {activeTab === "preview" ? (
          <div className="space-y-2">
            {detailLoading ? (
              <div className="py-8 text-center text-xs text-muted-foreground">
                <T>Loading SKILL.md...</T>
              </div>
            ) : detail && detail.content ? (
              <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-muted/30 p-4 font-mono text-xs leading-relaxed text-foreground">
                {detail.content}
              </pre>
            ) : (
              <div className="rounded-lg border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
                <T>No SKILL.md file found in this skill directory.</T>
              </div>
            )}
          </div>
        ) : null}

        {activeTab === "files" ? (
          <div className="space-y-2">
            {detailLoading ? (
              <div className="py-8 text-center text-xs text-muted-foreground">
                <T>Loading skill files...</T>
              </div>
            ) : detail && detail.files.length > 0 ? (
              <div className="divide-y divide-border rounded-lg border border-border bg-card">
                {detail.files.map((file) => (
                  <div
                    className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                    key={file.relativePath}
                  >
                    <span className="truncate font-mono text-foreground">{file.relativePath}</span>
                    <span className="shrink-0 font-mono text-muted-foreground">
                      {file.sizeBytes >= 1024
                        ? `${(file.sizeBytes / 1024).toFixed(1)} KB`
                        : `${file.sizeBytes} B`}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
                <T>Directory is empty.</T>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
