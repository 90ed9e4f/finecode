/* oxlint-disable effecttsgo/node-builtin-import -- temp-directory symlink fixtures inspect real lstat/realpath state. */
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import * as FineSkillsService from "./FineSkillsService.ts";

const tempRoots: string[] = [];

const makeTempEnv = Effect.fn("FineSkillsService.test.makeTempEnv")(function* () {
  const root = yield* Effect.promise(() =>
    NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "fine-skills-test-")),
  );
  tempRoots.push(root);
  const baseDir = NodePath.join(root, "finecode-base");
  const stateDir = NodePath.join(baseDir, "userdata");
  const homeDir = NodePath.join(root, "home");
  const workspaceRoot = NodePath.join(root, "workspace");
  yield* Effect.promise(async () => {
    await NodeFSP.mkdir(stateDir, { recursive: true });
    await NodeFSP.mkdir(homeDir, { recursive: true });
    await NodeFSP.mkdir(NodePath.join(workspaceRoot, ".git", "info"), { recursive: true });
    await NodeFSP.writeFile(NodePath.join(workspaceRoot, ".git", "info", "exclude"), "# initial\n");
  });

  const configLayer = ServerConfig.ServerConfig.layerTest(workspaceRoot, baseDir).pipe(
    Layer.provide(NodeServices.layer),
  );
  const serviceLayer = Layer.effect(
    FineSkillsService.FineSkillsService,
    FineSkillsService.makeFineSkillsService({ homeDir }),
  ).pipe(Layer.provide(configLayer), Layer.provide(Layer.succeed(HostProcess.Platform, "darwin")));

  return { root, stateDir, homeDir, workspaceRoot, layer: serviceLayer };
});

async function writeSkillDir(
  parentDir: string,
  slug: string,
  content: string,
  extraFile?: { readonly name: string; readonly content: string },
) {
  const dir = NodePath.join(parentDir, slug);
  await NodeFSP.mkdir(dir, { recursive: true });
  await NodeFSP.writeFile(NodePath.join(dir, "SKILL.md"), content, "utf8");
  if (extraFile) {
    await NodeFSP.writeFile(NodePath.join(dir, extraFile.name), extraFile.content, "utf8");
  }
  return dir;
}

afterEach(async () => {
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop();
    if (dir) {
      await NodeFSP.rm(dir, { recursive: true, force: true });
    }
  }
});

describe("FineSkillsService", () => {
  it.effect("shares a single SSOT skill across multiple CLIs via symlinks", () =>
    Effect.gen(function* () {
      const env = yield* makeTempEnv();
      const storeDir = NodePath.join(env.stateDir, "skills");
      yield* Effect.promise(() =>
        writeSkillDir(
          storeDir,
          "code-reviewer",
          "---\nname: Code Reviewer\ndescription: Strict review checklist\n---\n\n# Reviewer\n",
        ),
      );

      const overview = yield* Effect.gen(function* () {
        const svc = yield* FineSkillsService.FineSkillsService;
        return yield* svc.toggleTarget({
          slug: "code-reviewer",
          targetIds: ["claude", "codex", "antigravity"],
          enabled: true,
          scope: "user",
        });
      }).pipe(Effect.provide(env.layer));

      const skill = overview.skills.find((s) => s.slug === "code-reviewer");
      expect(skill?.origin).toBe("managed");

      for (const targetId of ["claude", "codex", "antigravity"]) {
        const binding = skill?.bindings.find((b) => b.targetId === targetId);
        expect(binding?.kind).toBe("symlink");
        expect(binding?.pointsToStore).toBe(true);
        const st = yield* Effect.promise(() => NodeFSP.lstat(binding!.path));
        expect(st.isSymbolicLink()).toBe(true);
      }

      const storeSkillMd = NodePath.join(storeDir, "code-reviewer", "SKILL.md");
      yield* Effect.promise(() =>
        NodeFSP.writeFile(
          storeSkillMd,
          "---\nname: Code Reviewer\ndescription: Updated once\n---\n\n# Updated\n",
          "utf8",
        ),
      );
      const readViaClaude = yield* Effect.promise(() =>
        NodeFSP.readFile(
          NodePath.join(env.homeDir, ".claude", "skills", "code-reviewer", "SKILL.md"),
          "utf8",
        ),
      );
      const readViaAntigravity = yield* Effect.promise(() =>
        NodeFSP.readFile(
          NodePath.join(env.homeDir, ".gemini", "config", "skills", "code-reviewer", "SKILL.md"),
          "utf8",
        ),
      );
      expect(readViaClaude).toContain("Updated once");
      expect(readViaAntigravity).toContain("Updated once");
    }),
  );

  it.effect(
    "deduplicates identical external copies into SSOT symlinks and handles conflicts by preferred source",
    () =>
      Effect.gen(function* () {
        const env = yield* makeTempEnv();
        const claudeSkills = NodePath.join(env.homeDir, ".claude", "skills");
        const codexSkills = NodePath.join(env.homeDir, ".codex", "skills");

        const sameSkillContent =
          "---\nname: Shared Helper\ndescription: Same everywhere\n---\nbody\n";
        const codexConflictPath = yield* Effect.promise(async () => {
          await writeSkillDir(claudeSkills, "shared-helper", sameSkillContent);
          await writeSkillDir(codexSkills, "shared-helper", sameSkillContent);
          await writeSkillDir(
            claudeSkills,
            "conflicting-skill",
            "---\nname: Conflict Skill\ndescription: Claude version\n---\nclaude\n",
          );
          return writeSkillDir(
            codexSkills,
            "conflicting-skill",
            "---\nname: Conflict Skill\ndescription: Codex version\n---\ncodex\n",
          );
        });

        const before = yield* Effect.gen(function* () {
          const svc = yield* FineSkillsService.FineSkillsService;
          return yield* svc.getOverview({ scope: "user" });
        }).pipe(Effect.provide(env.layer));

        const identicalGroup = before.duplicateGroups.find((g) => g.slug === "shared-helper");
        const conflictGroup = before.duplicateGroups.find((g) => g.slug === "conflicting-skill");
        expect(identicalGroup?.identical).toBe(true);
        expect(identicalGroup?.instances.length).toBe(2);
        expect(conflictGroup?.identical).toBe(false);

        const bulkResult = yield* Effect.gen(function* () {
          const svc = yield* FineSkillsService.FineSkillsService;
          return yield* svc.adoptSkills({ scope: "user" });
        }).pipe(Effect.provide(env.layer));
        expect(bulkResult.adoptedSlugs).toEqual(["shared-helper"]);
        expect(bulkResult.replacedCopies).toBe(2);
        expect(bulkResult.backupPath).not.toBeNull();

        const claudeSharedStat = yield* Effect.promise(() =>
          NodeFSP.lstat(NodePath.join(claudeSkills, "shared-helper")),
        );
        const codexSharedStat = yield* Effect.promise(() =>
          NodeFSP.lstat(NodePath.join(codexSkills, "shared-helper")),
        );
        expect(claudeSharedStat.isSymbolicLink()).toBe(true);
        expect(codexSharedStat.isSymbolicLink()).toBe(true);

        const conflictResult = yield* Effect.gen(function* () {
          const svc = yield* FineSkillsService.FineSkillsService;
          return yield* svc.adoptSkills({
            slug: "conflicting-skill",
            preferredSourcePath: codexConflictPath,
            scope: "user",
          });
        }).pipe(Effect.provide(env.layer));
        expect(conflictResult.adoptedSlugs).toEqual(["conflicting-skill"]);

        const resolvedViaClaude = yield* Effect.promise(() =>
          NodeFSP.readFile(NodePath.join(claudeSkills, "conflicting-skill", "SKILL.md"), "utf8"),
        );
        expect(resolvedViaClaude).toContain("Codex version");
        const claudeConflictStat = yield* Effect.promise(() =>
          NodeFSP.lstat(NodePath.join(claudeSkills, "conflicting-skill")),
        );
        expect(claudeConflictStat.isSymbolicLink()).toBe(true);
      }),
  );

  it.effect("manages project-scoped symlinks cleanly with .git/info/exclude", () =>
    Effect.gen(function* () {
      const env = yield* makeTempEnv();
      const storeDir = NodePath.join(env.stateDir, "skills");
      yield* Effect.promise(() =>
        writeSkillDir(
          storeDir,
          "repo-deploy",
          "---\nname: Repo Deploy\ndescription: Project deploy steps\n---\n",
        ),
      );

      const enabledOverview = yield* Effect.gen(function* () {
        const svc = yield* FineSkillsService.FineSkillsService;
        return yield* svc.toggleTarget({
          slug: "repo-deploy",
          targetIds: ["claude"],
          enabled: true,
          scope: "project",
          workspaceRoot: env.workspaceRoot,
        });
      }).pipe(Effect.provide(env.layer));

      const claudeBinding = enabledOverview.skills
        .find((s) => s.slug === "repo-deploy")
        ?.bindings.find((b) => b.targetId === "claude");
      expect(claudeBinding?.kind).toBe("symlink");

      const excludeAfterAdd = yield* Effect.promise(() =>
        NodeFSP.readFile(NodePath.join(env.workspaceRoot, ".git", "info", "exclude"), "utf8"),
      );
      expect(excludeAfterAdd).toContain(".claude/skills/repo-deploy");

      yield* Effect.gen(function* () {
        const svc = yield* FineSkillsService.FineSkillsService;
        return yield* svc.toggleTarget({
          slug: "repo-deploy",
          targetIds: ["claude"],
          enabled: false,
          scope: "project",
          workspaceRoot: env.workspaceRoot,
        });
      }).pipe(Effect.provide(env.layer));

      const excludeAfterRemove = yield* Effect.promise(() =>
        NodeFSP.readFile(NodePath.join(env.workspaceRoot, ".git", "info", "exclude"), "utf8"),
      );
      expect(excludeAfterRemove).not.toContain(".claude/skills/repo-deploy");
    }),
  );

  it.effect("detects and auto-fixes broken symlinks and drifted duplicate copies via doctor", () =>
    Effect.gen(function* () {
      const env = yield* makeTempEnv();
      const storeDir = NodePath.join(env.stateDir, "skills");
      const claudeSkills = NodePath.join(env.homeDir, ".claude", "skills");
      const codexSkills = NodePath.join(env.homeDir, ".codex", "skills");

      yield* Effect.promise(async () => {
        await writeSkillDir(
          storeDir,
          "healthy-skill",
          "---\nname: Healthy Skill\ndescription: Canonical\n---\nv2\n",
        );
        await writeSkillDir(
          claudeSkills,
          "healthy-skill",
          "---\nname: Healthy Skill\ndescription: Outdated copy\n---\nv1\n",
        );
        await NodeFSP.mkdir(codexSkills, { recursive: true });
        await NodeFSP.symlink(
          NodePath.join(env.root, "does-not-exist"),
          NodePath.join(codexSkills, "ghost-skill"),
        );
      });

      const overview = yield* Effect.gen(function* () {
        const svc = yield* FineSkillsService.FineSkillsService;
        return yield* svc.getOverview({ scope: "user" });
      }).pipe(Effect.provide(env.layer));

      expect(overview.doctorIssues.some((i) => i.kind === "broken-symlink")).toBe(true);
      expect(overview.doctorIssues.some((i) => i.kind === "copy-drift")).toBe(true);

      const fixed = yield* Effect.gen(function* () {
        const svc = yield* FineSkillsService.FineSkillsService;
        return yield* svc.fixDoctorIssues({ scope: "user" });
      }).pipe(Effect.provide(env.layer));

      expect(fixed.fixedCount).toBe(2);
      expect(fixed.overview.doctorIssues.filter((i) => i.fixable)).toEqual([]);

      const claudeStat = yield* Effect.promise(() =>
        NodeFSP.lstat(NodePath.join(claudeSkills, "healthy-skill")),
      );
      expect(claudeStat.isSymbolicLink()).toBe(true);
    }),
  );

  it.effect(
    "supports custom targets, protects builtin harness skills, and rejects unsafe slugs",
    () =>
      Effect.gen(function* () {
        const env = yield* makeTempEnv();
        const builtinDir = NodePath.join(env.stateDir, "fine-harness", "skills");
        yield* Effect.promise(() =>
          writeSkillDir(
            builtinDir,
            "fine-builtin",
            "---\nname: Fine Builtin\ndescription: Builtin skill\n---\n",
          ),
        );

        const withCustom = yield* Effect.gen(function* () {
          const svc = yield* FineSkillsService.FineSkillsService;
          return yield* svc.upsertCustomTarget({
            label: "Windsurf",
            userDir: "~/.codeium/windsurf/skills",
            projectRelativeDir: ".windsurf/skills",
            followsSymlinks: true,
          });
        }).pipe(Effect.provide(env.layer));

        expect(withCustom.targets.some((t) => t.id === "windsurf")).toBe(true);
        expect(withCustom.skills.find((s) => s.slug === "fine-builtin")?.origin).toBe("builtin");

        const deleteBuiltinExit = yield* Effect.exit(
          Effect.gen(function* () {
            const svc = yield* FineSkillsService.FineSkillsService;
            return yield* svc.deleteSkill({ slug: "fine-builtin" });
          }).pipe(Effect.provide(env.layer)),
        );
        expect(deleteBuiltinExit._tag).toBe("Failure");

        const badSlugExit = yield* Effect.exit(
          Effect.gen(function* () {
            const svc = yield* FineSkillsService.FineSkillsService;
            return yield* svc.getSkillDetail({ slug: "../outside" });
          }).pipe(Effect.provide(env.layer)),
        );
        expect(badSlugExit._tag).toBe("Failure");
      }),
  );

  it.effect(
    "supports custom central store pointing to an existing target dir without false duplicates",
    () =>
      Effect.gen(function* () {
        const env = yield* makeTempEnv();
        const agentsSkills = NodePath.join(env.homeDir, ".agents", "skills");
        yield* Effect.promise(() =>
          writeSkillDir(
            agentsSkills,
            "universal-skill",
            "---\nname: Universal Skill\ndescription: Stored directly in ~/.agents/skills\n---\n",
          ),
        );

        const overview = yield* Effect.gen(function* () {
          const svc = yield* FineSkillsService.FineSkillsService;
          return yield* svc.updateConfig({
            storeDir: "~/.agents/skills",
            scope: "user",
          });
        }).pipe(Effect.provide(env.layer));

        const skill = overview.skills.find((s) => s.slug === "universal-skill");
        expect(skill?.origin).toBe("managed");
        expect(skill?.duplicateCount).toBe(0);
        expect(overview.duplicateGroups).toEqual([]);
        expect(overview.doctorIssues.filter((i) => i.kind === "duplicate-copy")).toEqual([]);

        const agentsBinding = skill?.bindings.find((b) => b.targetId === "agents");
        expect(agentsBinding?.kind).toBe("symlink");
        expect(agentsBinding?.pointsToStore).toBe(true);

        // Disabling the target that IS the central store must be rejected to protect the source.
        const disableStoreExit = yield* Effect.exit(
          Effect.gen(function* () {
            const svc = yield* FineSkillsService.FineSkillsService;
            return yield* svc.toggleTarget({
              slug: "universal-skill",
              targetIds: ["agents"],
              enabled: false,
              scope: "user",
            });
          }).pipe(Effect.provide(env.layer)),
        );
        expect(disableStoreExit._tag).toBe("Failure");
      }),
  );
});
