import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { type FineHostEnvironment, ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ProcessRunner from "../processRunner.ts";
import {
  DEFAULT_FINE_DOCKER_CONFIG,
  parseComposeDocument,
  parseDockerComposePsOutput,
  updateComposeImages,
} from "./dockerComposeParser.ts";
import * as FineDockerService from "./FineDockerService.ts";

const SAMPLE_JSON_COMPOSE = JSON.stringify(
  {
    name: "finebi-release",
    services: {
      finebi: {
        image: "finebi-v3-runtime:java8-tomcat9-arm64",
        container_name: "finebi-release",
        ports: ["127.0.0.1:18075:8080"],
        volumes: ["webroot:/usr/local/tomcat/webapps/webroot"],
      },
      ai: {
        image: "fine-ai-bi7:v2026.1.7.1-arm64",
        container_name: "finebi-release-ai",
        ports: ["127.0.0.1:17668:7666"],
        networks: ["default", "shared-data"],
      },
      parser: {
        image: "fine-chat-bi-parser-bi7:v2026.1.7.1-arm64",
        container_name: "finebi-release-parser",
        ports: ["127.0.0.1:18668:8666"],
      },
    },
    volumes: {
      webroot: {
        external: true,
        name: "finebi-release-webroot",
      },
    },
    networks: {
      "shared-data": {
        external: true,
        name: "finebi-data",
      },
    },
  },
  null,
  2,
);

const SAMPLE_YAML_COMPOSE = `# FineBI dev stack
name: finebi-dev
services:
  finebi:
    image: finebi-v3-runtime:java8-tomcat9-arm64
    container_name: finebi-dev
    ports:
      - "127.0.0.1:18090:8080"
    volumes:
      - webroot:/usr/local/tomcat/webapps/webroot
  ai:
    image: fine-ai-bi7:v2026.1.6.0-arm64
    container_name: finebi-dev-ai
    ports:
      - "17670:7666"
  parser:
    image: fine-chat-bi-parser-bi7:v2026.1.6.0-arm64
    container_name: finebi-dev-parser
    ports:
      - "18670:8666"
volumes:
  webroot:
    name: finebi-dev-webroot
`;

async function sha256HexSync(content: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

function makeMockHttpClientLayer() {
  const client = HttpClient.make((request) =>
    Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        new Response(JSON.stringify({ status: "ok" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    ),
  );
  return Layer.succeed(HttpClient.HttpClient, client);
}

describe("dockerComposeParser", () => {
  it("parses JSON-formatted FineBI + Dora compose file with external volume and shared network", () => {
    const parsed = parseComposeDocument(
      SAMPLE_JSON_COMPOSE,
      "/Users/dev/runtime/finebi-release/compose.yaml",
    );
    assert.strictEqual(parsed.result.suggestedName, "finebi-release (:18075)");
    assert.strictEqual(parsed.result.serverUrl, "http://localhost:18075/webroot/decision");
    assert.strictEqual(parsed.result.docker.composeProjectName, "finebi-release");
    assert.strictEqual(parsed.result.docker.finebiContainerName, "finebi-release");
    assert.strictEqual(parsed.result.docker.webrootVolumeName, "finebi-release-webroot");
    assert.strictEqual(parsed.result.docker.aiContainerName, "finebi-release-ai");
    assert.strictEqual(parsed.result.docker.aiHealthUrl, "http://localhost:17668/v1/alive");
    assert.strictEqual(parsed.result.docker.parserContainerName, "finebi-release-parser");
    assert.strictEqual(parsed.result.docker.parserHealthUrl, "http://localhost:18668/api/v1/alive");
    assert.strictEqual(
      parsed.candidateSharedInfraPath,
      "/Users/dev/runtime/local-infra/compose.yaml",
    );
  });

  it("updates AI and Parser images in both JSON and YAML compose files while preserving comments", () => {
    const jsonUpdated = updateComposeImages(SAMPLE_JSON_COMPOSE, {
      aiServiceName: "ai",
      aiImage: "fine-ai-bi7:v2026.2.0-arm64",
      parserServiceName: "parser",
      parserImage: "fine-chat-bi-parser-bi7:v2026.2.0-arm64",
    });
    assert.deepStrictEqual(jsonUpdated.updatedServices, ["ai", "parser"]);
    assert.isTrue(jsonUpdated.content.includes("fine-ai-bi7:v2026.2.0-arm64"));
    assert.isTrue(jsonUpdated.content.trimStart().startsWith("{"));

    const yamlUpdated = updateComposeImages(SAMPLE_YAML_COMPOSE, {
      aiServiceName: "ai",
      aiImage: "fine-ai-bi7:v2026.2.0-arm64",
    });
    assert.deepStrictEqual(yamlUpdated.updatedServices, ["ai"]);
    assert.isTrue(yamlUpdated.content.includes("# FineBI dev stack"));
    assert.isTrue(yamlUpdated.content.includes("fine-ai-bi7:v2026.2.0-arm64"));
  });

  it("parses both NDJSON and JSON-array docker compose ps outputs", () => {
    const ndjson = [
      JSON.stringify({
        Service: "finebi",
        Name: "finebi-release",
        State: "running",
        Health: "healthy",
        Image: "finebi-v3-runtime:java8-tomcat9-arm64",
        Ports: "127.0.0.1:18075->8080/tcp",
      }),
      JSON.stringify({
        Service: "ai",
        Name: "finebi-release-ai",
        State: "running",
        Image: "fine-ai-bi7:v2026.1.7.1-arm64",
      }),
    ].join("\n");
    const parsed = parseDockerComposePsOutput(ndjson);
    assert.strictEqual(parsed.length, 2);
    assert.strictEqual(parsed[0]?.service, "finebi");
    assert.strictEqual(parsed[0]?.health, "healthy");
    assert.strictEqual(parsed[1]?.containerName, "finebi-release-ai");
  });
});

describe("FineDockerService", () => {
  it.live("deploys shared PG before app stack and stops only app stack without down -v", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "finecode-docker-test-" });
        const appCompose = path.join(root, "finebi-release", "compose.yaml");
        const infraCompose = path.join(root, "local-infra", "compose.yaml");
        yield* fs.makeDirectory(path.dirname(appCompose), { recursive: true });
        yield* fs.makeDirectory(path.dirname(infraCompose), { recursive: true });
        yield* fs.writeFileString(appCompose, SAMPLE_JSON_COMPOSE);
        yield* fs.writeFileString(
          infraCompose,
          "services:\n  postgres:\n    image: pgvector/pgvector:pg16\n",
        );

        const recordedCalls: Array<ReadonlyArray<string>> = [];
        const stubProcessLayer = Layer.succeed(
          ProcessRunner.ProcessRunner,
          ProcessRunner.ProcessRunner.of({
            run: (opts) => {
              const args = [...(opts.args ?? [])];
              recordedCalls.push([opts.command, ...args]);
              const stdout = args.includes("ps")
                ? JSON.stringify([
                    {
                      Service: "finebi",
                      Name: "finebi-release",
                      State: "running",
                      Image: "finebi-v3-runtime:java8-tomcat9-arm64",
                    },
                  ])
                : args.includes("info")
                  ? "27.0.0"
                  : "";
              return Effect.succeed({
                code: ChildProcessSpawner.ExitCode(0),
                stdout,
                stderr: "",
                stdoutTruncated: false,
                stderrTruncated: false,
                stdoutInvalidUtf8: false,
                stderrInvalidUtf8: false,
                timedOut: false,
              });
            },
          }),
        );

        const serviceLayer = FineDockerService.layer.pipe(
          Layer.provide(Layer.mergeAll(stubProcessLayer, makeMockHttpClientLayer())),
          Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        );

        yield* Effect.gen(function* () {
          const docker = yield* FineDockerService.FineDockerService;
          const parsed = yield* docker.parseComposeFile(appCompose);
          assert.strictEqual(parsed.docker.sharedInfraComposePath, infraCompose);

          const env: FineHostEnvironment = {
            id: "env-1",
            name: parsed.suggestedName,
            mode: "docker",
            serverUrl: parsed.serverUrl,
            localWebrootPath: "",
            testDashboardPath: "",
            username: "admin",
            hasPassword: true,
            logPackageFilter: "",
            docker: parsed.docker,
          };

          const deployed = yield* docker.deployStack(env, { includeSharedInfra: true });
          assert.isTrue(deployed.ok);
          const joinedCalls = recordedCalls.map((c) => c.join(" "));
          const pgUpIdx = joinedCalls.findIndex(
            (c) => c.includes(infraCompose) && c.includes("up -d postgres"),
          );
          const appUpIdx = joinedCalls.findIndex(
            (c) => c.includes(appCompose) && c.includes("up -d --pull never"),
          );
          assert.isTrue(pgUpIdx >= 0);
          assert.isTrue(appUpIdx > pgUpIdx);

          const stopped = yield* docker.stopStack(env);
          assert.isTrue(stopped.ok);
          const stopCalls = recordedCalls.map((c) => c.join(" "));
          assert.isTrue(stopCalls.some((c) => c.includes(appCompose) && c.endsWith(" stop")));
          assert.isFalse(stopCalls.some((c) => c.includes("down -v")));
          assert.isFalse(stopCalls.some((c) => c.includes(infraCompose) && c.includes("stop")));
        }).pipe(Effect.provide(serviceLayer));
      }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
    ),
  );

  it.effect("upgrades product JARs with SHA-256 verification and reads container logs", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "finecode-docker-jar-test-" });
        const appCompose = path.join(root, "finebi-release", "compose.yaml");
        const jarDir = path.join(root, "build-jars");
        yield* fs.makeDirectory(path.dirname(appCompose), { recursive: true });
        yield* fs.makeDirectory(jarDir, { recursive: true });
        yield* fs.writeFileString(appCompose, SAMPLE_JSON_COMPOSE);
        yield* fs.writeFileString(path.join(jarDir, "fine-bi-engine.jar"), "jar-payload-1");
        yield* fs.writeFileString(path.join(jarDir, "version-bi.txt"), "7.0.2026.1201");

        const expectedHash = yield* Effect.promise(() => sha256HexSync("jar-payload-1"));

        const stubProcessLayer = Layer.succeed(
          ProcessRunner.ProcessRunner,
          ProcessRunner.ProcessRunner.of({
            run: (opts) => {
              const args = [...(opts.args ?? [])];
              let stdout = "";
              if (args[0] === "run") {
                stdout = `${expectedHash}  fine-bi-engine.jar\n`;
              } else if (args[0] === "exec") {
                stdout =
                  "2026-12-01 10:00:00 ERROR [pool] com.fr.plugin.demo.BoomException: failed\n  at com.fr.plugin.demo.Main.run(Main.java:10)\n";
              } else if (args[0] === "logs") {
                stdout = "INFO starting fine-ai\nERROR dora worker timeout\n";
              }
              return Effect.succeed({
                code: ChildProcessSpawner.ExitCode(0),
                stdout,
                stderr: "",
                stdoutTruncated: false,
                stderrTruncated: false,
                stdoutInvalidUtf8: false,
                stderrInvalidUtf8: false,
                timedOut: false,
              });
            },
          }),
        );

        const serviceLayer = FineDockerService.layer.pipe(
          Layer.provide(Layer.mergeAll(stubProcessLayer, makeMockHttpClientLayer())),
          Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        );

        yield* Effect.gen(function* () {
          const docker = yield* FineDockerService.FineDockerService;
          const env: FineHostEnvironment = {
            id: "env-jar",
            name: "finebi-release",
            mode: "docker",
            serverUrl: "http://localhost:18075/webroot/decision",
            localWebrootPath: "",
            testDashboardPath: "",
            username: "admin",
            hasPassword: false,
            logPackageFilter: "com.fr.plugin.demo",
            docker: {
              ...DEFAULT_FINE_DOCKER_CONFIG,
              composeFilePath: appCompose,
              composeProjectName: "finebi-release",
              finebiContainerName: "finebi-release",
              finebiImage: "finebi-v3-runtime:java8-tomcat9-arm64",
              webrootVolumeName: "finebi-release-webroot",
              aiContainerName: "finebi-release-ai",
            },
          };

          const upgrade = yield* docker.upgradeProductJars(env, {
            projectId: ProjectId.make("proj-1"),
            sourceJarDir: jarDir,
            restartAfter: true,
          });
          assert.isTrue(upgrade.ok);
          assert.isTrue(upgrade.sha256Verified);
          assert.strictEqual(upgrade.jarCount, 1);
          assert.strictEqual(upgrade.versionBi, "7.0.2026.1201");
          assert.isNotNull(upgrade.backupDir);

          const fanruanLogs = yield* docker.readDockerLogs(env, {
            source: "fanruan",
            maxEntries: 10,
            packageFilter: "com.fr.plugin.demo",
          });
          assert.strictEqual(fanruanLogs.entries.length, 1);
          assert.isTrue(fanruanLogs.entries[0]!.stackTrace.includes("BoomException"));

          const aiLogs = yield* docker.readDockerLogs(env, {
            source: "ai",
            maxEntries: 10,
            packageFilter: "timeout",
          });
          assert.strictEqual(aiLogs.entries.length, 1);
          assert.strictEqual(aiLogs.entries[0]?.level, "ERROR");
        }).pipe(Effect.provide(serviceLayer));
      }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
    ),
  );
});
