import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { describe, expect, it } from "@effect/vitest";

import * as ServerConfig from "../config.ts";
import * as ProjectionStoreV2 from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as FineSelfIterationService from "./FineSelfIterationService.ts";

describe("FineSelfIterationService helpers", () => {
  it("strips injected runtime envelopes and keeps real user intent", () => {
    const raw =
      "<t3_code_instructions>long rules</t3_code_instructions>\n<user_request>\n我想每天自动汇总待办\n</user_request><runtime_info>info</runtime_info>";
    expect(FineSelfIterationService.stripInjectedPromptNoise(raw)).toBe("我想每天自动汇总待办");
  });

  it("computes next scheduled scan at dailyTime without skipping when baseline is set", () => {
    const localZone = DateTime.zoneMakeLocal();
    const baseMorning = DateTime.makeZonedUnsafe(
      { year: 2026, month: 12, day: 17, hour: 9, minute: 0, second: 0 },
      { timeZone: localZone, adjustForTimeZone: true },
    );
    const afterDue = DateTime.add(baseMorning, { minutes: 31 });
    const expectedDue = DateTime.formatIso(
      DateTime.toUtc(DateTime.add(baseMorning, { minutes: 30 })),
    );

    const nextBeforeDue = FineSelfIterationService.computeNextScanAt(
      { enabled: true, intervalHours: 24, dailyTime: "09:30" },
      null,
      DateTime.toEpochMillis(baseMorning),
      DateTime.formatIso(DateTime.toUtc(baseMorning)),
    );
    expect(nextBeforeDue).toBe(expectedDue);

    // Still returns today's 09:30 once due so tickPoller fires instead of skipping to tomorrow.
    const nextAfterDue = FineSelfIterationService.computeNextScanAt(
      { enabled: true, intervalHours: 24, dailyTime: "09:30" },
      null,
      DateTime.toEpochMillis(afterDue),
      DateTime.formatIso(DateTime.toUtc(baseMorning)),
    );
    expect(nextAfterDue).toBe(expectedDue);
  });

  it("extracts fallback JSON proposals from assistant output", () => {
    const reply = [
      "分析完成：",
      "```json",
      JSON.stringify({
        summary: "发现 1 条高频习惯",
        proposals: [
          {
            fingerprint: "one-click-html-chrome",
            title: "一键用默认浏览器打开 HTML",
            kind: "feature",
            frequency: "近 7 天出现 4 次",
            summary: "频繁需要用 Chrome 打开生成的 HTML 原型",
            problem: "目前菜单只有内置浏览器打开",
            proposal: "增加在系统浏览器中打开入口",
            evidenceThreadIds: ["thread-1"],
          },
        ],
      }),
      "```",
    ].join("\n");
    const extracted = FineSelfIterationService.extractFallbackProposalsJson(reply);
    expect(extracted?.summary).toBe("发现 1 条高频习惯");
    expect(extracted?.proposals).toHaveLength(1);
    expect(extracted?.proposals[0]?.fingerprint).toBe("one-click-html-chrome");
  });
});

describe("FineSelfIterationService lifecycle", () => {
  it.effect(
    "scans recent user threads, records deduplicated proposals, and launches self-dev in main workspace",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tmpBase = yield* fs.makeTempDirectoryScoped({ prefix: "fine-self-iter-" });
        const repoDir = path.join(tmpBase, "finecode-repo");
        yield* fs.makeDirectory(path.join(repoDir, "apps", "server", "src", "finecode"), {
          recursive: true,
        });

        const launchedInputs: Array<ThreadLaunchService.ThreadLaunchInput> = [];
        let launchSeq = 0;

        const projectId = ProjectId.make("proj-finecode");
        const userThreadId = ThreadId.make("thread-user-1");
        const selfThreadId = ThreadId.make("thread-self-ignore");
        const subagentThreadId = ThreadId.make("thread-subagent-ignore");
        const nowIso = "2026-12-17T08:00:00.000Z";
        const recentUtc = DateTime.makeUnsafe("2026-12-16T10:00:00.000Z");

        const testLayer = Layer.effect(
          FineSelfIterationService.FineSelfIterationService,
          FineSelfIterationService.make({
            baseDir: tmpBase,
            nowMs: () => Date.parse(nowIso),
          }),
        ).pipe(
          Layer.provide(
            Layer.mergeAll(
              ServerConfig.layerTest(tmpBase, tmpBase),
              Layer.succeed(ProjectService.ProjectService, {
                snapshot: Effect.succeed({
                  projects: [
                    {
                      id: projectId,
                      title: "finecode",
                      workspaceRoot: repoDir,
                      deletedAt: null,
                    },
                  ],
                } as never),
              } as unknown as ProjectService.ProjectService["Service"]),
              Layer.succeed(ServerSettings.ServerSettingsService, {
                getSettings: Effect.succeed({
                  defaultModelSelection: {
                    instanceId: ProviderInstanceId.make("codex"),
                    model: "gpt-5.3-codex",
                  },
                } as never),
              } as unknown as ServerSettings.ServerSettingsService["Service"]),
              Layer.succeed(ProjectionStoreV2.ProjectionStoreV2, {
                listActiveThreads: () =>
                  Effect.succeed([
                    {
                      id: userThreadId,
                      projectId,
                      title: "导出报表检查",
                      lineage: {},
                      updatedAt: recentUtc,
                    },
                    {
                      id: selfThreadId,
                      projectId,
                      title: "[自我迭代·历史归纳] 2026-12-16",
                      lineage: {},
                      updatedAt: recentUtc,
                    },
                    {
                      id: subagentThreadId,
                      projectId,
                      title: "子任务",
                      lineage: {},
                      delegatedFrom: {
                        environmentId: EnvironmentId.make("env-1"),
                        threadId: userThreadId,
                      },
                      updatedAt: recentUtc,
                    },
                  ] as never),
                getThreadShell: (threadId) =>
                  Effect.succeed(
                    threadId === userThreadId
                      ? ({
                          id: userThreadId,
                          projectId,
                          title: "导出报表检查",
                          updatedAt: recentUtc,
                        } as never)
                      : null,
                  ),
                getThreadSnapshotWindow: (threadId) =>
                  Effect.succeed({
                    schemaVersion: 2,
                    snapshotSequence: 1,
                    projection: {
                      thread: { id: threadId },
                      runs: [
                        {
                          id: RunId.make("run-1"),
                          status: "completed",
                        },
                      ],
                      messages: [
                        {
                          id: MessageId.make("msg-1"),
                          threadId,
                          runId: RunId.make("run-1"),
                          nodeId: null,
                          role: "user",
                          text: "<user_request>每次导出报表后我都要手动对比字段，能不能做个一键核对</user_request>",
                          createdAt: recentUtc,
                        },
                        {
                          id: MessageId.make("msg-2"),
                          threadId,
                          runId: RunId.make("run-1"),
                          nodeId: null,
                          role: "assistant",
                          text: "已帮你对比完成，共发现 2 处字段差异。",
                          createdAt: recentUtc,
                        },
                      ],
                    },
                  } as never),
              } satisfies Partial<
                ProjectionStoreV2.ProjectionStoreV2["Service"]
              > as unknown as ProjectionStoreV2.ProjectionStoreV2["Service"]),
              Layer.succeed(ThreadLaunchService.ThreadLaunchService, {
                launch: (input) =>
                  Effect.sync(() => {
                    launchedInputs.push(input);
                    launchSeq += 1;
                    return {
                      threadId: ThreadId.make(`launched-thread-${launchSeq}`),
                      projection: {} as never,
                      resumed: false,
                    };
                  }),
              } satisfies Partial<
                ThreadLaunchService.ThreadLaunchService["Service"]
              > as unknown as ThreadLaunchService.ThreadLaunchService["Service"]),
            ),
          ),
        );

        yield* Effect.gen(function* () {
          const service = yield* FineSelfIterationService.FineSelfIterationService;

          // 1. Auto-detects FineCode repository
          const initial = yield* service.getOverview();
          expect(initial.resolvedTargetProject?.id).toBe(projectId);
          expect(initial.resolvedTargetProject?.isFineCodeRepo).toBe(true);

          // 2. Manual scan launches analysis thread with ONLY real user thread digest
          const scanResult = yield* service.scanNow({ force: true }, "manual");
          expect(scanResult.started).toBe(true);
          expect(scanResult.scanRun?.scannedThreads).toBe(1);
          expect(launchedInputs).toHaveLength(1);
          expect(launchedInputs[0]?.initialMessage?.text).toContain("导出报表检查");
          expect(launchedInputs[0]?.initialMessage?.text).not.toContain("子任务");
          expect(launchedInputs[0]?.initialMessage?.text).not.toContain("[自我迭代·历史归纳]");

          // 3. Record proposals + verify fingerprint deduplication
          const recorded = yield* service.recordProposals({
            scanRunId: scanResult.scanRun!.id,
            summary: "发现 1 条高频提案",
            proposals: [
              {
                fingerprint: "report-field-diff-check",
                title: "报表导出字段一键核对",
                kind: "feature",
                frequency: "近 7 天出现 3 次",
                summary: "导出报表后频繁手动比对字段",
                problem: "每次导出后都要人工核对字段名和类型",
                proposal: "在导出结果处增加一键字段核对面板",
                acceptanceCriteria: ["支持自动比对字段差异"],
                evidenceThreadIds: [userThreadId],
                evidenceSnippets: ["每次导出报表后我都要手动对比字段"],
              },
              {
                fingerprint: "report-field-diff-check",
                title: "重复提案应被过滤",
                kind: "feature",
                summary: "dup",
                problem: "dup",
                proposal: "dup",
              },
            ],
          });
          expect(recorded.recordedCount).toBe(1);
          expect(recorded.skippedDuplicateCount).toBe(1);
          const proposalId = recorded.proposals[0]!.id;
          expect(recorded.proposals[0]!.evidence[0]?.threadTitle).toBe("导出报表检查");

          // 4. Approve launches self-dev directly in FineCode main workspace (no worktree)
          const approved = yield* service.approveProposal({
            proposalId,
            userNotes: "优先做简洁表格对比",
          });
          expect(approved.proposal.status).toBe("developing");
          expect(approved.devThreadId).toBe("launched-thread-2");
          expect(launchedInputs[1]?.workspaceStrategy).toEqual({ type: "root" });
          expect(launchedInputs[1]?.runtimeMode).toBe("full-access");
          expect(launchedInputs[1]?.initialMessage?.text).toContain("优先做简洁表格对比");
          expect(launchedInputs[1]?.initialMessage?.text).toContain("build:desktop");

          // 5. Complete dev updates proposal to ready
          const afterComplete = yield* service.completeDev({
            proposalId,
            status: "ready",
            summary: "已实现字段核对并通过 build:desktop",
          });
          expect(afterComplete.proposals[0]?.status).toBe("ready");
          expect(afterComplete.proposals[0]?.devSummary).toContain("build:desktop");

          // 6. Reverse state: dismiss -> restore pending -> delete
          const dismissed = yield* service.updateProposalStatus({
            proposalId,
            status: "dismissed",
          });
          expect(dismissed.proposals[0]?.status).toBe("dismissed");
          const restored = yield* service.updateProposalStatus({
            proposalId,
            status: "pending",
          });
          expect(restored.proposals[0]?.status).toBe("pending");
          const deleted = yield* service.deleteProposal({ proposalId });
          expect(deleted.proposals).toHaveLength(0);
        }).pipe(Effect.provide(testLayer));
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
