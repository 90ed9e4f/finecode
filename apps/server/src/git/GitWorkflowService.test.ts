import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as FileSystem from "effect/FileSystem";

import * as ServerConfig from "../config.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as GitManager from "./GitManager.ts";
import * as GitWorkflowService from "./GitWorkflowService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";

const gitWorkflowTestLayer = GitWorkflowService.layer.pipe(
  Layer.provide(
    Layer.mock(VcsDriverRegistry.VcsDriverRegistry)({
      resolve: () => Effect.succeed({ kind: "git" } as VcsDriverRegistry.VcsDriverHandle),
      detect: () => Effect.succeed({ kind: "git" } as VcsDriverRegistry.VcsDriverHandle),
    }),
  ),
  Layer.provide(Layer.mock(GitManager.GitManager)({})),
  Layer.provideMerge(GitVcsDriver.layer),
  Layer.provideMerge(VcsProcess.layer),
  Layer.provideMerge(
    ServerConfig.layerTest(process.cwd(), { prefix: "t3-git-workflow-" }).pipe(
      Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    ),
  ),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("GitWorkflowService", (it) => {
  it.effect("finds a name among the refs of every namespace", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-ref-named-" });
      const workflow = yield* GitWorkflowService.GitWorkflowService;
      const driver = yield* GitVcsDriver.GitVcsDriver;
      for (const args of [
        ["init", "-b", "main"],
        ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--allow-empty", "-m", "init"],
        ["update-ref", "refs/remotes/upstream/feature/topic", "HEAD"],
        ["symbolic-ref", "refs/remotes/origin/alias", "refs/heads/main"],
        ["update-ref", "refs/mirror/origin/mirrored", "HEAD"],
      ]) {
        yield* driver.execute({ operation: "test.setupRepo", cwd, args });
      }
      const found = yield* Effect.forEach(
        ["main", "feature/topic", "alias", "mirrored", "t3/renamed", "feature/*"],
        (refName) => workflow.hasRefNamed({ cwd, refName }),
      );
      assert.deepEqual(found, [true, true, true, true, false, false]);
    }).pipe(Effect.scoped, Effect.provide(gitWorkflowTestLayer)),
  );

  it.effect("safely deletes a merged local branch and invalidates cached refs", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-delete-branch-" });
      const worktree = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-delete-worktree-" });
      const workflow = yield* GitWorkflowService.GitWorkflowService;
      const driver = yield* GitVcsDriver.GitVcsDriver;
      const commit = ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--allow-empty", "-m"];
      for (const args of [
        ["init", "-b", "main"],
        [...commit, "init"],
        ["branch", "merged"],
        ["remote", "add", "origin", cwd],
        ["update-ref", "refs/remotes/origin/merged", "HEAD"],
        ["worktree", "add", "-b", "checked-out", worktree],
        ["switch", "-c", "unmerged"],
        [...commit, "unmerged"],
        ["switch", "main"],
      ]) {
        yield* driver.execute({ operation: "test.setupRepo", cwd, args });
      }

      const listNames = () =>
        driver
          .listRefs({ cwd, includeMatchingRemoteRefs: true })
          .pipe(Effect.map(({ refs }) => refs.map(({ name }) => name).sort()));
      assert.deepEqual(yield* listNames(), [
        "checked-out",
        "main",
        "merged",
        "origin/merged",
        "unmerged",
      ]);

      yield* workflow.deleteLocalBranch({ cwd, refName: "merged" });
      assert.deepEqual(yield* listNames(), ["checked-out", "main", "origin/merged", "unmerged"]);

      for (const [refName, reason] of [
        ["main", "branch_checked_out_in_worktree"],
        ["checked-out", "branch_checked_out_in_worktree"],
        ["unmerged", "branch_not_fully_merged"],
        ["origin/merged", "ref_not_found"],
      ] as const) {
        const error = yield* Effect.flip(workflow.deleteLocalBranch({ cwd, refName }));
        assert.strictEqual(error.reason, reason);
      }
      assert.deepEqual(yield* listNames(), ["checked-out", "main", "origin/merged", "unmerged"]);
    }).pipe(Effect.scoped, Effect.provide(gitWorkflowTestLayer)),
  );

  it.effect("reports whether one ref is an ancestor of another", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-ancestor-" });
      const workflow = yield* GitWorkflowService.GitWorkflowService;
      const driver = yield* GitVcsDriver.GitVcsDriver;
      for (const args of [
        ["init", "-b", "main"],
        ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--allow-empty", "-m", "first"],
        ["branch", "behind"],
        ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--allow-empty", "-m", "second"],
      ]) {
        yield* driver.execute({ operation: "test.setupRepo", cwd, args });
      }
      const cases = [
        ["refs/heads/behind", "refs/heads/main"],
        ["refs/heads/main", "refs/heads/behind"],
        ["refs/heads/main", "refs/heads/main"],
      ] as const;
      const found = yield* Effect.forEach(cases, ([ancestor, descendant]) =>
        workflow.isAncestor({ cwd, ancestor, descendant }),
      );
      assert.deepEqual(found, [true, false, true]);
      const missing = yield* workflow
        .isAncestor({ cwd, ancestor: "refs/heads/missing", descendant: "refs/heads/main" })
        .pipe(Effect.flip);
      assert.strictEqual(missing._tag, "GitCommandError");
    }).pipe(Effect.scoped, Effect.provide(gitWorkflowTestLayer)),
  );

  it.effect("lists local branches and worktrees with merge and dirty status", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-overview-repo-" });
      const worktree = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-overview-wt-" });
      const workflow = yield* GitWorkflowService.GitWorkflowService;
      const driver = yield* GitVcsDriver.GitVcsDriver;
      const commit = ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--allow-empty", "-m"];
      for (const args of [
        ["init", "-b", "main"],
        [...commit, "init"],
        ["branch", "t3/merged-task"],
        ["worktree", "add", "-b", "feat/active", worktree],
        ["switch", "-c", "feat/unmerged"],
        [...commit, "unmerged work"],
        ["switch", "main"],
      ]) {
        yield* driver.execute({ operation: "test.setupRepo", cwd, args });
      }
      yield* fileSystem.writeFileString(`${worktree}/dirty.txt`, "untracked\n");

      const overview = yield* workflow.workspaceOverview({ cwd });
      assert.strictEqual(overview.isRepo, true);
      assert.strictEqual(overview.defaultBranch, "main");
      assert.strictEqual(overview.currentBranch, "main");
      assert.strictEqual(overview.worktrees.length, 2);

      const secondary = overview.worktrees.find((wt) => !wt.isMain);
      assert.isDefined(secondary);
      assert.strictEqual(secondary?.branch, "feat/active");
      assert.strictEqual(secondary?.dirtyCount, 1);
      assert.strictEqual(secondary?.mergedIntoDefault, true);

      const mergedT3 = overview.branches.find((branch) => branch.name === "t3/merged-task");
      assert.strictEqual(mergedT3?.isT3Managed, true);
      assert.strictEqual(mergedT3?.mergedIntoDefault, true);
      assert.strictEqual(mergedT3?.worktreePath, null);

      const unmerged = overview.branches.find((branch) => branch.name === "feat/unmerged");
      assert.strictEqual(unmerged?.mergedIntoDefault, false);
      assert.strictEqual(unmerged?.subject, "unmerged work");
    }).pipe(Effect.scoped, Effect.provide(gitWorkflowTestLayer)),
  );

  it.effect("infers parent branch lineage for stacked branches and detached worktrees", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-lineage-repo-" });
      const wtDrawing = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-lineage-draw-" });
      const wtDetached = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-lineage-det-" });
      const workflow = yield* GitWorkflowService.GitWorkflowService;
      const driver = yield* GitVcsDriver.GitVcsDriver;
      const commit = ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--allow-empty", "-m"];
      for (const args of [
        ["init", "-b", "main"],
        [...commit, "root"],
        ["switch", "-c", "feature"],
        [...commit, "feature work"],
        ["worktree", "add", "-b", "feat/drawing", wtDrawing],
        ["worktree", "add", "--detach", wtDetached],
        ["switch", "-c", "codex/experiment"],
        [...commit, "codex step"],
        ["switch", "feature"],
      ]) {
        yield* driver.execute({ operation: "test.setupRepo", cwd, args });
      }
      yield* driver.execute({
        operation: "test.detachedCommit",
        cwd: wtDetached,
        args: [...commit, "detached step"],
      });

      const overview = yield* workflow.workspaceOverview({ cwd });
      const byName = new Map(overview.branches.map((branch) => [branch.name, branch]));

      assert.strictEqual(byName.get("main")?.parentBranch, null);
      assert.strictEqual(byName.get("feature")?.parentBranch, "main");
      assert.strictEqual(byName.get("feature")?.commitsAheadOfParent, 1);
      assert.strictEqual(byName.get("feat/drawing")?.parentBranch, "feature");
      assert.strictEqual(byName.get("feat/drawing")?.commitsAheadOfParent, 0);
      assert.strictEqual(byName.get("codex/experiment")?.parentBranch, "feature");
      assert.strictEqual(byName.get("codex/experiment")?.commitsAheadOfParent, 1);

      const detachedWt = overview.worktrees.find((wt) => wt.detached);
      assert.isDefined(detachedWt);
      assert.strictEqual(detachedWt?.parentBranch, "feature");
      assert.strictEqual(detachedWt?.commitsAheadOfParent, 1);
    }).pipe(Effect.scoped, Effect.provide(gitWorkflowTestLayer)),
  );
});
