import type {
  FineSkillDetailResult,
  FineSkillDuplicateGroup,
  FineSkillRecord,
  FineSkillTarget,
} from "@t3tools/contracts";
import { getTranslationsSnapshot, GTProvider } from "gt-react";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import "~/i18n/initializeI18n";
import { render } from "../../../test/render";
import { SkillsAdoptDialog } from "./SkillsAdoptDialog";
import { SkillsDetailPanel } from "./SkillsDetailPanel";

const targets: FineSkillTarget[] = [
  {
    id: "agents",
    label: "Agents (Universal)",
    isBuiltin: true,
    isUniversal: true,
    followsSymlinks: true,
    compatibleTargetIds: [],
    userDir: "/Users/dev/.agents/skills",
    projectRelativeDir: ".agents/skills",
    resolvedDir: "/Users/dev/.agents/skills",
    detected: true,
  },
  {
    id: "claude",
    label: "Claude Code",
    isBuiltin: true,
    isUniversal: false,
    followsSymlinks: true,
    compatibleTargetIds: [],
    userDir: "/Users/dev/.claude/skills",
    projectRelativeDir: ".claude/skills",
    resolvedDir: "/Users/dev/.claude/skills",
    detected: true,
  },
  {
    id: "cursor",
    label: "Cursor",
    isBuiltin: true,
    isUniversal: false,
    followsSymlinks: true,
    compatibleTargetIds: ["agents", "claude"],
    userDir: "/Users/dev/.cursor/skills",
    projectRelativeDir: ".cursor/skills",
    resolvedDir: "/Users/dev/.cursor/skills",
    detected: true,
  },
];

const skill: FineSkillRecord = {
  slug: "code-reviewer",
  name: "Code Reviewer",
  description: "Strict code review checklist",
  displayName: null,
  note: null,
  categoryId: null,
  source: {
    kind: "local",
    label: null,
    url: null,
    subpath: null,
    ref: null,
    commit: null,
    updatedAt: null,
    detected: true,
    canUpdate: false,
  },
  origin: "managed",
  canonicalPath: "/Users/dev/.finecode/userdata/skills/code-reviewer",
  contentHash: "abcdef1234567890",
  fileCount: 2,
  updatedAt: "2026-12-08T06:00:00.000Z",
  userInvocable: true,
  userInvocationOnly: false,
  frontmatterValid: true,
  frontmatterError: null,
  duplicateCount: 0,
  hasConflict: false,
  bindings: [
    {
      targetId: "agents",
      kind: "symlink",
      path: "/Users/dev/.agents/skills/code-reviewer",
      linkTarget: "/Users/dev/.finecode/userdata/skills/code-reviewer",
      pointsToStore: true,
      drifted: false,
      inheritedFromTargetId: null,
      contentHash: "abcdef1234567890",
      updatedAt: "2026-12-08T06:00:00.000Z",
    },
    {
      targetId: "claude",
      kind: "absent",
      path: "/Users/dev/.claude/skills/code-reviewer",
      linkTarget: null,
      pointsToStore: false,
      drifted: false,
      inheritedFromTargetId: null,
      contentHash: null,
      updatedAt: null,
    },
    {
      targetId: "cursor",
      kind: "inherited",
      path: "/Users/dev/.cursor/skills/code-reviewer",
      linkTarget: null,
      pointsToStore: false,
      drifted: false,
      inheritedFromTargetId: "agents",
      contentHash: null,
      updatedAt: null,
    },
  ],
};

const detail: FineSkillDetailResult = {
  slug: "code-reviewer",
  name: "Code Reviewer",
  description: "Strict code review checklist",
  sourcePath: "/Users/dev/.finecode/userdata/skills/code-reviewer",
  skillMdPath: "/Users/dev/.finecode/userdata/skills/code-reviewer/SKILL.md",
  content: "---\nname: Code Reviewer\n---\n\n# Checklist\n- Check edge cases\n",
  files: [
    { relativePath: "SKILL.md", sizeBytes: 120 },
    { relativePath: "scripts/lint.sh", sizeBytes: 2048 },
  ],
  frontmatterValid: true,
  frontmatterError: null,
};

describe("Skills UI browser integration", () => {
  it("renders symlink matrix, toggles targets, and switches between preview and files tabs", async () => {
    const translations = await getTranslationsSnapshot("en");
    const onToggleTarget = vi.fn().mockResolvedValue(undefined);
    const onSyncAllDetected = vi.fn().mockResolvedValue(undefined);

    await using screen = await render(
      <GTProvider locale="en" translations={translations}>
        <div className="h-[640px] w-[820px]">
          <SkillsDetailPanel
            busy={false}
            detail={detail}
            detailLoading={false}
            issues={[]}
            onAdoptSingle={vi.fn().mockResolvedValue(undefined)}
            onDeleteSkill={vi.fn().mockResolvedValue(undefined)}
            onFixIssue={vi.fn().mockResolvedValue(undefined)}
            onSyncAllDetected={onSyncAllDetected}
            onToggleTarget={onToggleTarget}
            scope="user"
            skill={skill}
            targets={targets}
          />
        </div>
      </GTProvider>,
    );

    await expect.element(screen.getByText("Code Reviewer")).toBeVisible();
    await expect.element(screen.getByText("No duplicate link needed")).toBeVisible();

    const claudeSwitch = screen.getByRole("switch", {
      name: "Toggle Code Reviewer for Claude Code",
    });
    await userEvent.click(claudeSwitch);
    expect(onToggleTarget).toHaveBeenCalledWith("claude", true);

    await userEvent.click(screen.getByRole("button", { name: "SKILL.md preview" }));
    await expect.element(screen.getByText(/Check edge cases/)).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: /Files \(2\)/ }));
    await expect.element(screen.getByText("scripts/lint.sh")).toBeVisible();
  });

  it("lets users deduplicate identical skills or pick a preferred source for conflicts", async () => {
    const translations = await getTranslationsSnapshot("en");
    const onAdoptAllSafe = vi.fn().mockResolvedValue(undefined);
    const onAdoptOne = vi.fn().mockResolvedValue(undefined);

    const groups: FineSkillDuplicateGroup[] = [
      {
        slug: "shared-helper",
        name: "Shared Helper",
        alreadyInStore: false,
        identical: true,
        instances: [
          {
            targetId: "claude",
            targetLabel: "Claude Code",
            path: "/Users/dev/.claude/skills/shared-helper",
            contentHash: "11111111aaaaaaaa",
            updatedAt: "2026-12-08T06:00:00.000Z",
            fileCount: 2,
          },
          {
            targetId: "codex",
            targetLabel: "Codex",
            path: "/Users/dev/.codex/skills/shared-helper",
            contentHash: "11111111aaaaaaaa",
            updatedAt: "2026-12-08T06:00:00.000Z",
            fileCount: 2,
          },
        ],
      },
      {
        slug: "conflicting-skill",
        name: "Conflicting Skill",
        alreadyInStore: false,
        identical: false,
        instances: [
          {
            targetId: "claude",
            targetLabel: "Claude Code",
            path: "/Users/dev/.claude/skills/conflicting-skill",
            contentHash: "22222222bbbbbbbb",
            updatedAt: "2026-12-07T06:00:00.000Z",
            fileCount: 1,
          },
          {
            targetId: "codex",
            targetLabel: "Codex",
            path: "/Users/dev/.codex/skills/conflicting-skill",
            contentHash: "33333333cccccccc",
            updatedAt: "2026-12-08T06:00:00.000Z",
            fileCount: 3,
          },
        ],
      },
    ];

    await using screen = await render(
      <GTProvider locale="en" translations={translations}>
        <SkillsAdoptDialog
          backupDir="/Users/dev/.finecode/userdata/skills-backups"
          busy={false}
          duplicateGroups={groups}
          onAdoptAllSafe={onAdoptAllSafe}
          onAdoptOne={onAdoptOne}
          onOpenChange={vi.fn()}
          open={true}
          storeDir="/Users/dev/.finecode/userdata/skills"
        />
      </GTProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: /Deduplicate 1 identical skills/ }));
    expect(onAdoptAllSafe).toHaveBeenCalledTimes(1);

    // Select Codex copy as canonical for the conflicting skill.
    await userEvent.click(screen.getByText("/Users/dev/.codex/skills/conflicting-skill"));
    await userEvent.click(screen.getByRole("button", { name: "Merge using selected" }));
    expect(onAdoptOne).toHaveBeenCalledWith(
      "conflicting-skill",
      "/Users/dev/.codex/skills/conflicting-skill",
    );
  });
});
