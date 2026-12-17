import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProjectId, ThreadId, type Project } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { FetchHttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { DEFAULT_FINE_DOCKER_CONFIG } from "./dockerComposeParser.ts";
import * as FineDockerService from "./FineDockerService.ts";
import * as FineHarnessService from "./FineHarnessService.ts";
import * as FinePluginService from "./FinePluginService.ts";
import { parseFilteredHostLogEntries, parsePluginXml } from "./pluginTemplates.ts";

function makeTestProjectServiceLayer() {
  return Layer.effect(
    ProjectService.ProjectService,
    Effect.gen(function* () {
      const store = yield* Ref.make(new Map<ProjectId, Project>());
      const makeProject = (
        projectId: ProjectId,
        title: string,
        workspaceRoot: string,
      ): Project => ({
        id: projectId,
        title,
        workspaceRoot,
        defaultModelSelection: null,
        scripts: [],
        createdAt: "2026-11-30T00:00:00.000Z",
        updatedAt: "2026-11-30T00:00:00.000Z",
        deletedAt: null,
      });

      return ProjectService.ProjectService.of({
        topologyRevision: Effect.succeed(0),
        create: (input) =>
          Effect.gen(function* () {
            const created = makeProject(input.projectId, input.title, input.workspaceRoot);
            yield* Ref.update(store, (prev) => {
              const next = new Map(prev);
              next.set(input.projectId, created);
              return next;
            });
            return created;
          }),
        bootstrap: (input) =>
          Effect.succeed({
            project: makeProject(input.projectId, input.title, input.workspaceRoot),
            created: true,
          }),
        update: (input) =>
          Effect.gen(function* () {
            const map = yield* Ref.get(store);
            const existing = map.get(input.projectId);
            if (!existing) {
              return yield* new ProjectService.ProjectNotFoundError({ projectId: input.projectId });
            }
            return existing;
          }),
        delete: (input) =>
          Effect.fail(new ProjectService.ProjectNotFoundError({ projectId: input.projectId })),
        finishClone: (input) =>
          Effect.fail(new ProjectService.ProjectNotFoundError({ projectId: input.projectId })),
        getById: (projectId) =>
          Effect.map(Ref.get(store), (map) => Option.fromUndefinedOr(map.get(projectId))),
        getByWorkspaceRoot: (workspaceRoot) =>
          Effect.map(Ref.get(store), (map) => {
            for (const project of map.values()) {
              if (project.workspaceRoot === workspaceRoot) {
                return Option.some(project);
              }
            }
            return Option.none();
          }),
        workspaceScanDirectory: (cwd) => Effect.succeed(cwd),
        snapshot: Effect.succeed({ projects: [], updatedAt: "2026-11-30T00:00:00.000Z" }),
        listPage: () => Effect.succeed({ projects: [], nextCursor: null }),
        getShell: () => Effect.succeedNone,
        listShells: () => Effect.succeed([]),
      });
    }),
  );
}

const makeStubProcessRunnerLayer = () =>
  Layer.effect(
    ProcessRunner.ProcessRunner,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      return ProcessRunner.ProcessRunner.of({
        run: (input) =>
          Effect.gen(function* () {
            if (input.command === "git" && input.args[0] === "init" && input.cwd) {
              const infoDir = path.join(input.cwd, ".git", "info");
              yield* fs.makeDirectory(infoDir, { recursive: true });
              yield* fs.writeFileString(path.join(infoDir, "exclude"), "# git exclude\n");
            }
            return {
              stdout: "stub ok\n",
              stderr: "",
              code: 0 as ProcessRunner.ProcessRunOutput["code"],
              timedOut: false,
              stdoutTruncated: false,
              stderrTruncated: false,
              stdoutInvalidUtf8: false,
              stderrInvalidUtf8: false,
            };
          }).pipe(Effect.orDie),
      });
    }),
  );

const withFineCodeTestEnv = <A, E>(
  run: (ctx: {
    readonly baseDir: string;
    readonly harness: FineHarnessService.FineHarnessService["Service"];
    readonly plugin: FinePluginService.FinePluginService["Service"];
    readonly projects: ProjectService.ProjectService["Service"];
    readonly fs: FileSystem.FileSystem;
    readonly path: Path.Path;
  }) => Effect.Effect<A, E>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "finecode-service-test-" });

      const basePlatformLayer = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
      const configLayer = ServerConfig.layerTest(baseDir, baseDir).pipe(
        Layer.provide(basePlatformLayer),
      );
      const stubProcessLayer = makeStubProcessRunnerLayer().pipe(Layer.provide(basePlatformLayer));
      const projectLayer = makeTestProjectServiceLayer();
      const harnessLayer = FineHarnessService.layer.pipe(
        Layer.provide(Layer.mergeAll(configLayer, stubProcessLayer)),
        Layer.provide(basePlatformLayer),
      );
      const dockerLayer = FineDockerService.layer.pipe(
        Layer.provide(Layer.mergeAll(stubProcessLayer, FetchHttpClient.layer)),
        Layer.provide(basePlatformLayer),
      );
      const pluginLayer = FinePluginService.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            configLayer,
            stubProcessLayer,
            projectLayer,
            harnessLayer,
            dockerLayer,
            FetchHttpClient.layer,
          ),
        ),
        Layer.provide(basePlatformLayer),
      );
      const fullLayer = Layer.mergeAll(configLayer, projectLayer, harnessLayer, pluginLayer).pipe(
        Layer.provideMerge(basePlatformLayer),
      );

      return yield* Effect.gen(function* () {
        const harness = yield* FineHarnessService.FineHarnessService;
        const plugin = yield* FinePluginService.FinePluginService;
        const projects = yield* ProjectService.ProjectService;
        return yield* run({ baseDir, harness, plugin, projects, fs, path });
      }).pipe(Effect.provide(fullLayer));
    }),
  ).pipe(Effect.provide(NodeServices.layer));

describe("pluginTemplates parsers", () => {
  it("parses CDATA tags, extension points, and common Java package prefix from plugin.xml", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<plugin>
  <id>com.finebi.plugin.rsl.indicator.tree</id>
  <name><![CDATA[指标树分析组件]]></name>
  <active>yes</active>
  <version>2.4.1</version>
  <env-version>7.0</env-version>
  <function-recorder class="com.finebi.plugin.rsl.indicator.recorder.IndicatorRecorder"/>
  <extra-core>
    <LocaleFinder class="com.finebi.plugin.rsl.indicator.locale.IndicatorLocaleFinder"/>
  </extra-core>
  <extra-decision>
    <ControllerRegisterProvider class="com.finebi.plugin.rsl.indicator.web.IndicatorController"/>
    <CustomComponentProvider class="com.finebi.plugin.rsl.indicator.component.IndicatorTreeComponent"/>
  </extra-decision>
</plugin>`;

    const parsed = parsePluginXml(xml);
    assert.equal(parsed.pluginId, "com.finebi.plugin.rsl.indicator.tree");
    assert.equal(parsed.name, "指标树分析组件");
    assert.equal(parsed.version, "2.4.1");
    assert.equal(parsed.envVersion, "7.0");
    assert.equal(parsed.javaPackagePrefix, "com.finebi.plugin.rsl.indicator");
    assert.equal(parsed.extensionPoints.length, 4);
  });

  it("filters multi-line fanruan.log stack traces by plugin Java package prefix", () => {
    const sampleLog = [
      "2026-11-30 14:10:01 INFO [http-nio-37799-exec-1] Starting FineBI engine...",
      "2026-11-30 14:10:05 ERROR [http-nio-37799-exec-4] Uncaught error in widget render",
      "java.lang.NullPointerException: indicator node is null",
      "\tat com.finebi.plugin.rsl.indicator.service.TreeBuilder.build(TreeBuilder.java:87)",
      "\tat com.finebi.plugin.rsl.indicator.web.IndicatorController.query(IndicatorController.java:42)",
      "2026-11-30 14:10:09 ERROR [pool-2-thread-1] Unrelated database timeout",
      "\tat com.fr.third.alibaba.druid.pool.DruidDataSource.pollLast(DruidDataSource.java:1920)",
    ].join("\n");

    const filtered = parseFilteredHostLogEntries(sampleLog, "com.finebi.plugin.rsl.indicator", 10);
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0]?.level, "ERROR");
    assert.include(filtered[0]?.stackTrace ?? "", "TreeBuilder.java:87");
  });
});

describe("FineHarnessService & FinePluginService", () => {
  it.effect(
    "seeds global harness assets, searches SPI knowledge, scaffolds a plugin, and enforces redline checks",
    () =>
      withFineCodeTestEnv(({ baseDir, harness, plugin, fs, path }) =>
        Effect.gen(function* () {
          yield* harness.ensureSeeded;
          const status = yield* harness.getStatus;
          assert.isAbove(status.knowledgeEntryCount, 0);
          assert.isAbove(status.skillCount, 0);
          assert.isAbove(status.ruleCount, 0);
          assert.isTrue(
            yield* fs.exists(path.join(harness.managedDir, ".claude-plugin", "plugin.json")),
          );

          const spiHits = yield* harness.searchKnowledge({
            query: "CustomComponentProvider 仪表板组件",
            domain: "extension",
            limit: 5,
          });
          assert.isAbove(spiHits.hits.length, 0);
          assert.include(spiHits.hits[0]?.title ?? "", "CustomComponentProvider");

          const parentDir = path.join(baseDir, "projects");
          const scaffolded = yield* plugin.scaffoldPlugin({
            displayName: "指标树增强插件",
            moduleName: "plugin-bi-indicator-tree",
            product: "finebi-7.0",
            template: "bi-fullstack",
            javaPackage: "com.finebi.plugin.indicator.tree",
            pluginId: "com.finebi.plugin.indicator.tree",
            parentDirectory: parentDir,
            includeConfigClass: true,
            includeLocale: true,
            includePersistence: "finedb",
          });

          assert.isTrue(yield* fs.exists(path.join(scaffolded.workspaceRoot, "plugin.xml")));
          assert.isTrue(yield* fs.exists(path.join(scaffolded.workspaceRoot, "t3.json")));
          assert.isTrue(
            yield* fs.exists(
              path.join(scaffolded.workspaceRoot, ".claude", "rules", "_finecode", "plugin-xml.md"),
            ),
          );
          const gitExclude = yield* fs.readFileString(
            path.join(scaffolded.workspaceRoot, ".git", "info", "exclude"),
          );
          assert.include(gitExclude, ".claude/rules/_finecode");

          const cleanCheck = yield* plugin.verifyAndBuild({
            projectId: scaffolded.projectId,
            skipGradleBuild: true,
          });
          assert.isTrue(cleanCheck.ok);
          assert.equal(cleanCheck.issues.filter((issue) => issue.severity === "error").length, 0);

          const badJavaFile = path.join(
            scaffolded.workspaceRoot,
            "src",
            "main",
            "java",
            "com",
            "finebi",
            "plugin",
            "indicator",
            "tree",
            "BadDebugLog.java",
          );
          yield* fs.writeFileString(
            badJavaFile,
            `package com.finebi.plugin.indicator.tree;\npublic class BadDebugLog {\n  public void run() { System.out.println("forbidden"); }\n}\n`,
          );

          const failedCheck = yield* plugin.verifyAndBuild({
            projectId: scaffolded.projectId,
            skipGradleBuild: true,
          });
          assert.isFalse(failedCheck.ok);
          assert.isTrue(failedCheck.issues.some((issue) => issue.rule === "logging-redline"));

          const localWebroot = path.join(baseDir, "webroot");
          yield* fs.makeDirectory(path.join(localWebroot, "logs"), { recursive: true });
          yield* fs.writeFileString(
            path.join(localWebroot, "logs", "fanruan.log"),
            [
              "2026-11-30 15:00:00 ERROR [exec-2] Plugin render crash",
              "java.lang.IllegalStateException: broken metric tree state",
              "\tat com.finebi.plugin.indicator.tree.web.PluginController.status(PluginController.java:24)",
            ].join("\n"),
          );

          yield* plugin.updateHostProfile({
            projectId: scaffolded.projectId,
            mode: "local",
            serverUrl: "http://localhost:37799/webroot/decision",
            localWebrootPath: localWebroot,
            testDashboardPath: "",
            username: "admin",
            password: "secret-password",
            logPackageFilter: "com.finebi.plugin.indicator.tree",
          });

          const logs = yield* plugin.readHostLogs({
            projectId: scaffolded.projectId,
            maxEntries: 10,
          });
          assert.equal(logs.entries.length, 1);
          assert.include(logs.entries[0]?.stackTrace ?? "", "PluginController.java:24");

          // Verify built-in Docker/Dora/plugin skill bundles are seeded with references and scripts.
          const harnessStatus = yield* harness.getStatus;
          assert.isTrue(harnessStatus.skillCount >= 4);
          assert.isTrue(
            yield* fs.exists(
              path.join(harnessStatus.managedDir, "skills", "finebi-docker-deploy", "SKILL.md"),
            ),
          );
          assert.isTrue(
            yield* fs.exists(
              path.join(
                harnessStatus.managedDir,
                "skills",
                "finebi-docker-deploy",
                "scripts",
                "audit_product_jars.py",
              ),
            ),
          );
          assert.isTrue(
            yield* fs.exists(
              path.join(
                harnessStatus.managedDir,
                "skills",
                "dora-local-deploy",
                "scripts",
                "dora-local.sh",
              ),
            ),
          );
          assert.isTrue(
            yield* fs.exists(
              path.join(harnessStatus.managedDir, "skills", "finebi-plugin-deploy", "SKILL.md"),
            ),
          );

          // Verify project-level multi-environment CRUD and per-thread environment selection isolation.
          const addedDockerA = yield* plugin.upsertHostEnvironment({
            projectId: scaffolded.projectId,
            id: "docker-release",
            name: "finebi-release (:18075)",
            mode: "docker",
            serverUrl: "http://localhost:18075/webroot/decision",
            localWebrootPath: "",
            testDashboardPath: "",
            username: "admin",
            password: "pw-a",
            logPackageFilter: "",
            setAsDefault: true,
            docker: {
              ...DEFAULT_FINE_DOCKER_CONFIG,
              composeFilePath: "/tmp/finebi-release/compose.yaml",
              composeProjectName: "finebi-release",
            },
          });
          assert.equal(addedDockerA.defaultEnvironmentId, "docker-release");

          yield* plugin.upsertHostEnvironment({
            projectId: scaffolded.projectId,
            id: "docker-dev",
            name: "finebi-dev (:18090)",
            mode: "docker",
            serverUrl: "http://localhost:18090/webroot/decision",
            localWebrootPath: "",
            testDashboardPath: "",
            username: "admin",
            password: "pw-b",
            logPackageFilter: "",
            docker: {
              ...DEFAULT_FINE_DOCKER_CONFIG,
              composeFilePath: "/tmp/finebi-dev/compose.yaml",
              composeProjectName: "finebi-dev",
            },
          });

          const threadAlpha = ThreadId.make("thread-alpha");
          const threadBeta = ThreadId.make("thread-beta");
          yield* plugin.selectThreadHostEnvironment({
            projectId: scaffolded.projectId,
            threadId: threadBeta,
            environmentId: "docker-dev",
          });

          const statusAlpha = yield* plugin.getProjectStatus({
            projectId: scaffolded.projectId,
            threadId: threadAlpha,
          });
          const statusBeta = yield* plugin.getProjectStatus({
            projectId: scaffolded.projectId,
            threadId: threadBeta,
          });
          assert.equal(statusAlpha.activeEnvironmentId, "docker-release");
          assert.equal(statusBeta.activeEnvironmentId, "docker-dev");
          assert.equal(statusBeta.hostProfile.serverUrl, "http://localhost:18090/webroot/decision");

          const afterDelete = yield* plugin.deleteHostEnvironment({
            projectId: scaffolded.projectId,
            environmentId: "docker-dev",
          });
          assert.isFalse(afterDelete.environments.some((env) => env.id === "docker-dev"));
          const statusBetaFallback = yield* plugin.getProjectStatus({
            projectId: scaffolded.projectId,
            threadId: threadBeta,
          });
          assert.equal(statusBetaFallback.activeEnvironmentId, "docker-release");
        }),
      ),
  );
});
