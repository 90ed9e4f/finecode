import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it, vi } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import * as SourceControlRateLimit from "@t3tools/source-control-core/server/SourceControlRateLimit";
import * as TestSourceControlHost from "@t3tools/source-control-testing/TestSourceControlHost";

import * as BitbucketApi from "./BitbucketApi.ts";
import * as BitbucketPullRequestApi from "./BitbucketPullRequestApi.ts";
import * as BitbucketPullRequestProvider from "./BitbucketPullRequestProvider.ts";

function makeDataCenterHarness(
  respond: (request: HttpClientRequest.HttpClientRequest) => Response,
) {
  const execute = vi.fn((request: HttpClientRequest.HttpClientRequest) =>
    Effect.succeed(HttpClientResponse.fromWeb(request, respond(request))),
  );
  const apiLayer = BitbucketApi.layer.pipe(
    Layer.provide(SourceControlRateLimit.layer),
    Layer.provide(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) => execute(request)),
      ),
    ),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromEnv({
          env: {
            T3CODE_BITBUCKET_DC_URL: "https://git.example.com",
            T3CODE_BITBUCKET_ACCESS_TOKEN: "dc-test-token",
          },
        }),
      ),
    ),
    Layer.provideMerge(TestSourceControlHost.layer()),
    Layer.provideMerge(NodeServices.layer),
  );
  const prApiLayer = BitbucketPullRequestApi.layer.pipe(Layer.provideMerge(apiLayer));
  return { execute, layer: prApiLayer };
}

describe("Bitbucket Data Center REST API 1.0 provider", () => {
  it.effect(
    "serves configured DC host, reads edited comments with editedAt, computes watch fingerprint, and posts threaded replies",
    () => {
      let commentVersion = 0;
      let commentUpdatedDate = 1_765_400_000_000;
      let commentText =
        "Scan #1 for `1111111aaaaa` [下载 Markdown](https://artifacts.example.com/r1.md)\n<!-- plugin-builder-pr-review:v1 -->";
      const postedReplies: Array<unknown> = [];

      const { layer } = makeDataCenterHarness((request) => {
        const url = new URL(request.url);
        if (url.pathname === "/plugins/servlet/applinks/whoami") {
          return new Response("reviewer-bot-user", { status: 200 });
        }
        if (url.pathname === "/rest/api/1.0/projects/TEAM/repos/sample-plugin/pull-requests/101") {
          return Response.json({
            id: 101,
            version: 2,
            title: "Sample DC pull request",
            description: "Body",
            state: "OPEN",
            createdDate: 1_765_399_000_000,
            updatedDate: commentUpdatedDate,
            fromRef: {
              displayId: "feat/sample-batch",
              latestCommit: "1111111aaaaa2222222bbbbb3333333ccccc4444",
              repository: { slug: "sample-plugin", project: { key: "~alice" } },
            },
            toRef: {
              displayId: "feature",
              latestCommit: "0000000000000000000000000000000000000000",
              repository: { slug: "sample-plugin", project: { key: "TEAM" } },
            },
            author: { user: { slug: "alice", displayName: "Alice" } },
            reviewers: [],
            links: {
              self: [
                {
                  href: "https://git.example.com/projects/TEAM/repos/sample-plugin/pull-requests/101",
                },
              ],
            },
          });
        }
        if (
          url.pathname ===
          "/rest/api/1.0/projects/TEAM/repos/sample-plugin/pull-requests/101/activities"
        ) {
          return Response.json({
            isLastPage: true,
            values: [
              {
                id: 9001,
                action: "COMMENTED",
                commentAction: "ADDED",
                createdDate: 1_765_400_000_000,
                comment: {
                  id: 50001,
                  version: commentVersion,
                  text: commentText,
                  author: { slug: "plugin-builder-bot", displayName: "Scanner Bot" },
                  createdDate: 1_765_400_000_000,
                  updatedDate: commentUpdatedDate,
                  comments: [],
                },
              },
            ],
          });
        }
        if (
          url.pathname ===
            "/rest/api/1.0/projects/TEAM/repos/sample-plugin/pull-requests/101/comments" &&
          request.method === "POST"
        ) {
          const bodyText =
            request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
          postedReplies.push(JSON.parse(bodyText));
          return Response.json({ id: 50099, version: 0, text: "ok" }, { status: 201 });
        }
        return Response.json({ values: [], isLastPage: true });
      });

      return Effect.gen(function* () {
        const provider = yield* BitbucketPullRequestProvider.make;
        assert.isTrue(provider.servesHost?.("git.example.com"));
        assert.isFalse(provider.servesHost?.("other.example.com"));

        const viewer = yield* provider.getViewer({ cwd: "/repo" });
        assert.strictEqual(viewer, "reviewer-bot-user");

        const fp1 = yield* provider.getChangeRequestWatchFingerprint!({
          cwd: "/repo",
          host: "git.example.com",
          repository: "team/sample-plugin",
          number: 101,
        });
        assert.strictEqual(fp1?.remarks, "50001:0:1765400000000");

        // Simulate in-place edit of the SAME comment ID (50001)
        commentVersion = 1;
        commentUpdatedDate = 1_765_400_120_000;
        commentText =
          "Scan #2 for `2222222bbbbb` [下载 Markdown](https://artifacts.example.com/r2.md)\n<!-- plugin-builder-pr-review:v1 -->";

        const fp2 = yield* provider.getChangeRequestWatchFingerprint!({
          cwd: "/repo",
          host: "git.example.com",
          repository: "team/sample-plugin",
          number: 101,
        });
        assert.notStrictEqual(fp2?.remarks, fp1?.remarks);

        const activity = yield* provider.getChangeRequestActivity({
          cwd: "/repo",
          host: "git.example.com",
          repository: "team/sample-plugin",
          number: 101,
        });
        assert.strictEqual(activity.comments.length, 1);
        assert.strictEqual(activity.comments[0]?.id, "50001");
        assert.strictEqual(
          activity.comments[0]?.editedAt,
          DateTime.formatIso(DateTime.makeUnsafe(1_765_400_120_000)),
        );

        yield* provider.replyToThread({
          cwd: "/repo",
          host: "git.example.com",
          repository: "team/sample-plugin",
          number: 101,
          threadId: "50001",
          body: "False positive summary.",
        });
        assert.deepStrictEqual(postedReplies, [
          { text: "False positive summary.", parent: { id: 50001 } },
        ]);
      }).pipe(Effect.provide(layer));
    },
  );
});
