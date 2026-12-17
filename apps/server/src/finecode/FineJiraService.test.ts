import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { TestClock } from "effect/testing";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import {
  createFineJiraClient,
  markdownToJiraWiki,
  normalizeJiraBaseUrl,
  parseJiraSearchUrl,
  parseTransitions,
  wikiMarkupToMarkdown,
} from "./FineJiraClient.ts";
import {
  computeRulePollDiff,
  FineJiraService,
  makeFineJiraService,
  pickPreferredSubtaskType,
} from "./FineJiraService.ts";
import {
  applyJiraKeyPrefixToThreadTitle,
  stripJiraKeyPrefixFromThreadTitle,
} from "./fineJiraThreadTitle.ts";
import {
  buildStructuredWorklogComment,
  extractHighlightsFromThreadMessages,
  formatLocalDateKeyFromMillis,
} from "./fineJiraWorklogPlanner.ts";

function makeMemorySecretStore() {
  const store = new Map<string, Uint8Array>();
  return {
    store,
    layer: Layer.succeed(
      ServerSecretStore.ServerSecretStore,
      ServerSecretStore.ServerSecretStore.of({
        get: (name) => Effect.succeed(Option.fromUndefinedOr(store.get(name))),
        set: (name, value) =>
          Effect.sync(() => {
            store.set(name, value);
          }),
        create: (name, value) =>
          Effect.sync(() => {
            if (store.has(name)) return false;
            store.set(name, value);
            return true;
          }),
        getOrCreateRandom: (name, bytes) =>
          Effect.sync(() => {
            const existing = store.get(name);
            if (existing) return existing;
            const created = new Uint8Array(bytes).fill(7);
            store.set(name, created);
            return created;
          }),
        remove: (name) =>
          Effect.sync(() => {
            store.delete(name);
          }),
      }),
    ),
  };
}

describe("FineJiraClient helpers", () => {
  it("inherits subtask type from parent existing subtasks and avoids test subtasks", () => {
    expect(
      pickPreferredSubtaskType({
        existingSubtaskTypes: ["测试子任务", "客户定制子任务", "客户定制子任务"],
        availableSubtaskTypes: ["测试子任务", "子任务", "客户定制子任务"],
      }),
    ).toBe("客户定制子任务");

    expect(
      pickPreferredSubtaskType({
        existingSubtaskTypes: ["子任务"],
        availableSubtaskTypes: ["测试子任务", "子任务", "客户定制子任务"],
      }),
    ).toBe("子任务");

    expect(
      pickPreferredSubtaskType({
        existingSubtaskTypes: [],
        availableSubtaskTypes: ["测试子任务", "子任务", "客户定制子任务"],
      }),
    ).toBe("客户定制子任务");

    expect(
      markdownToJiraWiki("## 目标\n**重构** `布局` 见 [设计文档](https://kms.example.com/p/1)"),
    ).toBe("h2. 目标\n*重构* {{布局}} 见 [设计文档|https://kms.example.com/p/1]");
  });

  it("extracts baseUrl and decoded JQL from FanRuan Jira search URLs", () => {
    const url =
      "https://jira.example.com/issues/?jql=project%20%3D%20POB%20AND%20status%20%3D%20POB-%E6%8F%92%E4%BB%B6BUG%E4%BF%AE%E5%A4%8D%20AND%20priority%20in%20(%E9%9D%9E%E5%B8%B8%E7%B4%A7%E6%80%A5%2C%20%E7%B4%A7%E6%80%A5%2C%20%E4%B8%80%E8%88%AC%E7%B4%A7%E6%80%A5)%20AND%20%E6%8F%92%E4%BB%B6ID%20~%20com.example.plugin.sample%20AND%20assignee%20in%20(currentUser())";
    const parsed = parseJiraSearchUrl(url);
    expect(parsed).toEqual({
      baseUrl: "https://jira.example.com",
      jql: "project = POB AND status = POB-插件BUG修复 AND priority in (非常紧急, 紧急, 一般紧急) AND 插件ID ~ com.example.plugin.sample AND assignee in (currentUser())",
    });
    expect(normalizeJiraBaseUrl("https://work.example.com/secure/Dashboard.jspa")).toBe(
      "https://work.example.com",
    );
  });

  it("converts Jira Server Wiki Markup into Markdown", () => {
    const wiki = [
      "h2. 复现步骤",
      "* 打开 *指标树* 组件",
      "* 查看日志：",
      "{code:java}",
      "throw new NullPointerException();",
      "{code}",
      "!error-screenshot.png|thumbnail!",
      "[详情文档|https://jira.example.com/browse/BUG-101]",
    ].join("\n");

    const md = wikiMarkupToMarkdown(wiki);
    expect(md).toContain("## 复现步骤");
    expect(md).toContain("- 打开 **指标树** 组件");
    expect(md).toContain("```java\nthrow new NullPointerException();\n```");
    expect(md).toContain("![error-screenshot.png](jira-attachment://error-screenshot.png)");
    expect(md).toContain("[详情文档](https://jira.example.com/browse/BUG-101)");
  });

  it("parses transition required fields and allowed values", () => {
    const transitions = parseTransitions([
      {
        id: "31",
        name: "解决BUG",
        to: { name: "POB-待测试验证", statusCategory: { key: "indeterminate" } },
        fields: {
          fixVersions: {
            name: "修复版本",
            required: false,
            schema: { type: "array", system: "fixVersions" },
            allowedValues: [{ id: "100", name: "7.0.1" }],
          },
          resolution: {
            name: "解决结果",
            required: true,
            schema: { type: "resolution", system: "resolution" },
            allowedValues: [
              { id: "1", name: "Fixed" },
              { id: "2", name: "Won't Fix" },
            ],
          },
        },
      },
    ]);

    expect(transitions).toHaveLength(1);
    expect(transitions[0]?.fields[0]?.key).toBe("resolution");
    expect(transitions[0]?.fields[0]?.required).toBe(true);
    expect(transitions[0]?.fields[0]?.allowedValues).toEqual([
      { id: "1", name: "Fixed" },
      { id: "2", name: "Won't Fix" },
    ]);
  });

  it.effect("detects SSO 302 redirect and HTML login page as auth_expired", () =>
    Effect.gen(function* () {
      const redirectFetch = async () =>
        new Response("", {
          status: 302,
          headers: { location: "https://sso.example.com/login" },
        });
      const client1 = createFineJiraClient(redirectFetch as typeof fetch);
      const res1 = yield* Effect.result(
        client1.myself({
          baseUrl: "https://work.example.com",
          authType: "cookie",
          username: "",
          secret: "JSESSIONID=expired",
        }),
      );
      expect(res1._tag).toBe("Failure");
      if (res1._tag === "Failure") {
        expect(res1.failure.reason).toBe("auth_expired");
      }

      const htmlFetch = async () =>
        new Response("<html><body>SSO Login</body></html>", {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      const client2 = createFineJiraClient(htmlFetch as typeof fetch);
      const res2 = yield* Effect.result(
        client2.myself({
          baseUrl: "https://work.example.com",
          authType: "cookie",
          username: "",
          secret: "JSESSIONID=expired",
        }),
      );
      expect(res2._tag).toBe("Failure");
      if (res2._tag === "Failure") {
        expect(res2.failure.reason).toBe("auth_expired");
      }
    }),
  );
});

describe("FineJiraService polling diff & workflow lifecycle", () => {
  it("silently records baseline on first poll and flags new/reopened/updated items on later polls", () => {
    const issueA = {
      key: "BUG-100",
      summary: "Indicator tree crashes on empty node",
      status: "POB-插件BUG修复",
      statusCategory: "in_progress" as const,
      priority: "非常紧急",
      issueType: "Bug",
      assignee: "Alice",
      assigneeUsername: "alice",
      reporter: "QA",
      updated: "2026-11-30T10:00:00.000+0800",
      created: "2026-11-30T09:00:00.000+0800",
      url: "https://jira.example.com/browse/BUG-100",
      labels: [],
      commentCount: 1,
      pluginId: "com.example.plugin.sample",
    };

    const baseline = computeRulePollDiff({
      previous: undefined,
      fetched: [issueA],
      total: 1,
      polledAt: "2026-11-30T10:05:00.000Z",
    });
    expect(baseline.newlyUnread).toEqual([]);
    expect(baseline.nextSnapshot.initialized).toBe(true);

    const issueB = {
      ...issueA,
      key: "BUG-101",
      summary: "New urgent BUG from QA",
    };
    const issueAUpdated = {
      ...issueA,
      commentCount: 2,
      updated: "2026-11-30T10:10:00.000+0800",
    };

    const next = computeRulePollDiff({
      previous: baseline.nextSnapshot,
      fetched: [issueAUpdated, issueB],
      total: 2,
      polledAt: "2026-11-30T10:11:00.000Z",
    });
    expect(next.newlyUnread).toEqual([
      { key: "BUG-100", reason: "updated" },
      { key: "BUG-101", reason: "new" },
    ]);
  });

  it("ignores unread notification when new or edited comments are authored by the viewer", () => {
    const issueA = {
      key: "BUG-500",
      summary: "Cross analysis overlap",
      status: "POB-插件BUG修复",
      statusCategory: "in_progress" as const,
      priority: "一般紧急",
      issueType: "Bug",
      assignee: "Alice",
      assigneeUsername: "Alice",
      reporter: "Bob",
      updated: "2026-12-08T09:00:00.000+0800",
      created: "2026-12-03T14:55:11.000+0800",
      url: "https://jira.example.com/browse/BUG-500",
      labels: [],
      commentCount: 1,
      pluginId: "com.example.plugin.sample",
    };

    const baseline = computeRulePollDiff({
      previous: undefined,
      fetched: [issueA],
      total: 1,
      polledAt: "2026-12-08T09:05:00.000Z",
    });

    const viewerIdentities = {
      usernames: ["Alice"],
      displayNames: ["Alice"],
    };

    // Viewer posts their own comment -> should NOT trigger unread notification.
    const afterSelfComment = computeRulePollDiff({
      previous: baseline.nextSnapshot,
      fetched: [
        {
          ...issueA,
          commentCount: 2,
          updated: "2026-12-08T09:58:07.000+0800",
        },
      ],
      total: 1,
      polledAt: "2026-12-08T10:00:00.000Z",
      viewerIdentities,
      commentActorsByKey: {
        "BUG-500": [
          {
            authorUsername: "bob",
            authorDisplayName: "Bob",
            updated: "2026-12-07T14:18:46.000+0800",
          },
          {
            authorUsername: "Alice",
            authorDisplayName: "Alice",
            updated: "2026-12-08T09:58:07.000+0800",
          },
        ],
      },
    });
    expect(afterSelfComment.newlyUnread).toEqual([]);

    // Another user comments afterward -> SHOULD trigger unread notification.
    const afterOtherComment = computeRulePollDiff({
      previous: afterSelfComment.nextSnapshot,
      fetched: [
        {
          ...issueA,
          commentCount: 3,
          updated: "2026-12-08T10:15:00.000+0800",
        },
      ],
      total: 1,
      polledAt: "2026-12-08T10:16:00.000Z",
      viewerIdentities,
      commentActorsByKey: {
        "BUG-500": [
          {
            authorUsername: "bob",
            authorDisplayName: "Bob",
            updated: "2026-12-07T14:18:46.000+0800",
          },
          {
            authorUsername: "Alice",
            authorDisplayName: "Alice",
            updated: "2026-12-08T09:58:07.000+0800",
          },
          {
            authorUsername: "bob",
            authorDisplayName: "Bob",
            updated: "2026-12-08T10:15:00.000+0800",
          },
        ],
      },
    });
    expect(afterOtherComment.newlyUnread).toEqual([{ key: "BUG-500", reason: "updated" }]);
  });

  it.effect(
    "manages multi-site accounts, multi-rule project bindings, polling diff, and thread links",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const tempBaseDir = yield* fs.makeTempDirectoryScoped({ prefix: "finecode-jira-test-" });
        const memorySecrets = makeMemorySecretStore();
        let pollRound = 0;

        const mockFetch: typeof fetch = async (input) => {
          const url = typeof input === "string" ? input : input.toString();
          if (url.endsWith("/rest/api/2/myself")) {
            return new Response(
              JSON.stringify({
                name: "alice",
                displayName: "Alice",
                emailAddress: "alice@example.com",
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (url.endsWith("/rest/api/2/search")) {
            pollRound += 1;
            const issues =
              pollRound === 1
                ? [
                    {
                      key: "BUG-1",
                      fields: {
                        summary: "Initial BUG",
                        status: {
                          name: "POB-插件BUG修复",
                          statusCategory: { key: "indeterminate" },
                        },
                        priority: { name: "紧急" },
                        issuetype: { name: "Bug" },
                        assignee: { name: "alice", displayName: "Alice" },
                        reporter: { name: "qa", displayName: "QA" },
                        created: "2026-11-30T08:00:00.000+0800",
                        updated: "2026-11-30T08:30:00.000+0800",
                        labels: [],
                        comment: { total: 0, comments: [] },
                        customfield_10500: "com.example.plugin.sample",
                      },
                    },
                  ]
                : [
                    {
                      key: "BUG-1",
                      fields: {
                        summary: "Initial BUG",
                        status: {
                          name: "POB-插件BUG修复",
                          statusCategory: { key: "indeterminate" },
                        },
                        priority: { name: "紧急" },
                        issuetype: { name: "Bug" },
                        assignee: { name: "alice", displayName: "Alice" },
                        reporter: { name: "qa", displayName: "QA" },
                        created: "2026-11-30T08:00:00.000+0800",
                        updated: "2026-11-30T08:30:00.000+0800",
                        labels: [],
                        comment: { total: 0, comments: [] },
                        customfield_10500: "com.example.plugin.sample",
                      },
                    },
                    {
                      key: "BUG-2",
                      fields: {
                        summary: "Fresh QA BUG",
                        status: {
                          name: "POB-插件BUG修复",
                          statusCategory: { key: "indeterminate" },
                        },
                        priority: { name: "非常紧急" },
                        issuetype: { name: "Bug" },
                        assignee: { name: "alice", displayName: "Alice" },
                        reporter: { name: "qa", displayName: "QA" },
                        created: "2026-11-30T09:00:00.000+0800",
                        updated: "2026-11-30T09:00:00.000+0800",
                        labels: [],
                        comment: { total: 0, comments: [] },
                        customfield_10500: "com.example.plugin.sample",
                      },
                    },
                  ];
            return new Response(
              JSON.stringify({
                total: issues.length,
                names: { customfield_10500: "插件ID" },
                issues,
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (url.includes("/rest/api/2/issue/BUG-2")) {
            return new Response(
              JSON.stringify({
                key: "BUG-2",
                names: { customfield_10500: "插件ID" },
                fields: {
                  project: { key: "POB" },
                  summary: "Fresh QA BUG",
                  description: "h3. 现象\n点击展开报错",
                  status: { name: "POB-插件BUG修复", statusCategory: { key: "indeterminate" } },
                  priority: { name: "非常紧急" },
                  issuetype: { name: "Bug" },
                  assignee: { name: "alice", displayName: "Alice" },
                  reporter: { name: "qa", displayName: "QA" },
                  created: "2026-11-30T09:00:00.000+0800",
                  updated: "2026-11-30T09:00:00.000+0800",
                  labels: [],
                  comment: { total: 0, comments: [] },
                  attachment: [],
                  customfield_10500: "com.example.plugin.sample",
                },
                transitions: [
                  {
                    id: "11",
                    name: "已解决",
                    to: { name: "待验证", statusCategory: { key: "done" } },
                    fields: {},
                  },
                ],
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          return new Response("Not found", { status: 404 });
        };

        const configLayer = ServerConfig.ServerConfig.layerTest(tempBaseDir, {
          prefix: "finecode-jira-test-",
        }).pipe(Layer.provide(NodeServices.layer));
        let randomByte = 1;
        const secureRandomLayer = Layer.succeed(
          SecureRandom.SecureRandom,
          SecureRandom.make((size) => new Uint8Array(size).fill(++randomByte)),
        );
        const serviceLayer = Layer.effect(
          FineJiraService,
          makeFineJiraService(createFineJiraClient(mockFetch)),
        ).pipe(
          Layer.provide(
            Layer.mergeAll(configLayer, memorySecrets.layer, NodeServices.layer, secureRandomLayer),
          ),
        );

        const result = yield* Effect.gen(function* () {
          const svc = yield* FineJiraService;
          const initial = yield* svc.getOverview({});
          expect(initial.accounts.map((a) => a.baseUrl)).toEqual([
            "https://jira.example.com",
            "https://work.example.com",
          ]);

          const savedAcc = yield* svc.upsertAccount({
            id: "jira-bug",
            name: "帆软测试 Jira",
            baseUrl: "https://jira.example.com",
            authType: "basic",
            username: "alice",
            secret: "super-secret",
          });
          expect(savedAcc.status).toBe("connected");
          expect(savedAcc.hasSecret).toBe(true);
          expect(memorySecrets.store.size).toBe(1);

          const projectId = ProjectId.make("proj-indicator-tree");
          const savedRule = yield* svc.upsertRule({
            projectId,
            accountId: "jira-bug",
            name: "POB BUG 修复",
            jql: "https://jira.example.com/issues/?jql=project%20%3D%20POB%20AND%20assignee%20in%20(currentUser())",
            enabled: true,
            pollIntervalSeconds: 120,
            notifyOnNew: true,
            autoTransitionName: null,
          });
          expect(savedRule.jql).toBe("project = POB AND assignee in (currentUser())");
          expect(savedRule.matchCount).toBe(1);

          const afterPoll = yield* svc.pollNow({ projectId });
          expect(afterPoll.items).toHaveLength(2);
          expect(afterPoll.unreadCount).toBe(1);
          expect(afterPoll.items[0]?.key).toBe("BUG-2");
          expect(afterPoll.items[0]?.isUnread).toBe(true);
          expect(afterPoll.items[0]?.pluginId).toBe("com.example.plugin.sample");

          const detail = yield* svc.getIssueDetail({
            accountId: "jira-bug",
            issueKey: "BUG-2",
          });
          expect(detail.descriptionMarkdown).toContain("### 现象");
          expect(detail.transitions).toHaveLength(1);

          yield* svc.linkThread({
            accountId: "jira-bug",
            issueKey: "BUG-2",
            threadId: ThreadId.make("thread-fix-bug-2"),
          });

          const afterRead = yield* svc.getOverview({ projectId });
          expect(afterRead.unreadCount).toBe(0);
          const pob2 = afterRead.items.find((i) => i.key === "BUG-2");
          expect(pob2?.linkedThreadIds).toEqual(["thread-fix-bug-2"]);
          return afterRead;
        }).pipe(Effect.provide(serviceLayer));

        expect(result.rules).toHaveLength(1);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "uploads two PNG attachments with multipart headers, verifies read-back, and never posts comments",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tempBaseDir = yield* fs.makeTempDirectoryScoped({ prefix: "finecode-jira-upload-" });
        const img1Path = path.join(tempBaseDir, "new-cross-analysis.png");
        const img2Path = path.join(tempBaseDir, "manage-cross-analysis.png");
        const img1Bytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]);
        const img2Bytes = new Uint8Array([137, 80, 78, 71, 5, 6, 7, 8, 9, 10]);
        yield* fs.writeFile(img1Path, img1Bytes);
        yield* fs.writeFile(img2Path, img2Bytes);

        const memorySecrets = makeMemorySecretStore();
        let nextAttachmentId = 30001;
        let commentPosts = 0;
        const serverAttachments: Array<{
          id: string;
          filename: string;
          mimeType: string;
          size: number;
          content: string;
          author: { displayName: string };
          created: string;
        }> = [
          {
            id: "20924",
            filename: "existing.png",
            mimeType: "image/png",
            size: 123,
            content: "https://jira.example.com/secure/attachment/20924/existing.png",
            author: { displayName: "QA" },
            created: "2026-12-03T14:56:35.000+0800",
          },
        ];
        const recordedUploads: Array<{
          filename: string;
          mimeType: string;
          size: number;
          xsrfToken: string | null;
          authHeader: string | null;
        }> = [];

        const mockFetch: typeof fetch = async (input, init) => {
          const url = typeof input === "string" ? input : input.toString();
          const method = init?.method ?? "GET";
          const headers = new Headers(init?.headers);

          if (url.endsWith("/rest/api/2/myself")) {
            return new Response(JSON.stringify({ name: "Alice", displayName: "Alice" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (url.includes("/rest/api/2/issue/BUG-500/comment")) {
            commentPosts += 1;
            return new Response("{}", { status: 201 });
          }
          if (url.endsWith("/rest/api/2/issue/BUG-500/attachments") && method === "POST") {
            const form = init?.body;
            expect(form).toBeInstanceOf(FormData);
            const file = (form as FormData).get("file");
            expect(file).toBeInstanceOf(File);
            const uploadedFile = file as File;
            const id = String(nextAttachmentId++);
            recordedUploads.push({
              filename: uploadedFile.name,
              mimeType: uploadedFile.type,
              size: uploadedFile.size,
              xsrfToken: headers.get("x-atlassian-token"),
              authHeader: headers.get("authorization"),
            });
            const created = {
              id,
              filename: uploadedFile.name,
              mimeType: uploadedFile.type || "image/png",
              size: uploadedFile.size,
              content: `https://jira.example.com/secure/attachment/${id}/${uploadedFile.name}`,
              author: { displayName: "Alice" },
              created: "2026-12-08T10:30:00.000+0800",
            };
            serverAttachments.push(created);
            return new Response(JSON.stringify([created]), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (url.includes("/rest/api/2/issue/BUG-500") && method === "GET") {
            return new Response(
              JSON.stringify({
                key: "BUG-500",
                fields: {
                  project: { key: "POB" },
                  summary: "Cross analysis overlap",
                  description: "",
                  status: { name: "POB-插件BUG修复", statusCategory: { key: "indeterminate" } },
                  created: "2026-12-03T14:55:11.000+0800",
                  updated: "2026-12-08T09:58:07.000+0800",
                  labels: [],
                  comment: {
                    total: 1,
                    comments: [
                      {
                        id: "21742",
                        author: { displayName: "Alice" },
                        body: "Existing fix summary",
                        created: "2026-12-08T09:58:07.000+0800",
                      },
                    ],
                  },
                  attachment: serverAttachments,
                },
                transitions: [],
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          return new Response("Not found", { status: 404 });
        };

        const configLayer = ServerConfig.ServerConfig.layerTest(tempBaseDir, {
          prefix: "finecode-jira-upload-",
        }).pipe(Layer.provide(NodeServices.layer));
        const secureRandomLayer = Layer.succeed(
          SecureRandom.SecureRandom,
          SecureRandom.make((size) => new Uint8Array(size).fill(3)),
        );
        const serviceLayer = Layer.effect(
          FineJiraService,
          makeFineJiraService(createFineJiraClient(mockFetch)),
        ).pipe(
          Layer.provide(
            Layer.mergeAll(configLayer, memorySecrets.layer, NodeServices.layer, secureRandomLayer),
          ),
        );

        const uploaded = yield* Effect.gen(function* () {
          const svc = yield* FineJiraService;
          yield* svc.upsertAccount({
            id: "jira-bug",
            name: "帆软测试 Jira",
            baseUrl: "https://jira.example.com",
            authType: "basic",
            username: "Alice",
            secret: "secret-pass",
          });

          return yield* svc.uploadAttachments({
            accountId: "jira-bug",
            issueKey: "BUG-500",
            filePaths: ["new-cross-analysis.png", img2Path],
            cwd: tempBaseDir,
          });
        }).pipe(Effect.provide(serviceLayer));

        expect(commentPosts).toBe(0);
        expect(uploaded.ok).toBe(true);
        expect(uploaded.verified).toBe(true);
        expect(uploaded.uploadedCount).toBe(2);
        expect(uploaded.skippedCount).toBe(0);
        expect(uploaded.failedCount).toBe(0);
        expect(uploaded.results.map((r) => [r.filename, r.status, r.attachment?.id])).toEqual([
          ["new-cross-analysis.png", "uploaded", "30001"],
          ["manage-cross-analysis.png", "uploaded", "30002"],
        ]);
        expect(uploaded.attachments.map((a) => [a.id, a.filename])).toEqual([
          ["20924", "existing.png"],
          ["30001", "new-cross-analysis.png"],
          ["30002", "manage-cross-analysis.png"],
        ]);
        expect(recordedUploads).toEqual([
          {
            filename: "new-cross-analysis.png",
            mimeType: "image/png",
            size: img1Bytes.byteLength,
            xsrfToken: "no-check",
            authHeader: `Basic ${Buffer.from("Alice:secret-pass", "utf8").toString("base64")}`,
          },
          {
            filename: "manage-cross-analysis.png",
            mimeType: "image/png",
            size: img2Bytes.byteLength,
            xsrfToken: "no-check",
            authHeader: `Basic ${Buffer.from("Alice:secret-pass", "utf8").toString("base64")}`,
          },
        ]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("handles partial upload failure and deduplicates already-uploaded files on retry", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const tempBaseDir = yield* fs.makeTempDirectoryScoped({ prefix: "finecode-jira-retry-" });
      const img1Path = path.join(tempBaseDir, "first.png");
      const img2Path = path.join(tempBaseDir, "second.png");
      yield* fs.writeFile(img1Path, new Uint8Array([1, 2, 3, 4, 5]));
      yield* fs.writeFile(img2Path, new Uint8Array([6, 7, 8, 9, 10, 11]));

      const memorySecrets = makeMemorySecretStore();
      let nextAttachmentId = 40001;
      let secondAttempts = 0;
      const uploadedNames: string[] = [];
      const serverAttachments: Array<{
        id: string;
        filename: string;
        mimeType: string;
        size: number;
        content: string;
      }> = [];

      const mockFetch: typeof fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";
        if (url.endsWith("/rest/api/2/myself")) {
          return new Response(JSON.stringify({ name: "Alice", displayName: "Alice" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (url.endsWith("/rest/api/2/issue/BUG-500/attachments") && method === "POST") {
          const form = init?.body;
          expect(form).toBeInstanceOf(FormData);
          const uploadedFile = (form as FormData).get("file") as File;
          if (uploadedFile.name === "second.png" && secondAttempts === 0) {
            secondAttempts += 1;
            return new Response(
              JSON.stringify({ errorMessages: ["Temporary attachment storage error"] }),
              { status: 500, headers: { "content-type": "application/json" } },
            );
          }
          uploadedNames.push(uploadedFile.name);
          const id = String(nextAttachmentId++);
          const created = {
            id,
            filename: uploadedFile.name,
            mimeType: "image/png",
            size: uploadedFile.size,
            content: `https://jira.example.com/secure/attachment/${id}/${uploadedFile.name}`,
          };
          serverAttachments.push(created);
          return new Response(JSON.stringify([created]), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (url.includes("/rest/api/2/issue/BUG-500") && method === "GET") {
          return new Response(
            JSON.stringify({
              key: "BUG-500",
              fields: {
                project: { key: "POB" },
                summary: "Retry test",
                description: "",
                status: { name: "In Progress", statusCategory: { key: "indeterminate" } },
                created: "2026-12-03T14:55:11.000+0800",
                updated: "2026-12-08T09:58:07.000+0800",
                labels: [],
                comment: { total: 0, comments: [] },
                attachment: serverAttachments,
              },
              transitions: [],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("Not found", { status: 404 });
      };

      const configLayer = ServerConfig.ServerConfig.layerTest(tempBaseDir, {
        prefix: "finecode-jira-retry-",
      }).pipe(Layer.provide(NodeServices.layer));
      const secureRandomLayer = Layer.succeed(
        SecureRandom.SecureRandom,
        SecureRandom.make((size) => new Uint8Array(size).fill(4)),
      );
      const serviceLayer = Layer.effect(
        FineJiraService,
        makeFineJiraService(createFineJiraClient(mockFetch)),
      ).pipe(
        Layer.provide(
          Layer.mergeAll(configLayer, memorySecrets.layer, NodeServices.layer, secureRandomLayer),
        ),
      );

      const { firstRun, retryRun } = yield* Effect.gen(function* () {
        const svc = yield* FineJiraService;
        yield* svc.upsertAccount({
          id: "jira-bug",
          name: "帆软测试 Jira",
          baseUrl: "https://jira.example.com",
          authType: "basic",
          username: "Alice",
          secret: "secret-pass",
        });

        const firstRun = yield* svc.uploadAttachments({
          accountId: "jira-bug",
          issueKey: "BUG-500",
          filePaths: [img1Path, img2Path],
        });
        const retryRun = yield* svc.uploadAttachments({
          accountId: "jira-bug",
          issueKey: "BUG-500",
          filePaths: [img1Path, img2Path],
        });
        return { firstRun, retryRun };
      }).pipe(Effect.provide(serviceLayer));

      expect(firstRun.ok).toBe(false);
      expect(firstRun.verified).toBe(true);
      expect(firstRun.uploadedCount).toBe(1);
      expect(firstRun.failedCount).toBe(1);
      expect(firstRun.results[0]?.status).toBe("uploaded");
      expect(firstRun.results[0]?.attachment?.id).toBe("40001");
      expect(firstRun.results[1]?.status).toBe("failed");
      expect(firstRun.results[1]?.error).toContain("Temporary attachment storage error");

      expect(retryRun.ok).toBe(true);
      expect(retryRun.verified).toBe(true);
      expect(retryRun.uploadedCount).toBe(1);
      expect(retryRun.skippedCount).toBe(1);
      expect(retryRun.failedCount).toBe(0);
      expect(retryRun.results.map((r) => [r.filename, r.status, r.attachment?.id])).toEqual([
        ["first.png", "skipped_duplicate", "40001"],
        ["second.png", "uploaded", "40002"],
      ]);
      expect(uploadedNames).toEqual(["first.png", "second.png"]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "reports clear errors for expired credentials, missing attachment permissions, and missing local files",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tempBaseDir = yield* fs.makeTempDirectoryScoped({ prefix: "finecode-jira-errors-" });
        const imgPath = path.join(tempBaseDir, "proof.png");
        yield* fs.writeFile(imgPath, new Uint8Array([1, 2, 3]));

        const memorySecrets = makeMemorySecretStore();
        let mode: "forbidden" | "expired" = "forbidden";

        const mockFetch: typeof fetch = async (input, init) => {
          const url = typeof input === "string" ? input : input.toString();
          const method = init?.method ?? "GET";
          if (url.endsWith("/rest/api/2/myself")) {
            return new Response(JSON.stringify({ name: "Alice", displayName: "Alice" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (url.endsWith("/rest/api/2/issue/BUG-500/attachments") && method === "POST") {
            if (mode === "forbidden") {
              return new Response(
                JSON.stringify({
                  errorMessages: [
                    "You do not have permission to create attachments for this issue.",
                  ],
                }),
                { status: 403, headers: { "content-type": "application/json" } },
              );
            }
            return new Response("", {
              status: 302,
              headers: { location: "https://sso.example.com/login" },
            });
          }
          if (url.includes("/rest/api/2/issue/BUG-500") && method === "GET") {
            if (mode === "expired") {
              return new Response("", { status: 401 });
            }
            return new Response(
              JSON.stringify({
                key: "BUG-500",
                fields: {
                  project: { key: "POB" },
                  summary: "Permission test",
                  description: "",
                  status: { name: "In Progress", statusCategory: { key: "indeterminate" } },
                  created: "2026-12-03T14:55:11.000+0800",
                  updated: "2026-12-08T09:58:07.000+0800",
                  labels: [],
                  comment: { total: 0, comments: [] },
                  attachment: [],
                },
                transitions: [],
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          return new Response("Not found", { status: 404 });
        };

        const configLayer = ServerConfig.ServerConfig.layerTest(tempBaseDir, {
          prefix: "finecode-jira-errors-",
        }).pipe(Layer.provide(NodeServices.layer));
        const secureRandomLayer = Layer.succeed(
          SecureRandom.SecureRandom,
          SecureRandom.make((size) => new Uint8Array(size).fill(5)),
        );
        const serviceLayer = Layer.effect(
          FineJiraService,
          makeFineJiraService(createFineJiraClient(mockFetch)),
        ).pipe(
          Layer.provide(
            Layer.mergeAll(configLayer, memorySecrets.layer, NodeServices.layer, secureRandomLayer),
          ),
        );

        yield* Effect.gen(function* () {
          const svc = yield* FineJiraService;
          yield* svc.upsertAccount({
            id: "jira-bug",
            name: "帆软测试 Jira",
            baseUrl: "https://jira.example.com",
            authType: "cookie",
            username: "",
            secret: "JSESSIONID=valid-initially",
          });

          const missingFile = yield* Effect.result(
            svc.uploadAttachments({
              accountId: "jira-bug",
              issueKey: "BUG-500",
              filePaths: [path.join(tempBaseDir, "does-not-exist.png")],
            }),
          );
          expect(missingFile._tag).toBe("Failure");
          if (missingFile._tag === "Failure") {
            expect(missingFile.failure._tag).toBe("FineJiraValidationError");
            expect(missingFile.failure.message).toContain("Local file not found");
          }

          mode = "forbidden";
          const forbiddenRes = yield* Effect.result(
            svc.uploadAttachments({
              accountId: "jira-bug",
              issueKey: "BUG-500",
              filePaths: [imgPath],
            }),
          );
          expect(forbiddenRes._tag).toBe("Failure");
          if (forbiddenRes._tag === "Failure") {
            expect(forbiddenRes.failure._tag).toBe("FineJiraOperationError");
            if (forbiddenRes.failure._tag === "FineJiraOperationError") {
              expect(forbiddenRes.failure.reason).toBe("forbidden");
            }
            expect(forbiddenRes.failure.message).toContain("HTTP 403");
            expect(forbiddenRes.failure.message).toContain("Create Attachments permission");
          }

          mode = "expired";
          const expiredRes = yield* Effect.result(
            svc.uploadAttachments({
              accountId: "jira-bug",
              issueKey: "BUG-500",
              filePaths: [imgPath],
            }),
          );
          expect(expiredRes._tag).toBe("Failure");
          if (expiredRes._tag === "Failure") {
            expect(expiredRes.failure._tag).toBe("FineJiraOperationError");
            if (expiredRes.failure._tag === "FineJiraOperationError") {
              expect(expiredRes.failure.reason).toBe("auth_expired");
            }
            expect(expiredRes.failure.message).toContain("SSO Cookie has expired");
          }

          const overview = yield* svc.getOverview({});
          const acc = overview.accounts.find((a) => a.id === "jira-bug");
          expect(acc?.status).toBe("auth_expired");
        }).pipe(Effect.provide(serviceLayer));
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "reports HTTP 413 size limit clearly and supports skipExisting=false for forced re-upload",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tempBaseDir = yield* fs.makeTempDirectoryScoped({ prefix: "finecode-jira-413-" });
        const smallPath = path.join(tempBaseDir, "small.png");
        const bigPath = path.join(tempBaseDir, "too-big.png");
        yield* fs.writeFile(smallPath, new Uint8Array([1, 2, 3, 4]));
        yield* fs.writeFile(bigPath, new Uint8Array([5, 6, 7, 8, 9]));

        const memorySecrets = makeMemorySecretStore();
        let nextAttachmentId = 50001;
        const serverAttachments: Array<{
          id: string;
          filename: string;
          mimeType: string;
          size: number;
          content: string;
        }> = [
          {
            id: "50000",
            filename: "small.png",
            mimeType: "image/png",
            size: 4,
            content: "https://jira.example.com/secure/attachment/50000/small.png",
          },
        ];

        const mockFetch: typeof fetch = async (input, init) => {
          const url = typeof input === "string" ? input : input.toString();
          const method = init?.method ?? "GET";
          if (url.endsWith("/rest/api/2/myself")) {
            return new Response(JSON.stringify({ name: "Alice", displayName: "Alice" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (url.endsWith("/rest/api/2/issue/BUG-500/attachments") && method === "POST") {
            const form = init?.body;
            expect(form).toBeInstanceOf(FormData);
            const uploadedFile = (form as FormData).get("file") as File;
            if (uploadedFile.name === "too-big.png") {
              return new Response("Request Entity Too Large", { status: 413 });
            }
            const id = String(nextAttachmentId++);
            const created = {
              id,
              filename: uploadedFile.name,
              mimeType: "image/png",
              size: uploadedFile.size,
              content: `https://jira.example.com/secure/attachment/${id}/${uploadedFile.name}`,
            };
            serverAttachments.push(created);
            return new Response(JSON.stringify([created]), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (url.includes("/rest/api/2/issue/BUG-500") && method === "GET") {
            return new Response(
              JSON.stringify({
                key: "BUG-500",
                fields: {
                  project: { key: "POB" },
                  summary: "413 test",
                  description: "",
                  status: { name: "In Progress", statusCategory: { key: "indeterminate" } },
                  created: "2026-12-03T14:55:11.000+0800",
                  updated: "2026-12-08T09:58:07.000+0800",
                  labels: [],
                  comment: { total: 0, comments: [] },
                  attachment: serverAttachments,
                },
                transitions: [],
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          return new Response("Not found", { status: 404 });
        };

        const configLayer = ServerConfig.ServerConfig.layerTest(tempBaseDir, {
          prefix: "finecode-jira-413-",
        }).pipe(Layer.provide(NodeServices.layer));
        const secureRandomLayer = Layer.succeed(
          SecureRandom.SecureRandom,
          SecureRandom.make((size) => new Uint8Array(size).fill(6)),
        );
        const serviceLayer = Layer.effect(
          FineJiraService,
          makeFineJiraService(createFineJiraClient(mockFetch)),
        ).pipe(
          Layer.provide(
            Layer.mergeAll(configLayer, memorySecrets.layer, NodeServices.layer, secureRandomLayer),
          ),
        );

        const forcedResult = yield* Effect.gen(function* () {
          const svc = yield* FineJiraService;
          yield* svc.upsertAccount({
            id: "jira-bug",
            name: "帆软测试 Jira",
            baseUrl: "https://jira.example.com",
            authType: "basic",
            username: "Alice",
            secret: "secret-pass",
          });
          return yield* svc.uploadAttachments({
            accountId: "jira-bug",
            issueKey: "BUG-500",
            filePaths: [smallPath, bigPath],
            skipExisting: false,
          });
        }).pipe(Effect.provide(serviceLayer));

        expect(forcedResult.ok).toBe(false);
        expect(forcedResult.uploadedCount).toBe(1);
        expect(forcedResult.skippedCount).toBe(0);
        expect(forcedResult.failedCount).toBe(1);
        expect(forcedResult.results[0]?.status).toBe("uploaded");
        expect(forcedResult.results[0]?.attachment?.id).toBe("50001");
        expect(forcedResult.results[1]?.status).toBe("failed");
        expect(forcedResult.results[1]?.error).toContain("HTTP 413");
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "tracks multi-round bug workflow progress, dirty_release gate, and archival state",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const tempBaseDir = yield* fs.makeTempDirectoryScoped({ prefix: "finecode-jira-rounds-" });
        const memorySecrets = makeMemorySecretStore();
        const mockFetch: typeof fetch = async () =>
          new Response(JSON.stringify({ name: "Alice", displayName: "Alice" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });

        const configLayer = ServerConfig.ServerConfig.layerTest(tempBaseDir, {
          prefix: "finecode-jira-rounds-",
        }).pipe(Layer.provide(NodeServices.layer));
        const secureRandomLayer = Layer.succeed(
          SecureRandom.SecureRandom,
          SecureRandom.make((size) => new Uint8Array(size).fill(8)),
        );
        const serviceLayer = Layer.effect(
          FineJiraService,
          makeFineJiraService(createFineJiraClient(mockFetch)),
        ).pipe(
          Layer.provide(
            Layer.mergeAll(configLayer, memorySecrets.layer, NodeServices.layer, secureRandomLayer),
          ),
        );

        const rounds = yield* Effect.gen(function* () {
          const svc = yield* FineJiraService;
          const r1 = yield* svc.startRound({
            accountId: "jira-bug",
            issueKey: "BUG-500",
            baseBranch: "release",
            threadId: ThreadId.make("thread-r1"),
            threadTitle: "BUG-500 修复弹窗遮挡",
          });
          expect(r1.roundNumber).toBe(1);
          expect(r1.trigger).toBe("new");
          expect(r1.status).toBe("running");

          const paused = yield* svc.updateRound({
            accountId: "jira-bug",
            issueKey: "BUG-500",
            currentStep: "check_release",
            stepUpdates: [
              { id: "scan", status: "done", meta: "0 高危" },
              { id: "check_release", status: "paused", meta: "2 files" },
            ],
            highRiskCount: 0,
            gate: {
              kind: "dirty_release",
              title: "本地 release 有 2 处未提交改动",
              detail: null,
              stepId: "check_release",
              dirtyFiles: [
                { status: "staged", path: "a.ts" },
                { status: "untracked", path: "debug.tmp" },
              ],
            },
          });
          expect(paused.status).toBe("paused");
          expect(paused.gate?.dirtyFiles).toHaveLength(2);

          const archived = yield* svc.updateRound({
            accountId: "jira-bug",
            issueKey: "BUG-500",
            clearGate: true,
            commitSha: "8d21e4f",
            archive: true,
          });
          expect(archived.status).toBe("archived");
          expect(archived.gate).toBeNull();
          expect(archived.commitSha).toBe("8d21e4f");

          const r2 = yield* svc.startRound({
            accountId: "jira-bug",
            issueKey: "BUG-500",
            baseBranch: "release",
            threadId: ThreadId.make("thread-r2"),
            threadTitle: "BUG-500 测试打回：交叉分析遮挡",
          });
          expect(r2.roundNumber).toBe(2);
          expect(r2.trigger).toBe("reopened");
          return [archived, r2];
        }).pipe(Effect.provide(serviceLayer));

        expect(rounds).toHaveLength(2);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "supports workflow 02 feature creation, 12-step rounds, confirm_merge_feature gate, and 8h daily worklog with cookie-expiry recovery",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "fine-jira-feat-" });
        const secrets = makeMemorySecretStore();
        const todayKey = formatLocalDateKeyFromMillis(yield* Clock.currentTimeMillis);
        let authExpired = false;
        const postedWorklogs: Array<{
          issueKey: string;
          timeSpentSeconds: number;
          comment: string;
        }> = [];
        const reassignedCalls: Array<{ issueKey: string; name: string | null }> = [];
        let lastCreatedFields: Record<string, unknown> | null = null;
        let currentIssueAssignee = "Pioneer";

        const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
          const url =
            typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
          const method = (init?.method ?? "GET").toUpperCase();

          if (url.includes("/rest/api/2/myself")) {
            return new Response(
              JSON.stringify({
                name: "alice",
                displayName: "Alice",
                emailAddress: "alice@example.com",
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (authExpired) {
            return new Response("<html>Login</html>", {
              status: 401,
              headers: { "content-type": "application/json" },
            });
          }
          if (url.includes("/rest/api/2/priority")) {
            return new Response(JSON.stringify([{ id: "2", name: "高" }]), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (url.includes("/rest/api/2/issue/createmeta")) {
            return new Response(
              JSON.stringify({
                projects: [
                  {
                    key: "BI",
                    name: "FineBI Plugin",
                    issuetypes: [{ id: "10001", name: "需求", fields: {} }],
                  },
                ],
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (method === "POST" && url.endsWith("/rest/api/2/issue")) {
            const parsedCreate = JSON.parse(String(init?.body ?? "{}")) as {
              fields?: Record<string, unknown>;
            };
            lastCreatedFields = parsedCreate.fields ?? null;
            // Simulate company automation bot hijacking assignee to team lead right after create
            currentIssueAssignee = "Pioneer";
            return new Response(JSON.stringify({ id: "9001", key: "BI-202" }), {
              status: 201,
              headers: { "content-type": "application/json" },
            });
          }
          if (
            method === "GET" &&
            url.includes("/rest/api/2/issue/BI-202") &&
            !url.includes("/worklog")
          ) {
            return new Response(
              JSON.stringify({
                key: "BI-202",
                fields: {
                  summary: "[重构] 节点渲染层：抽离布局计算与视图状态",
                  status: { name: "组长分配", statusCategory: { key: "indeterminate" } },
                  issuetype: { name: "子任务" },
                  project: { key: "JSD" },
                  assignee: { name: currentIssueAssignee, displayName: currentIssueAssignee },
                  description: "",
                  comment: { comments: [] },
                  attachment: [],
                },
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (method === "PUT" && url.includes("/rest/api/2/issue/BI-202/assignee")) {
            const parsedAssign = JSON.parse(String(init?.body ?? "{}")) as { name: string | null };
            reassignedCalls.push({ issueKey: "BI-202", name: parsedAssign.name });
            currentIssueAssignee = parsedAssign.name ?? "";
            return new Response(null, { status: 204 });
          }
          if (method === "GET" && url.includes("/worklog")) {
            const match = url.match(/\/issue\/([^/]+)\/worklog/);
            const issueKey = match?.[1] ?? "";
            const started = `${todayKey}T10:00:00.000+0800`;
            const existing =
              issueKey === "BI-100"
                ? [
                    {
                      id: "w-existing",
                      author: { name: "alice", displayName: "Alice" },
                      started,
                      timeSpent: "2h",
                      timeSpentSeconds: 7200,
                      comment: "Existing work",
                    },
                  ]
                : postedWorklogs
                    .filter((w) => w.issueKey === issueKey)
                    .map((w, idx) => ({
                      id: `w-post-${idx}`,
                      author: { name: "alice", displayName: "Alice" },
                      started,
                      timeSpent: `${w.timeSpentSeconds / 3600}h`,
                      timeSpentSeconds: w.timeSpentSeconds,
                      comment: w.comment,
                    }));
            return new Response(JSON.stringify({ worklogs: existing }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (method === "POST" && /\/issue\/[^/]+\/worklog$/.test(url)) {
            const match = url.match(/\/issue\/([^/]+)\/worklog$/);
            const issueKey = match?.[1] ?? "";
            const parsedBody = JSON.parse(String(init?.body ?? "{}")) as {
              timeSpentSeconds: number;
              comment: string;
              started: string;
            };
            postedWorklogs.push({
              issueKey,
              timeSpentSeconds: parsedBody.timeSpentSeconds,
              comment: parsedBody.comment,
            });
            return new Response(
              JSON.stringify({
                id: `w-new-${postedWorklogs.length}`,
                author: { name: "alice", displayName: "Alice" },
                started: parsedBody.started,
                timeSpent: `${parsedBody.timeSpentSeconds / 3600}h`,
                timeSpentSeconds: parsedBody.timeSpentSeconds,
                comment: parsedBody.comment,
              }),
              { status: 201, headers: { "content-type": "application/json" } },
            );
          }
          if (method === "POST" && url.includes("worklog")) {
            return new Response("Not found", { status: 404 });
          }
          return new Response(JSON.stringify({}), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }) as typeof fetch;

        const client = createFineJiraClient(mockFetch);
        const serverConfigLayer = ServerConfig.ServerConfig.layerTest(baseDir, {
          prefix: "fine-jira-feat-",
        }).pipe(Layer.provide(NodeServices.layer));
        const secureRandomLayer = Layer.succeed(
          SecureRandom.SecureRandom,
          SecureRandom.make((size) => new Uint8Array(size).fill(9)),
        );
        const serviceLayer = Layer.effect(
          FineJiraService,
          makeFineJiraService(client, { postCreateReassignDelays: [Duration.millis(15)] }),
        ).pipe(
          Layer.provide(
            Layer.mergeAll(serverConfigLayer, secrets.layer, NodeServices.layer, secureRandomLayer),
          ),
        );

        yield* Effect.gen(function* () {
          const svc = yield* FineJiraService;
          yield* svc.upsertAccount({
            id: "jira-work",
            name: "Work Jira",
            baseUrl: "https://work.example.com",
            authType: "cookie",
            username: "alice",
            secret: "JSESSIONID=valid",
          });

          const meta = yield* svc.getCreateMeta({ accountId: "jira-work" });
          expect(meta.projects[0]?.key).toBe("BI");
          expect(meta.priorities[0]?.name).toBe("高");

          const profile = yield* svc.upsertFeatureProfile({
            projectId: ProjectId.make("proj-1"),
            accountId: "jira-work",
            parentIssueKey: "https://work.example.com/browse/FEAT-100",
            parentIssueSummary: "指标拆解树",
            subtaskIssueType: "子任务",
            baseBranch: "feature",
            docDir: "docs/features",
          });
          expect(profile.parentIssueKey).toBe("FEAT-100");
          expect(profile.projectKey).toBe("FEAT");

          // Binding a parent task automatically creates and syncs the project's feature listener rule
          const overviewAfterBind = yield* svc.getOverview({ projectId: ProjectId.make("proj-1") });
          const autoRule = overviewAfterBind.rules.find((r) => r.id === "feature-parent-proj-1");
          expect(autoRule).toBeDefined();
          expect(autoRule?.workflowKind).toBe("feature");
          expect(autoRule?.jql).toContain("parent = FEAT-100");
          expect(autoRule?.name).toBe("FEAT-100 · 指标拆解树");

          // Rejects overly long feature titles (> 32 chars)
          const tooLong = yield* svc
            .createIssue({
              accountId: "jira-work",
              projectKey: "JSD",
              issueType: "子任务",
              summary: "统一画布编辑与对话整树生成并支持独立确认落库与多租户权限校验",
              taskCategory: "feature",
              topic: "绘制助手",
              parentKey: "FEAT-100",
              projectId: ProjectId.make("proj-1"),
              workflowKind: "feature",
            })
            .pipe(Effect.result);
          expect(tooLong._tag).toBe("Failure");

          const created = yield* svc.createIssue({
            accountId: "jira-work",
            projectKey: "JSD",
            issueType: "子任务",
            summary: "抽离布局计算与视图状态",
            taskCategory: "refactor",
            topic: "节点渲染层",
            parentKey: "FEAT-100",
            description: "## 目标\n见 [设计文档](https://kms.example.com/p/1)",
            priority: "高",
            projectId: ProjectId.make("proj-1"),
            workflowKind: "feature",
            docDir: "docs/features",
          });
          expect(created.key).toBe("BI-202");
          expect(created.summary).toBe("[重构] 节点渲染层：抽离布局计算与视图状态");
          expect(created.parentKey).toBe("FEAT-100");
          expect(lastCreatedFields?.["parent"]).toEqual({ key: "FEAT-100" });
          expect(lastCreatedFields?.["labels"]).toEqual(["refactor"]);
          expect(lastCreatedFields?.["description"]).toBe(
            "h2. 目标\n见 [设计文档|https://kms.example.com/p/1]",
          );

          // Advance TestClock so the post-create assignee restoration fiber recovers from bot hijack
          yield* TestClock.adjust(Duration.millis(20));
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;
          expect(reassignedCalls).toEqual([{ issueKey: "BI-202", name: "alice" }]);

          const overview = yield* svc.getOverview({ projectId: ProjectId.make("proj-1") });
          expect(
            overview.items.some((i) => i.key === "BI-202" && i.workflowKind === "feature"),
          ).toBe(true);
          expect(overview.featureProfiles?.[0]?.recentTopics).toEqual(["节点渲染层"]);

          const round = yield* svc.startRound({
            accountId: "jira-work",
            issueKey: "BI-202",
            workflowKind: "feature",
            baseBranch: "feature",
            docDir: "docs/features",
            threadId: ThreadId.make("thread-feat-1"),
            threadTitle: "BI-202 日常工作流模块 02 号",
          });
          expect(round.workflowKind).toBe("feature");
          expect(round.steps).toHaveLength(12);
          expect(round.currentStep).toBe("feature_design");

          const gated = yield* svc.updateRound({
            accountId: "jira-work",
            issueKey: "BI-202",
            docPaths: ["docs/features/BI-202/design.md", "docs/features/BI-202/dev.md"],
            currentStep: "confirm_merge",
            gate: {
              kind: "confirm_merge_feature",
              title: "确认是否推送到 feature",
              detail: null,
              stepId: "confirm_merge",
              dirtyFiles: [],
            },
          });
          expect(gated.status).toBe("paused");
          expect(gated.docPaths).toEqual([
            "docs/features/BI-202/design.md",
            "docs/features/BI-202/dev.md",
          ]);

          // Rewinding to an earlier step resets all downstream steps to todo and clears the gate
          const rewound = yield* svc.updateRound({
            accountId: "jira-work",
            issueKey: "BI-202",
            workflowKind: "feature",
            rewindToStep: "implement",
            rewindReason: "按评审反馈重构核心逻辑",
          });
          expect(rewound.status).toBe("running");
          expect(rewound.gate).toBeNull();
          expect(rewound.currentStep).toBe("implement");
          expect(rewound.worklogActive).toBe(true);
          expect(rewound.steps.find((s) => s.id === "implement")?.status).toBe("running");
          expect(rewound.steps.find((s) => s.id === "implement")?.detail).toBe(
            "按评审反馈重构核心逻辑",
          );
          expect(rewound.steps.find((s) => s.id === "verify")?.status).toBe("todo");
          expect(rewound.steps.find((s) => s.id === "confirm_merge")?.status).toBe("todo");

          // Simulate Cookie expiry during 17:30 silent worklog -> saves pendingDraft
          authExpired = true;
          const failedRun = yield* svc.runDailyWorklog({ accountId: "jira-work" });
          expect(failedRun.ok).toBe(false);
          const overviewAfterFail = yield* svc.getOverview({});
          expect(overviewAfterFail.worklog?.pendingDraft?.items).toHaveLength(1);
          expect(overviewAfterFail.worklog?.pendingDraft?.items[0]?.timeSpentSeconds).toBe(
            8 * 3600,
          );

          // Refresh Cookie and retry pending draft -> posts 8h and clears draft
          authExpired = false;
          const retried = yield* svc.runDailyWorklog({
            accountId: "jira-work",
            retryPendingDraft: true,
          });
          expect(retried.ok).toBe(true);
          expect(retried.allocatedSeconds).toBe(8 * 3600);
          expect(postedWorklogs).toHaveLength(1);
          expect(postedWorklogs[0]?.issueKey).toBe("BI-202");

          const overviewAfterRetry = yield* svc.getOverview({});
          expect(overviewAfterRetry.worklog?.pendingDraft).toBeNull();
          expect(overviewAfterRetry.worklog?.loggedTodaySeconds).toBe(8 * 3600);

          // Archiving disables further automatic worklog for this task
          const archived = yield* svc.updateRound({
            accountId: "jira-work",
            issueKey: "BI-202",
            experimentBranch: "exp/bi-202",
            clearGate: true,
            archive: true,
          });
          expect(archived.worklogActive).toBe(false);
          expect(archived.experimentBranch).toBe("exp/bi-202");

          // Removing parent task binding cleans up its auto-managed listener rule
          yield* svc.deleteFeatureProfile({ projectId: ProjectId.make("proj-1") });
          const overviewAfterUnbind = yield* svc.getOverview({
            projectId: ProjectId.make("proj-1"),
          });
          expect(overviewAfterUnbind.featureProfiles ?? []).toHaveLength(0);
          expect(overviewAfterUnbind.rules.some((r) => r.id === "feature-parent-proj-1")).toBe(
            false,
          );
        }).pipe(Effect.provide(serviceLayer));
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it("prefixes and strips Jira issue keys cleanly on thread titles", () => {
    expect(applyJiraKeyPrefixToThreadTitle("指标树绘制助手推进与验收", "feat-202")).toBe(
      "FEAT-202 指标树绘制助手推进与验收",
    );
    // Re-binding replaces existing prefix instead of duplicating it
    expect(applyJiraKeyPrefixToThreadTitle("FEAT-202 指标树绘制助手推进与验收", "FEAT-300")).toBe(
      "FEAT-300 指标树绘制助手推进与验收",
    );
    expect(applyJiraKeyPrefixToThreadTitle("BUG-500: 修复渲染闪退", "BUG-500")).toBe(
      "BUG-500 修复渲染闪退",
    );
    expect(applyJiraKeyPrefixToThreadTitle("", "FEAT-202")).toBe("FEAT-202");

    // Unbinding removes matching prefix and preserves non-matching or key-only titles
    expect(stripJiraKeyPrefixFromThreadTitle("FEAT-202 指标树绘制助手推进与验收", "FEAT-202")).toBe(
      "指标树绘制助手推进与验收",
    );
    expect(stripJiraKeyPrefixFromThreadTitle("FEAT-202 指标树绘制助手推进与验收", "BUG-500")).toBe(
      "FEAT-202 指标树绘制助手推进与验收",
    );
    expect(stripJiraKeyPrefixFromThreadTitle("FEAT-202", "FEAT-202")).toBe("FEAT-202");
  });

  it.effect(
    "enforces 1-to-1 Jira task binding per thread with auto-account detection and unbind",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const tempBaseDir = yield* fs.makeTempDirectoryScoped({ prefix: "finecode-jira-bind-" });
        const memorySecrets = makeMemorySecretStore();
        const mockFetch: typeof fetch = async () => new Response("Not found", { status: 404 });

        const configLayer = ServerConfig.ServerConfig.layerTest(tempBaseDir, {
          prefix: "finecode-jira-bind-",
        }).pipe(Layer.provide(NodeServices.layer));
        const secureRandomLayer = Layer.succeed(
          SecureRandom.SecureRandom,
          SecureRandom.make((size) => new Uint8Array(size).fill(8)),
        );
        const serviceLayer = Layer.effect(
          FineJiraService,
          makeFineJiraService(createFineJiraClient(mockFetch)),
        ).pipe(
          Layer.provide(
            Layer.mergeAll(configLayer, memorySecrets.layer, NodeServices.layer, secureRandomLayer),
          ),
        );

        yield* Effect.gen(function* () {
          const svc = yield* FineJiraService;
          const threadId = ThreadId.make("thread-bind-1");

          // Bind via browse URL without explicit accountId
          yield* svc.linkThread({
            threadId,
            issueKey: "https://work.example.com/browse/FEAT-202",
          });
          const first = yield* svc.getThreadBinding(threadId);
          expect(first?.accountId).toBe("jira-work");
          expect(first?.issueKey).toBe("FEAT-202");
          expect(first?.workflowKind).toBe("feature");

          // Re-binding replaces previous task cleanly (1-to-1 per thread)
          yield* svc.linkThread({
            threadId,
            issueKey: "BUG-500",
          });
          const second = yield* svc.getThreadBinding(threadId);
          expect(second?.accountId).toBe("jira-bug");
          expect(second?.issueKey).toBe("BUG-500");
          expect(second?.workflowKind).toBe("bug");

          const overviewWhileBound = yield* svc.getOverview({});
          expect(
            overviewWhileBound.threadBindings?.filter((b) => b.threadId === threadId),
          ).toHaveLength(1);
          expect(
            overviewWhileBound.threadBindings?.find((b) => b.threadId === threadId)?.issueKey,
          ).toBe("BUG-500");

          // Unbinding clears the binding cleanly
          yield* svc.unbindThread({ threadId });
          expect(yield* svc.getThreadBinding(threadId)).toBeNull();
          const overviewAfterUnbind = yield* svc.getOverview({});
          expect(overviewAfterUnbind.threadBindings?.some((b) => b.threadId === threadId)).toBe(
            false,
          );
        }).pipe(Effect.provide(serviceLayer));
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it("formats structured worklog comments with category tags, Chinese stages, commits, and thread highlights", () => {
    const featureComment = buildStructuredWorklogComment({
      issueKey: "FEAT-202",
      summary: "[功能] 绘制助手：画布编辑与确认落库",
      workflowKind: "feature",
      currentStep: "verify",
      steps: [
        { id: "worktree", status: "done", meta: "feature", detail: null },
        { id: "implement", status: "done", meta: null, detail: "双变体单测与确认页已通过" },
        { id: "verify", status: "running", meta: null, detail: "实机联调验收" },
      ],
      commits: [
        "feat(tree): 补充确认落库持久化接口",
        "Merge branch 'feature'",
        "fix(tree): 修复树节点拖拽抖动",
      ],
    });
    expect(featureComment).toMatch(/^\[开发\/新功能\] 绘制助手：画布编辑与确认落库\//);
    expect(featureComment).toContain("补充确认落库持久化接口");
    expect(featureComment).toContain("修复树节点拖拽抖动");
    expect(featureComment).not.toContain("Merge branch");
    expect(featureComment).not.toContain("推进");
    expect(featureComment).not.toContain("verify");

    const fallbackComment = buildStructuredWorklogComment({
      issueKey: "PROJ-200",
      summary: "指标拆解日常支持",
      isFallback: true,
      fallbackThreadTitles: ["自动工时日志优化", "顶栏徽章重叠修复"],
      threadHighlights: ["补齐 WorklogPRO 兼容接口"],
    });
    expect(fallbackComment).toBe(
      "[开发/支持] 零散研发与问题处理/自动工时日志优化、顶栏徽章重叠修复、补齐 WorklogPRO 兼容接口",
    );

    const extracted = extractHighlightsFromThreadMessages([
      {
        role: "user",
        text: '修复自动工时日志过简的问题，顺便支持零散会话归拢到兜底工单。\n[Attached image "x.png"]',
      },
      {
        role: "assistant",
        text: "已完成：\n1. **多源上下文采集**：读取 git 提交与会话摘要\n2. **兼容 WorklogPRO 接口**",
      },
    ]);
    expect(extracted.length).toBeGreaterThanOrEqual(2);
    expect(extracted).toContain("多源上下文采集");
  });

  it.effect(
    "routes unbound active threads to project fallback issue, prefers WorklogPRO addToComment=false, and supports edited override submission",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const tempBaseDir = yield* fs.makeTempDirectoryScoped({ prefix: "finecode-jira-wl-rich-" });
        const memorySecrets = makeMemorySecretStore();
        const proPosts: Array<Record<string, unknown>> = [];
        const existingLoggedByKey = new Map<string, string>();

        const mockFetch: typeof fetch = async (input, init) => {
          const url = typeof input === "string" ? input : input.toString();
          const method = init?.method ?? "GET";
          if (url.endsWith("/rest/api/2/myself")) {
            return new Response(JSON.stringify({ name: "dev", displayName: "Dev User" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (url.endsWith("/rest/com.deniz.jira.worklog/1.0/worklog") && method === "POST") {
            const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
            proPosts.push(body);
            existingLoggedByKey.set(
              String(body["issueKey"]).toUpperCase(),
              String(body["dateStarted"] ?? ""),
            );
            return new Response(
              JSON.stringify({
                id: 9001 + proPosts.length,
                issueKey: body["issueKey"],
                dateStarted: body["dateStarted"],
                timeSpentSeconds: body["timeSpentSeconds"],
                comment: body["comment"],
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (url.includes("/worklog") && method === "GET") {
            const match = url.match(/\/issue\/([^/]+)\/worklog/);
            const issueKey = match?.[1]?.toUpperCase() ?? "";
            const started = existingLoggedByKey.get(issueKey);
            const worklogs = started
              ? [
                  {
                    id: "existing-1",
                    author: { name: "dev", displayName: "Dev User" },
                    started,
                    timeSpent: "2h",
                    timeSpentSeconds: 7200,
                    comment: "already logged",
                  },
                ]
              : [];
            return new Response(JSON.stringify({ worklogs }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          return new Response("Not found", { status: 404 });
        };

        const configLayer = ServerConfig.ServerConfig.layerTest(tempBaseDir, {
          prefix: "finecode-jira-wl-rich-",
        }).pipe(Layer.provide(NodeServices.layer));
        const secureRandomLayer = Layer.succeed(
          SecureRandom.SecureRandom,
          SecureRandom.make((size) => new Uint8Array(size).fill(9)),
        );
        const boundThreadId = ThreadId.make("thread-bound-1");
        const unboundThreadId = ThreadId.make("thread-unbound-1");
        const projId = ProjectId.make("proj-wl-1");

        const serviceLayer = Layer.effect(
          FineJiraService,
          makeFineJiraService(createFineJiraClient(mockFetch), {
            readTodayThreads: () =>
              Effect.succeed([
                {
                  threadId: boundThreadId,
                  projectId: projId,
                  title: "FEAT-301 绘制助手确认落库",
                  worktreePath: null,
                  highlights: ["补齐持久化存储结构与双变体单测"],
                },
                {
                  threadId: unboundThreadId,
                  projectId: projId,
                  title: "排查日志告警与小样式修复",
                  worktreePath: null,
                  highlights: ["修复顶栏图标重叠"],
                },
              ]),
          }),
        ).pipe(
          Layer.provide(
            Layer.mergeAll(configLayer, memorySecrets.layer, NodeServices.layer, secureRandomLayer),
          ),
        );

        yield* Effect.gen(function* () {
          const svc = yield* FineJiraService;
          yield* svc.upsertAccount({
            id: "jira-work",
            name: "Work Jira",
            baseUrl: "https://work.example.com",
            authType: "cookie",
            username: "dev",
            secret: "JSESSIONID=ok",
          });
          yield* svc.probeAccount({ accountId: "jira-work" });
          yield* svc.upsertFeatureProfile({
            projectId: projId,
            accountId: "jira-work",
            parentIssueKey: null,
            fallbackWorklogIssueKey: "PROJ-200",
          });
          yield* svc.linkThread({
            accountId: "jira-work",
            issueKey: "FEAT-301",
            threadId: boundThreadId,
          });

          // Preview includes both bound task FEAT-301 and fallback issue PROJ-200 for unbound thread
          const preview = yield* svc.runDailyWorklog({ accountId: "jira-work", dryRun: true });
          expect(preview.ok).toBe(true);
          expect(preview.entries.map((e) => e.issueKey).toSorted()).toEqual([
            "FEAT-301",
            "PROJ-200",
          ]);
          const featEntry = preview.entries.find((e) => e.issueKey === "FEAT-301");
          const fallbackEntry = preview.entries.find((e) => e.issueKey === "PROJ-200");
          expect(featEntry?.comment).toContain("[开发/新功能]");
          expect(featEntry?.comment).toContain("补齐持久化存储结构与双变体单测");
          expect(fallbackEntry?.comment).toContain("[开发/支持] 零散研发与问题处理/");
          expect(fallbackEntry?.comment).toContain("排查日志告警与小样式修复");

          // Submit edited overrideItems -> posts via WorklogPRO with addToComment=false & 09:00 BJT
          const submitted = yield* svc.runDailyWorklog({
            accountId: "jira-work",
            overrideItems: [
              {
                issueKey: "FEAT-301",
                summary: "绘制助手确认落库",
                timeSpentSeconds: 5 * 3600,
                comment: "[开发/新功能] 绘制助手/完成持久化落库与单测",
              },
              {
                issueKey: "PROJ-200",
                summary: "零散支持",
                timeSpentSeconds: 3 * 3600,
                comment: "[开发/支持] 日常问题排查/修复顶栏重叠",
              },
            ],
          });
          expect(submitted.ok).toBe(true);
          expect(submitted.allocatedSeconds).toBe(8 * 3600);
          expect(proPosts).toHaveLength(2);
          expect(proPosts[0]?.["addToComment"]).toBe(false);
          expect(String(proPosts[0]?.["dateStarted"])).toMatch(/T09:00:00\.000\+0800$/);

          // Re-submitting same day skips already-logged issues without deleting/duplicating
          const duplicateRun = yield* svc.runDailyWorklog({
            accountId: "jira-work",
            overrideItems: [
              {
                issueKey: "FEAT-301",
                timeSpentSeconds: 3600,
                comment: "[开发/新功能] 重复测试",
              },
            ],
          });
          expect(duplicateRun.entries[0]?.status).toBe("skipped_duplicate");
          expect(proPosts).toHaveLength(2);
        }).pipe(Effect.provide(serviceLayer));
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "resolves default worklog accountId to legacy fineres-work account when worklog config is unset",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const tempBaseDir = yield* fs.makeTempDirectoryScoped({
          prefix: "finecode-jira-legacy-wl-",
        });
        const memorySecrets = makeMemorySecretStore();
        let postedCount = 0;
        const mockFetch: typeof fetch = async (input, init) => {
          const url = typeof input === "string" ? input : input.toString();
          const method = init?.method ?? "GET";
          if (url.endsWith("/rest/com.deniz.jira.worklog/1.0/worklog") && method === "POST") {
            const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
            postedCount += 1;
            return new Response(
              JSON.stringify({
                id: 7001,
                issueKey: body["issueKey"],
                dateStarted: body["dateStarted"],
                timeSpentSeconds: body["timeSpentSeconds"],
                comment: body["comment"],
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (url.includes("/worklog") && method === "GET") {
            return new Response(JSON.stringify({ worklogs: [] }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          return new Response("Not found", { status: 404 });
        };

        const configLayer = ServerConfig.ServerConfig.layerTest(tempBaseDir, {
          prefix: "finecode-jira-legacy-wl-",
        }).pipe(Layer.provide(NodeServices.layer));
        const secureRandomLayer = Layer.succeed(
          SecureRandom.SecureRandom,
          SecureRandom.make((size) => new Uint8Array(size).fill(7)),
        );
        const serviceLayer = Layer.effect(
          FineJiraService,
          makeFineJiraService(createFineJiraClient(mockFetch)),
        ).pipe(
          Layer.provide(
            Layer.mergeAll(configLayer, memorySecrets.layer, NodeServices.layer, secureRandomLayer),
          ),
        );

        yield* Effect.gen(function* () {
          const svc = yield* FineJiraService;
          // Simulate an existing user config with legacy accountId "fineres-work" (no "jira-work") and no explicit worklog block
          yield* svc.deleteAccount({ accountId: "jira-work" });
          yield* svc.upsertAccount({
            id: "fineres-work",
            name: "Work Jira",
            baseUrl: "https://work.example.com",
            authType: "cookie",
            username: "",
            secret: "JSESSIONID=valid",
          });
          yield* svc.startRound({
            accountId: "fineres-work",
            issueKey: "FEAT-401",
            workflowKind: "feature",
          });

          const overview = yield* svc.getOverview({});
          expect(overview.worklog?.config.accountId).toBe("fineres-work");

          // Advance TestClock to a workday at 17:35 local time (2026-12-10 17:35+08:00 = 09:35Z)
          yield* TestClock.setTime(Date.parse("2026-12-10T09:35:00.000Z"));
          yield* svc.runDuePollCycle;

          expect(postedCount).toBe(1);
          const after = yield* svc.getOverview({});
          expect(after.worklog?.lastRunDate).toBe("2026-12-10");
          expect(after.worklog?.lastRunStatus).toBe("ok");
        }).pipe(Effect.provide(serviceLayer));
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
