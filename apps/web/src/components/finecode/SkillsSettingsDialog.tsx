import type { FineSkillSyncMode, FineSkillTarget, FineSkillsConfig } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { FolderOpenIcon, PlusIcon, Trash2Icon } from "lucide-react";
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
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";

interface SkillsSettingsDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly config: FineSkillsConfig;
  readonly targets: ReadonlyArray<FineSkillTarget>;
  readonly busy: boolean;
  readonly onSaveConfig: (input: {
    readonly storeDir: string;
    readonly defaultSyncMode: FineSkillSyncMode;
  }) => Promise<void>;
  readonly onAddCustomTarget: (input: {
    readonly label: string;
    readonly userDir: string;
    readonly projectRelativeDir: string;
    readonly followsSymlinks: boolean;
  }) => Promise<boolean>;
  readonly onDeleteCustomTarget: (targetId: string) => Promise<void>;
  readonly onOpenDirectory?: (dirPath: string) => void;
}

export function SkillsSettingsDialog({
  open,
  onOpenChange,
  config,
  targets,
  busy,
  onSaveConfig,
  onAddCustomTarget,
  onDeleteCustomTarget,
  onOpenDirectory,
}: SkillsSettingsDialogProps) {
  const gt = useGT();
  const [storeDirInput, setStoreDirInput] = useState(config.storeDir);
  const [syncModeInput, setSyncModeInput] = useState<FineSkillSyncMode>(config.defaultSyncMode);

  const [newLabel, setNewLabel] = useState("");
  const [newUserDir, setNewUserDir] = useState("");
  const [newProjectRel, setNewProjectRel] = useState("");
  const [newFollowsSymlinks, setNewFollowsSymlinks] = useState(true);

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      setStoreDirInput(config.storeDir);
      setSyncModeInput(config.defaultSyncMode);
    }
    onOpenChange(nextOpen);
  };

  const handleSave = async () => {
    await onSaveConfig({
      storeDir: storeDirInput.trim() || config.defaultStoreDir,
      defaultSyncMode: syncModeInput,
    });
  };

  const handleAddTarget = async () => {
    if (!newLabel.trim() || !newUserDir.trim()) return;
    const ok = await onAddCustomTarget({
      label: newLabel.trim(),
      userDir: newUserDir.trim(),
      projectRelativeDir: newProjectRel.trim(),
      followsSymlinks: newFollowsSymlinks,
    });
    if (ok) {
      setNewLabel("");
      setNewUserDir("");
      setNewProjectRel("");
      setNewFollowsSymlinks(true);
    }
  };

  const customTargets = targets.filter((t) => !t.isBuiltin);

  return (
    <Dialog onOpenChange={handleOpenChange} open={open}>
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <T>Skills store &amp; symlink targets</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Configure the single central skills directory and manage local CLIs or apps that share
              skills via symlinks.
            </T>
          </DialogDescription>
        </DialogHeader>

        <DialogPanel>
          <div className="space-y-6">
            <section className="space-y-3">
              <h3 className="text-sm font-medium text-foreground">
                <T>Central skills store (SSOT)</T>
              </h3>
              <div className="space-y-2">
                <Label htmlFor="fine-skills-store-dir">
                  <T>Store directory</T>
                </Label>
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <Input
                      id="fine-skills-store-dir"
                      onChange={(e) => setStoreDirInput(e.target.value)}
                      placeholder={config.defaultStoreDir}
                      value={storeDirInput}
                    />
                  </div>
                  {onOpenDirectory ? (
                    <Button
                      onClick={() => onOpenDirectory(config.storeDir)}
                      size="sm"
                      variant="outline"
                    >
                      <FolderOpenIcon />
                      <span>
                        <T>Open</T>
                      </span>
                    </Button>
                  ) : null}
                </div>
                <p className="text-xs text-muted-foreground">
                  <T>
                    Default path:{" "}
                    <code className="font-mono">
                      <Var>{config.defaultStoreDir}</Var>
                    </code>{" "}
                    (supports <code className="font-mono">~/</code>; leave empty to reset)
                  </T>
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>
                    <T>Default sync mode</T>
                  </Label>
                  <Select
                    onValueChange={(value) => {
                      if (value === "symlink" || value === "copy") {
                        setSyncModeInput(value);
                      }
                    }}
                    value={syncModeInput}
                  >
                    <SelectTrigger size="sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value="symlink">
                        <T>Symlink (recommended, single copy)</T>
                      </SelectItem>
                      <SelectItem value="copy">
                        <T>Copy (fallback when symlinks are unsupported)</T>
                      </SelectItem>
                    </SelectPopup>
                  </Select>
                </div>
                <div className="flex items-end justify-end">
                  <Button disabled={busy} onClick={() => void handleSave()} size="sm">
                    <T>Save store config</T>
                  </Button>
                </div>
              </div>
            </section>

            <section className="space-y-3 border-t border-border pt-4">
              <div>
                <h3 className="text-sm font-medium text-foreground">
                  <T>Custom local CLI / app targets</T>
                </h3>
                <p className="text-xs text-muted-foreground">
                  <T>
                    Add extra local tools (such as Windsurf, Cline, Gemini CLI, or Kiro) to share
                    the same skills store via symlinks.
                  </T>
                </p>
              </div>

              {customTargets.length > 0 ? (
                <div className="space-y-2">
                  {customTargets.map((target) => (
                    <div
                      className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/20 px-3 py-2 text-xs"
                      key={target.id}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-foreground">{target.label}</span>
                          <Badge size="sm" variant={target.followsSymlinks ? "success" : "warning"}>
                            {target.followsSymlinks ? <T>Symlink</T> : <T>Copy only</T>}
                          </Badge>
                        </div>
                        <div className="truncate font-mono text-2xs text-muted-foreground">
                          <T>
                            User: <Var>{target.userDir}</Var>
                          </T>
                          {target.projectRelativeDir ? (
                            <T>
                              {" "}
                              · Project: <Var>{target.projectRelativeDir}</Var>
                            </T>
                          ) : null}
                        </div>
                      </div>
                      <Button
                        aria-label={gt("Remove target {label}", { label: target.label })}
                        disabled={busy}
                        onClick={() => void onDeleteCustomTarget(target.id)}
                        size="icon-xs"
                        variant="ghost-destructive"
                      >
                        <Trash2Icon />
                      </Button>
                    </div>
                  ))}
                </div>
              ) : null}

              <div className="space-y-3 rounded-lg border border-border bg-card p-3">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor="custom-target-label">
                      <T>Tool / CLI name</T>
                    </Label>
                    <Input
                      id="custom-target-label"
                      onChange={(e) => setNewLabel(e.target.value)}
                      placeholder={gt("e.g. Windsurf, Cline, Kiro")}
                      size="sm"
                      value={newLabel}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="custom-target-user-dir">
                      <T>Global skills directory</T>
                    </Label>
                    <Input
                      id="custom-target-user-dir"
                      onChange={(e) => setNewUserDir(e.target.value)}
                      placeholder="~/.codeium/windsurf/skills"
                      size="sm"
                      value={newUserDir}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor="custom-target-project-dir">
                      <T>Project relative directory (optional)</T>
                    </Label>
                    <Input
                      id="custom-target-project-dir"
                      onChange={(e) => setNewProjectRel(e.target.value)}
                      placeholder=".windsurf/skills"
                      size="sm"
                      value={newProjectRel}
                    />
                  </div>
                  <div className="flex items-end justify-between gap-2 pb-0.5">
                    <label className="flex items-center gap-2 text-xs text-foreground">
                      <Switch
                        checked={newFollowsSymlinks}
                        onCheckedChange={(checked) => setNewFollowsSymlinks(Boolean(checked))}
                        size="sm"
                      />
                      <span>
                        <T>Supports symlinks</T>
                      </span>
                    </label>
                    <Button
                      disabled={busy || !newLabel.trim() || !newUserDir.trim()}
                      onClick={() => void handleAddTarget()}
                      size="xs"
                      variant="outline"
                    >
                      <PlusIcon />
                      <span>
                        <T>Add target</T>
                      </span>
                    </Button>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </DialogPanel>

        <DialogFooter>
          <Button onClick={() => onOpenChange(false)} size="sm" variant="outline">
            <T>Done</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
