import { ProjectId, ThreadId, type FineJiraInboxItem } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  consumeJiraCreateFromChatRequest,
  openFeatureCreateFromChat,
  registerJiraPanelHost,
} from "./finecodeBus";
import {
  buildChatSummarizeAndCreateFeatureTaskPrompt,
  buildFanRuanFeatureJql,
  buildFanRuanPluginBugJql,
  buildJiraFeatureAdoptPrompt,
  buildJiraIssueStartPrompt,
  buildJiraRoundThreadTitle,
  classifyJiraPriority,
  classifyJiraQueueBucket,
  extractFeatureTaskDraftFromConversation,
  extractJiraIssueKey,
  formatStructuredFeatureTitle,
  getJiraRoundStepIds,
  parsePastedJiraSearchUrl,
  resolveJiraWorkflowKind,
  stripJiraInlineAttachmentTokens,
} from "./fineJiraHelpers";

describe("fineJiraHelpers", () => {
  it("extracts origin and JQL from FanRuan Jira search link", () => {
    const parsed = parsePastedJiraSearchUrl(
      "https://jira.example.com/issues/?jql=project%20%3D%20POB%20AND%20status%20%3D%20POB-%E6%8F%92%E4%BB%B6BUG%E4%BF%AE%E5%A4%8D%20AND%20%E6%8F%92%E4%BB%B6ID%20~%20com.example.plugin.sample",
    );
    expect(parsed).toEqual({
      origin: "https://jira.example.com",
      jql: "project = POB AND status = POB-插件BUG修复 AND 插件ID ~ com.example.plugin.sample",
    });
  });

  it("generates FineBI plugin BUG preset JQL with and without pluginId", () => {
    expect(buildFanRuanPluginBugJql("com.example.plugin.sample")).toBe(
      "project = POB AND status = POB-插件BUG修复 AND priority in (非常紧急, 紧急, 一般紧急) AND 插件ID ~ com.example.plugin.sample AND assignee in (currentUser())",
    );
    expect(buildFanRuanPluginBugJql(null)).toBe(
      "project = POB AND status = POB-插件BUG修复 AND priority in (非常紧急, 紧急, 一般紧急) AND assignee in (currentUser())",
    );
  });

  it("classifies Chinese Jira priorities accurately", () => {
    expect(classifyJiraPriority("非常紧急")).toBe("critical");
    expect(classifyJiraPriority("紧急")).toBe("high");
    expect(classifyJiraPriority("一般紧急")).toBe("medium");
    expect(classifyJiraPriority("普通")).toBe("low");
  });

  it("strips inline jira-attachment markdown tokens cleanly", () => {
    expect(
      stripJiraInlineAttachmentTokens(
        "复现步骤\n\n![a.png](jira-attachment://a.png)![b.png](jira-attachment://b.png)",
      ),
    ).toBe("复现步骤");
  });

  it("builds round thread titles and classifies workflow queue buckets", () => {
    expect(buildJiraRoundThreadTitle("BUG-500", "修复交叉分析弹窗遮挡", false)).toBe(
      "BUG-500 修复交叉分析弹窗遮挡",
    );
    expect(buildJiraRoundThreadTitle("BUG-500", "管理交叉分析仍被遮挡", true)).toBe(
      "BUG-500 测试打回：管理交叉分析仍被遮挡",
    );

    const base: FineJiraInboxItem = {
      key: "BUG-500",
      summary: "Overlap",
      status: "POB-插件BUG修复",
      statusCategory: "in_progress",
      priority: "一般紧急",
      issueType: "Bug",
      assignee: "Alice",
      assigneeUsername: "Alice",
      reporter: "QA",
      updated: "2026-12-08T10:00:00.000+0800",
      created: "2026-12-03T10:00:00.000+0800",
      url: "https://jira.example.com/browse/BUG-500",
      labels: [],
      commentCount: 1,
      pluginId: null,
      accountId: "fanruan-test",
      accountName: "Jira",
      siteHost: "jira.example.com",
      ruleId: "r1",
      ruleName: "Rule",
      projectId: ProjectId.make("p1"),
      isUnread: false,
      unreadReason: null,
      linkedThreadIds: [],
      rounds: [],
    };
    expect(classifyJiraQueueBucket(base)).toBe("new_or_bounce");
    expect(
      classifyJiraQueueBucket({
        ...base,
        rounds: [
          {
            roundNumber: 1,
            trigger: "new",
            status: "paused",
            baseBranch: "release",
            worktreePath: "/tmp/wt",
            threadId: ThreadId.make("t1"),
            threadTitle: "BUG-500",
            currentStep: "check_release",
            steps: [],
            gate: {
              kind: "dirty_release",
              title: "Local release has uncommitted changes",
              detail: null,
              stepId: "check_release",
              dirtyFiles: [{ status: "unstaged", path: "a.ts" }],
            },
            commitSha: null,
            commentId: null,
            attachmentNames: [],
            highRiskCount: 0,
            startedAt: "2026-12-08T10:00:00.000Z",
            updatedAt: "2026-12-08T10:05:00.000Z",
            archivedAt: null,
          },
        ],
      }),
    ).toBe("attention");
    expect(
      classifyJiraQueueBucket({
        ...base,
        rounds: [
          {
            roundNumber: 1,
            trigger: "new",
            status: "archived",
            baseBranch: "release",
            worktreePath: null,
            threadId: ThreadId.make("t1"),
            threadTitle: "BUG-500",
            currentStep: "cleanup",
            steps: [],
            gate: null,
            commitSha: "8d21e4f",
            commentId: "21742",
            attachmentNames: [],
            highRiskCount: 0,
            startedAt: "2026-12-08T10:00:00.000Z",
            updatedAt: "2026-12-08T10:10:00.000Z",
            archivedAt: "2026-12-08T10:10:00.000Z",
          },
        ],
      }),
    ).toBe("waiting_qa");
  });

  it("supports workflow 02 feature steps, preset JQL, structured subtask naming, and prompt generation", () => {
    expect(extractJiraIssueKey("https://work.example.com/browse/FEAT-100")).toBe("FEAT-100");
    expect(extractJiraIssueKey("feat-100")).toBe("FEAT-100");
    expect(buildFanRuanFeatureJql()).toContain("assignee in (currentUser())");
    expect(buildFanRuanFeatureJql("https://work.example.com/browse/FEAT-100")).toContain(
      "parent = FEAT-100",
    );
    expect(
      formatStructuredFeatureTitle({
        category: "refactor",
        topic: "节点渲染层",
        content: "抽离布局计算与视图状态",
      }),
    ).toBe("[重构] 节点渲染层：抽离布局计算与视图状态");
    expect(
      formatStructuredFeatureTitle({
        category: "feature",
        topic: "",
        content: "支持多维下钻",
      }),
    ).toBe("[功能] 支持多维下钻");
    expect(
      formatStructuredFeatureTitle({
        category: "experiment",
        topic: "智能归因",
        content: "[实验] 智能归因：验证自动摘要",
      }),
    ).toBe("[实验] 智能归因：验证自动摘要");
    expect(resolveJiraWorkflowKind({ accountId: "fineres-work" })).toBe("feature");
    expect(getJiraRoundStepIds("feature")).toHaveLength(12);
    expect(getJiraRoundStepIds("bug")).toHaveLength(10);

    const prompt = buildJiraIssueStartPrompt(
      {
        key: "BI-202",
        summary: "重构插件工作流",
        status: "Open",
        statusCategory: "todo",
        priority: "高",
        issueType: "需求",
        assignee: "Alice",
        assigneeUsername: "alice",
        reporter: "Alice",
        updated: "2026-12-08T10:00:00.000+0800",
        created: "2026-12-08T10:00:00.000+0800",
        url: "https://work.example.com/browse/BI-202",
        labels: [],
        commentCount: 0,
        pluginId: null,
        accountId: "fineres-work",
        accountName: "Work Jira",
        projectKey: "BI",
        descriptionMarkdown: "设计日常工作流模块",
        descriptionRaw: "设计日常工作流模块",
        comments: [],
        attachments: [],
        transitions: [],
        customFields: [],
        linkedThreadIds: [],
      },
      undefined,
      { workflowKind: "feature", baseBranch: "feature", docDir: "docs/features" },
    );
    expect(prompt).toContain("docs/features/BI-202/design.md");
    expect(prompt).toContain("docs/features/BI-202/dev.md");
    expect(prompt).toContain("docs/features/BI-202/usage.md");
    expect(prompt).toContain("bi.feature");
    expect(prompt).toContain("confirm_merge_feature");
    expect(prompt).toContain("dirty_feature");
  });

  it("extracts structured feature task draft from conversation and builds adopt prompt", () => {
    const draft = extractFeatureTaskDraftFromConversation({
      threadTitle: "指标树绘制助手推进与验收",
      parentIssueSummary: "指标拆解树",
      branch: "feature/layout-refactor",
      worktreePath: "/tmp/wt-layout",
      recentTopics: ["节点渲染层", "数据计算"],
      messages: [
        {
          role: "user",
          text: "这是从历史 Codex 会话 (ID: `01a22b8d`, 记录: `/Users/dev/.codex/sessions/2026/11/30/rollout-2026.jsonl`) 接力过来的推进线程",
        },
        {
          role: "user",
          text: "<t3_code_instructions>ignore me</t3_code_instructions>\n我们需要重构节点渲染层，把布局计算和视图状态解耦，方便后续扩展。",
        },
        {
          role: "user",
          text: "我想把当前任务接入我刚开发的工作流，这些配置项怎么配置？",
        },
        {
          role: "assistant",
          text: "建议把布局算法拆分为独立纯函数模块，并补齐单元测试与文档落盘。",
        },
        {
          role: "assistant",
          text: "**不能直接往右侧面板的输入框里自动填值**——右侧工作流面板是客户端原生 UI，preview_status 无法操作。",
        },
      ],
    });
    expect(draft.taskCategory).toBe("refactor");
    expect(draft.topic).toBe("节点渲染层");
    expect(draft.content).toBe("绘制助手");
    expect(draft.description).toContain("需求背景与目标");
    expect(draft.description).not.toContain("t3_code_instructions");
    expect(draft.description).not.toContain("rollout-2026.jsonl");
    expect(draft.description).not.toContain("自动填值");

    const adoptPrompt = buildJiraFeatureAdoptPrompt(
      {
        accountId: "fineres-work",
        key: "FEAT-209",
        summary: "[重构] 节点渲染层：抽离指标树布局计算层",
        url: "https://work.example.com/browse/FEAT-209",
        status: "Open",
      },
      { roundNumber: 1, baseBranch: "feature", docDir: "docs/features" },
    );
    expect(adoptPrompt).toContain("不要重复创建新 worktree");
    expect(adoptPrompt).toContain("docs/features/FEAT-209/design.md");
    expect(adoptPrompt).toContain("confirm_merge_feature");

    const summarizePrompt = buildChatSummarizeAndCreateFeatureTaskPrompt({
      parentIssueKey: "FEAT-100",
      parentIssueSummary: "指标拆解树",
      recentTopics: ["绘制助手", "节点渲染层"],
      baseBranch: "feature",
      docDir: "docs/features",
    });
    expect(summarizePrompt).toContain("FEAT-100（指标拆解树）");
    expect(summarizePrompt).toContain("绘制助手、节点渲染层");
    expect(summarizePrompt).toContain("fine_jira_create_issue");
    expect(summarizePrompt).toContain("adoptCurrentThread: true");
  });

  it("consumes openCreateFromChat focus requests strictly once so thread switches never replay auto-fill", () => {
    let capturedRequestId = 0;
    const unregister = registerJiraPanelHost((req) => {
      capturedRequestId = req.requestId;
      return true;
    });
    try {
      openFeatureCreateFromChat({});
      expect(capturedRequestId).toBeGreaterThan(0);
      expect(consumeJiraCreateFromChatRequest(capturedRequestId)).toBe(true);
      // Subsequent mounts / thread switches seeing the same requestId must never replay it.
      expect(consumeJiraCreateFromChatRequest(capturedRequestId)).toBe(false);
    } finally {
      unregister();
    }
  });
});
