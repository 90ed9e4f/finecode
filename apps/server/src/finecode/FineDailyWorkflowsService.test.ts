/* oxlint-disable effecttsgo/node-builtin-import -- temp fixtures create isolated workflow directories on disk. */
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import * as FineDailyWorkflowsService from "./FineDailyWorkflowsService.ts";

const tempRoots: Array<string> = [];

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../../../..");

const makeTestLayer = (input: {
  readonly cwd: string;
  readonly baseDir: string;
  readonly homeDir: string;
  readonly envDir?: string | null;
  readonly bundledDir?: string | null;
  readonly searchRoots?: ReadonlyArray<string>;
}) => {
  const configLayer = ServerConfig.ServerConfig.layerTest(input.cwd, input.baseDir).pipe(
    Layer.provide(NodeServices.layer),
  );
  return Layer.effect(
    FineDailyWorkflowsService.FineDailyWorkflowsService,
    FineDailyWorkflowsService.makeFineDailyWorkflowsService({
      homeDir: input.homeDir,
      envDir: input.envDir ?? null,
      bundledDir: input.bundledDir ?? null,
      ...(input.searchRoots ? { searchRoots: input.searchRoots } : {}),
    }),
  ).pipe(Layer.provide(configLayer), Layer.provide(NodeServices.layer));
};

afterEach(async () => {
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop();
    if (dir) {
      await NodeFSP.rm(dir, { recursive: true, force: true });
    }
  }
});

describe("FineDailyWorkflowsService", () => {
  it.effect("discovers repository daily workflows and reads detail markdown + SVG", () =>
    Effect.gen(function* () {
      const tmp = yield* Effect.promise(() =>
        NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "fine-daily-workflows-")),
      );
      tempRoots.push(tmp);
      const layer = makeTestLayer({
        cwd: REPO_ROOT,
        baseDir: NodePath.join(tmp, "base"),
        homeDir: NodePath.join(tmp, "home"),
        searchRoots: [REPO_ROOT],
      });

      yield* Effect.gen(function* () {
        const svc = yield* FineDailyWorkflowsService.FineDailyWorkflowsService;
        const listed = yield* svc.listWorkflows();

        expect(listed.workflows.length).toBeGreaterThanOrEqual(2);
        expect(listed.workflows[0]?.id).toBe("jira-bug-automation");
        expect(listed.workflows[0]?.order).toBe("01");
        expect(listed.workflows[0]?.status).toBe("implemented");
        expect(listed.workflows[0]?.hasFlowchart).toBe(true);
        expect(listed.workflows[1]?.id).toBe("feature-refactor-automation");
        expect(listed.workflows[1]?.order).toBe("02");
        expect(listed.workflows[1]?.extraMeta.some((m) => m.key === "worklogSchedule")).toBe(true);

        const detail = yield* svc.getWorkflowDetail("jira-bug-automation");
        expect(detail.flowchartSvg).toContain("<svg");
        expect(detail.flowchartDesc).toContain("有向箭头");
        expect(detail.markdown).not.toContain("![Jira Bug 处理流程图](./flowchart.svg)");
        expect(detail.rawMarkdown).toContain("id: jira-bug-automation");
        expect(detail.files.map((f) => f.relativePath)).toContain("flowchart.svg");
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("prefers user directory overrides and blocks diagram path traversal", () =>
    Effect.gen(function* () {
      const tmp = yield* Effect.promise(() =>
        NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "fine-daily-workflows-override-")),
      );
      tempRoots.push(tmp);
      const homeDir = NodePath.join(tmp, "home");
      const workspaceDir = NodePath.join(tmp, "workspace");
      const userWfDir = NodePath.join(homeDir, ".finecode", "daily-workflows", "01-custom");
      const workspaceWfDir = NodePath.join(
        workspaceDir,
        "docs",
        "finecode",
        "daily-workflows",
        "01-custom",
      );
      const traversalWfDir = NodePath.join(
        workspaceDir,
        "docs",
        "finecode",
        "daily-workflows",
        "02-traversal",
      );

      yield* Effect.promise(async () => {
        await NodeFSP.mkdir(userWfDir, { recursive: true });
        await NodeFSP.mkdir(workspaceWfDir, { recursive: true });
        await NodeFSP.mkdir(traversalWfDir, { recursive: true });
        await NodeFSP.writeFile(
          NodePath.join(tmp, "secret.svg"),
          "<svg><text>secret</text></svg>",
          "utf8",
        );
        await NodeFSP.writeFile(
          NodePath.join(userWfDir, "workflow.md"),
          `---\nid: demo-flow\nname: User Override Flow\nstatus: designed\n---\n# User Override Flow\n\nCustom user summary.\n`,
          "utf8",
        );
        await NodeFSP.writeFile(
          NodePath.join(workspaceWfDir, "workflow.md"),
          `---\nid: demo-flow\nname: Workspace Flow\nstatus: draft\n---\n# Workspace Flow\n`,
          "utf8",
        );
        await NodeFSP.writeFile(
          NodePath.join(traversalWfDir, "workflow.md"),
          `---\nid: traversal-flow\nname: Traversal Flow\ndiagram: ../../../../secret.svg\n---\n# Traversal Flow\n`,
          "utf8",
        );
      });

      const layer = makeTestLayer({
        cwd: workspaceDir,
        baseDir: NodePath.join(tmp, "base"),
        homeDir,
        searchRoots: [workspaceDir],
      });

      yield* Effect.gen(function* () {
        const svc = yield* FineDailyWorkflowsService.FineDailyWorkflowsService;
        const listed = yield* svc.listWorkflows();

        expect(listed.workflows).toHaveLength(2);
        const override = listed.workflows.find((w) => w.id === "demo-flow");
        expect(override?.name).toBe("User Override Flow");
        expect(override?.sourceKind).toBe("user");
        expect(override?.status).toBe("designed");

        const traversal = listed.workflows.find((w) => w.id === "traversal-flow");
        expect(traversal?.hasFlowchart).toBe(false);
        expect(traversal?.flowchartFilePath).toBeNull();
      }).pipe(Effect.provide(layer));
    }),
  );
});
