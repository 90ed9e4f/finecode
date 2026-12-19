import type { FineSkillCategory } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { PlusIcon, TagIcon, Trash2Icon } from "lucide-react";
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

interface DraftCategory {
  readonly key: string;
  readonly id?: string;
  readonly name: string;
}

interface SkillsCategoriesDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly categories: ReadonlyArray<FineSkillCategory>;
  readonly countByCategoryId: ReadonlyMap<string, number>;
  readonly busy: boolean;
  readonly onSave: (
    categories: ReadonlyArray<{ readonly id?: string; readonly name: string }>,
  ) => Promise<boolean>;
}

function toDrafts(categories: ReadonlyArray<FineSkillCategory>): ReadonlyArray<DraftCategory> {
  return categories.map((item) => ({ key: item.id, id: item.id, name: item.name }));
}

export function SkillsCategoriesDialog({
  open,
  onOpenChange,
  categories,
  countByCategoryId,
  busy,
  onSave,
}: SkillsCategoriesDialogProps) {
  const gt = useGT();
  const [drafts, setDrafts] = useState<ReadonlyArray<DraftCategory>>(() => toDrafts(categories));
  const [newName, setNewName] = useState("");
  const [nextSeq, setNextSeq] = useState(1);

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      setDrafts(toDrafts(categories));
      setNewName("");
    }
    onOpenChange(nextOpen);
  };

  const handleAdd = () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    setDrafts((prev) => [...prev, { key: `new-${nextSeq}`, name: trimmed }]);
    setNextSeq((seq) => seq + 1);
    setNewName("");
  };

  const handleSave = async () => {
    const cleaned = drafts
      .map((item) => ({
        ...(item.id ? { id: item.id } : {}),
        name: item.name.trim(),
      }))
      .filter((item) => item.name.length > 0);
    const ok = await onSave(cleaned);
    if (ok) {
      onOpenChange(false);
    }
  };

  return (
    <Dialog onOpenChange={handleOpenChange} open={open}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <T>Skill categories</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Organize skills logically without moving folders or breaking symlinks. Stored inside
              your central store metadata file.
            </T>
          </DialogDescription>
        </DialogHeader>

        <DialogPanel>
          <div className="space-y-3">
            {drafts.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
                <T>No categories yet. Add one below (for example: Coding, Video, Writing, Life).</T>
              </div>
            ) : (
              <div className="space-y-2">
                {drafts.map((item) => {
                  const count = item.id ? (countByCategoryId.get(item.id) ?? 0) : 0;
                  return (
                    <div className="flex items-center gap-2" key={item.key}>
                      <TagIcon className="size-3.5 shrink-0 text-muted-foreground" />
                      <div className="min-w-0 flex-1">
                        <Input
                          onChange={(e) => {
                            const value = e.target.value;
                            setDrafts((prev) =>
                              prev.map((entry) =>
                                entry.key === item.key ? { ...entry, name: value } : entry,
                              ),
                            );
                          }}
                          size="sm"
                          value={item.name}
                        />
                      </div>
                      <Badge size="sm" variant="secondary">
                        <T>
                          <Var>{count}</Var> skills
                        </T>
                      </Badge>
                      <Button
                        aria-label={gt`Remove category ${{ name: item.name }}`}
                        disabled={busy}
                        onClick={() =>
                          setDrafts((prev) => prev.filter((entry) => entry.key !== item.key))
                        }
                        size="icon-xs"
                        variant="ghost-destructive"
                      >
                        <Trash2Icon />
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex items-center gap-2 border-t border-border pt-3">
              <div className="min-w-0 flex-1">
                <Input
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAdd();
                    }
                  }}
                  placeholder={gt`New category name (e.g. Video production, Life)...`}
                  size="sm"
                  value={newName}
                />
              </div>
              <Button
                disabled={busy || !newName.trim()}
                onClick={handleAdd}
                size="sm"
                variant="outline"
              >
                <PlusIcon />
                <span>
                  <T>Add</T>
                </span>
              </Button>
            </div>
          </div>
        </DialogPanel>

        <DialogFooter>
          <Button onClick={() => onOpenChange(false)} size="sm" variant="outline">
            <T>Cancel</T>
          </Button>
          <Button disabled={busy} onClick={() => void handleSave()} size="sm">
            <T>Save categories</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
