import type { FineSkillDuplicateGroup } from "@t3tools/contracts";
import { T, Var } from "gt-react";
import { AlertTriangleIcon, CheckCircle2Icon, LayersIcon, Link2Icon } from "lucide-react";
import { useState } from "react";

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

interface SkillsAdoptDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly duplicateGroups: ReadonlyArray<FineSkillDuplicateGroup>;
  readonly storeDir: string;
  readonly backupDir: string;
  readonly busy: boolean;
  readonly onAdoptAllSafe: () => Promise<void>;
  readonly onAdoptOne: (slug: string, preferredSourcePath: string) => Promise<void>;
}

export function SkillsAdoptDialog({
  open,
  onOpenChange,
  duplicateGroups,
  storeDir,
  backupDir,
  busy,
  onAdoptAllSafe,
  onAdoptOne,
}: SkillsAdoptDialogProps) {
  const [selectedSourceBySlug, setSelectedSourceBySlug] = useState<Record<string, string>>({});

  const safeCount = duplicateGroups.filter((group) => group.identical).length;
  const conflictCount = duplicateGroups.length - safeCount;

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <T>Adopt &amp; deduplicate local skills</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Move scattered skill copies into the single central store and replace duplicate
              directories with symlinks. Replaced copies are backed up to{" "}
              <code className="font-mono text-xs">
                <Var>{backupDir}</Var>
              </code>
              .
            </T>
          </DialogDescription>
        </DialogHeader>

        <DialogPanel>
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2.5">
              <div className="min-w-0 space-y-0.5 text-xs">
                <div className="font-medium text-foreground">
                  <T>Central skills store (SSOT)</T>
                </div>
                <div className="truncate font-mono text-muted-foreground">{storeDir}</div>
              </div>
              {safeCount > 0 ? (
                <Button disabled={busy} onClick={() => void onAdoptAllSafe()} size="sm">
                  <Link2Icon />
                  <span>
                    <T>
                      Deduplicate <Var>{safeCount}</Var> identical skills
                    </T>
                  </span>
                </Button>
              ) : null}
            </div>

            {duplicateGroups.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border py-10 text-center">
                <CheckCircle2Icon className="size-8 text-success-foreground" />
                <div className="text-sm font-medium text-foreground">
                  <T>No duplicate copies or unmanaged skills found</T>
                </div>
                <div className="text-xs text-muted-foreground">
                  <T>All enabled skills are already shared from the central store via symlinks.</T>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {conflictCount > 0 ? (
                  <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning-foreground">
                    <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
                    <span>
                      <T>
                        <Var>{conflictCount}</Var> skill groups have differing copies. Pick one
                        canonical copy to keep; other copies will be backed up and replaced with
                        symlinks.
                      </T>
                    </span>
                  </div>
                ) : null}

                {duplicateGroups.map((group) => {
                  const defaultPath = group.instances[0]?.path ?? "";
                  const selectedPath = selectedSourceBySlug[group.slug] ?? defaultPath;
                  return (
                    <div
                      className="space-y-2.5 rounded-lg border border-border bg-card p-3"
                      key={group.slug}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <LayersIcon className="size-4 shrink-0 text-muted-foreground" />
                          <span className="truncate text-sm font-medium text-foreground">
                            {group.name}
                          </span>
                          <span className="font-mono text-xs text-muted-foreground">
                            {group.slug}
                          </span>
                          {group.identical ? (
                            <Badge size="sm" variant="success">
                              <T>Identical</T>
                            </Badge>
                          ) : (
                            <Badge size="sm" variant="warning">
                              <T>Differs</T>
                            </Badge>
                          )}
                          {group.alreadyInStore ? (
                            <Badge size="sm" variant="info">
                              <T>In store</T>
                            </Badge>
                          ) : null}
                        </div>

                        <Button
                          disabled={busy || !selectedPath}
                          onClick={() => void onAdoptOne(group.slug, selectedPath)}
                          size="xs"
                          variant={group.identical ? "default" : "outline"}
                        >
                          <Link2Icon />
                          <span>
                            {group.identical ? (
                              <T>Adopt &amp; symlink</T>
                            ) : (
                              <T>Merge using selected</T>
                            )}
                          </span>
                        </Button>
                      </div>

                      <div className="space-y-1.5">
                        {group.instances.map((inst) => {
                          const checked = selectedPath === inst.path;
                          return (
                            <label
                              className={`flex cursor-pointer items-start gap-2.5 rounded-md border px-2.5 py-2 text-xs transition-colors ${
                                checked
                                  ? "border-primary bg-primary/5"
                                  : "border-border/70 hover:bg-muted/40"
                              }`}
                              key={inst.path}
                            >
                              <input
                                checked={checked}
                                className="mt-0.5 accent-primary"
                                name={`adopt-source-${group.slug}`}
                                onChange={() =>
                                  setSelectedSourceBySlug((prev) => ({
                                    ...prev,
                                    [group.slug]: inst.path,
                                  }))
                                }
                                type="radio"
                              />
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-medium text-foreground">
                                    {inst.targetLabel}
                                  </span>
                                  <span className="font-mono text-2xs text-muted-foreground">
                                    #{inst.contentHash.slice(0, 8)}
                                  </span>
                                  <span className="text-2xs text-muted-foreground">
                                    <T>
                                      <Var>{inst.fileCount}</Var> files
                                    </T>
                                  </span>
                                  {inst.updatedAt ? (
                                    <span className="text-2xs text-muted-foreground">
                                      <T>
                                        Updated{" "}
                                        <Var>{new Date(inst.updatedAt).toLocaleString()}</Var>
                                      </T>
                                    </span>
                                  ) : null}
                                </div>
                                <div className="truncate font-mono text-2xs text-muted-foreground">
                                  {inst.path}
                                </div>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </DialogPanel>

        <DialogFooter>
          <Button onClick={() => onOpenChange(false)} size="sm" variant="outline">
            <T>Close</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
