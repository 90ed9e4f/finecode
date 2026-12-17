import type {
  FineDockerStackActionResult,
  FineDockerStackStatusResult,
  FineDockerUpgradeDoraInput,
  FineDockerUpgradeDoraResult,
  FineDockerUpgradeJarsInput,
  FineDockerUpgradeJarsResult,
  FineHostEnvironment,
  FineHostLogEntry,
  FineHostLogSource,
  FineHostLogsResult,
  FineHostParseComposeResult,
} from "@t3tools/contracts";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { HttpClient, HttpClientRequest } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ProcessRunner from "../processRunner.ts";
import {
  parseComposeDocument,
  parseDockerComposePsOutput,
  updateComposeImages,
} from "./dockerComposeParser.ts";
import { parseFilteredHostLogEntries } from "./pluginTemplates.ts";

export class FineDockerValidationError extends Schema.TaggedError<FineDockerValidationError>()(
  "FineDockerValidationError",
  {
    field: Schema.String,
    detail: Schema.String,
  },
) {
  override get message(): string {
    return `${this.field}: ${this.detail}`;
  }
}

export class FineDockerOperationError extends Schema.TaggedError<FineDockerOperationError>()(
  "FineDockerOperationError",
  {
    operation: Schema.Literals([
      "parse_compose",
      "stack_status",
      "deploy_stack",
      "stop_stack",
      "upgrade_jars",
      "upgrade_dora",
      "read_logs",
    ]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `FineCode Docker operation '${this.operation}' failed.`;
  }
}

export type FineDockerServiceError = FineDockerValidationError | FineDockerOperationError;

export interface DoraPluginInstallResult {
  readonly ok: boolean;
  readonly steps: ReadonlyArray<string>;
  readonly errorMessage: string | null;
}

const DoraAddressTestResponseSchema = Schema.Struct({
  code: Schema.optionalKey(Schema.Union([Schema.Number, Schema.String])),
  data: Schema.optionalKey(
    Schema.Struct({
      plugin_version: Schema.optionalKey(Schema.String),
      fine_ai_version: Schema.optionalKey(Schema.String),
      version_matched: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  errorMsg: Schema.optionalKey(Schema.String),
});

function normalizeDecisionBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  const decisionIdx = trimmed.indexOf("/webroot/decision");
  if (decisionIdx >= 0) {
    return trimmed.slice(0, decisionIdx + "/webroot/decision".length);
  }
  const altIdx = trimmed.indexOf("/decision");
  if (altIdx >= 0) {
    return trimmed.slice(0, altIdx + "/decision".length);
  }
  return `${trimmed}/webroot/decision`;
}

function buildComposeBaseArgs(env: FineHostEnvironment): ReadonlyArray<string> {
  const args = ["compose", "-f", env.docker.composeFilePath];
  if (env.docker.composeProjectName.trim().length > 0) {
    args.push("-p", env.docker.composeProjectName.trim());
  }
  return args;
}

function formatBackupTimestamp(now: DateTime.Utc): string {
  const parts = DateTime.toPartsUtc(now);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${parts.year}${pad(parts.month)}${pad(parts.day)}-${pad(parts.hour)}${pad(parts.minute)}${pad(parts.second)}`;
}

const sha256Hex = (bytes: Uint8Array): Effect.Effect<string> =>
  Effect.promise(async () => {
    const buf = await crypto.subtle.digest("SHA-256", Uint8Array.from(bytes));
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
  });

function parseContainerLogLines(
  rawLogs: string,
  filter: string,
  maxEntries: number,
): ReadonlyArray<FineHostLogEntry> {
  const structured = parseFilteredHostLogEntries(rawLogs, filter, maxEntries);
  if (structured.length > 0) {
    return structured;
  }

  const lines = rawLogs
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0);
  const normalizedFilter = filter.trim().toLowerCase();
  const filtered = normalizedFilter
    ? lines.filter((line) => line.toLowerCase().includes(normalizedFilter))
    : lines;
  const cap = Math.max(1, Math.min(maxEntries, 50));
  return filtered
    .slice(-cap)
    .toReversed()
    .map((line) => {
      const upper = line.toUpperCase();
      const level =
        upper.includes("ERROR") || upper.includes("EXCEPTION") || upper.includes("TRACEBACK")
          ? "ERROR"
          : upper.includes("WARN")
            ? "WARN"
            : "INFO";
      return {
        timestamp: "",
        level,
        summary: line.slice(0, 240),
        stackTrace: line.slice(0, 4_000),
      };
    });
}

function parseLoadedDockerImage(output: string): string | null {
  const match = /Loaded image:\s*([^\s]+)/i.exec(output);
  return match?.[1]?.trim() ?? null;
}

export class FineDockerService extends Context.Service<
  FineDockerService,
  {
    readonly parseComposeFile: (
      composeFilePath: string,
    ) => Effect.Effect<FineHostParseComposeResult, FineDockerServiceError>;
    readonly getStackStatus: (
      env: FineHostEnvironment,
    ) => Effect.Effect<FineDockerStackStatusResult, FineDockerServiceError>;
    readonly deployStack: (
      env: FineHostEnvironment,
      options?: { readonly includeSharedInfra?: boolean | undefined },
    ) => Effect.Effect<FineDockerStackActionResult, FineDockerServiceError>;
    readonly stopStack: (
      env: FineHostEnvironment,
    ) => Effect.Effect<FineDockerStackActionResult, FineDockerServiceError>;
    readonly upgradeProductJars: (
      env: FineHostEnvironment,
      input: FineDockerUpgradeJarsInput,
    ) => Effect.Effect<FineDockerUpgradeJarsResult, FineDockerServiceError>;
    readonly upgradeDora: (
      env: FineHostEnvironment,
      input: FineDockerUpgradeDoraInput,
      auth: { readonly username: string; readonly password: string },
      installPluginZip: (zipPath: string) => Effect.Effect<DoraPluginInstallResult, never>,
    ) => Effect.Effect<FineDockerUpgradeDoraResult, FineDockerServiceError>;
    readonly readDockerLogs: (
      env: FineHostEnvironment,
      options: {
        readonly source: FineHostLogSource;
        readonly maxEntries: number;
        readonly packageFilter: string;
      },
    ) => Effect.Effect<FineHostLogsResult, FineDockerServiceError>;
  }
>()("t3/finecode/FineDockerService") {}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const http = yield* HttpClient.HttpClient;

  const runDocker = Effect.fn("FineDockerService.runDocker")(function* (
    args: ReadonlyArray<string>,
    options?: {
      readonly cwd?: string | undefined;
      readonly timeoutSeconds?: number | undefined;
      readonly maxOutputBytes?: number | undefined;
    },
  ) {
    return yield* processRunner.run({
      command: "docker",
      args,
      ...(options?.cwd ? { cwd: options.cwd } : {}),
      timeout: Duration.seconds(options?.timeoutSeconds ?? 120),
      outputMode: "truncate",
      maxOutputBytes: options?.maxOutputBytes ?? 256_000,
    });
  });

  const probeHttpHealthy = Effect.fn("FineDockerService.probeHttpHealthy")(function* (
    url: string,
    timeoutSeconds = 5,
  ): Effect.fn.Return<boolean> {
    const trimmed = url.trim();
    if (!trimmed) return false;
    const response = yield* http
      .execute(HttpClientRequest.get(trimmed))
      .pipe(Effect.timeout(Duration.seconds(timeoutSeconds)), Effect.option);
    if (Option.isNone(response)) return false;
    return response.value.status >= 200 && response.value.status < 500;
  });

  const probeHttpWithRetries = Effect.fn("FineDockerService.probeHttpWithRetries")(function* (
    url: string,
    attempts: number,
  ): Effect.fn.Return<boolean> {
    for (let i = 0; i < attempts; i += 1) {
      if (yield* probeHttpHealthy(url, 4)) return true;
      if (i < attempts - 1) {
        yield* Effect.sleep(Duration.seconds(2));
      }
    }
    return false;
  });

  const ensureSharedInfraReady = Effect.fn("FineDockerService.ensureSharedInfraReady")(function* (
    sharedInfraComposePath: string,
    steps: string[],
  ): Effect.fn.Return<{ readonly ok: boolean; readonly errorMessage: string | null }> {
    const trimmed = sharedInfraComposePath.trim();
    if (!trimmed) return { ok: true, errorMessage: null };
    const exists = yield* fs.exists(trimmed).pipe(Effect.orElseSucceed(() => false));
    if (!exists) {
      return {
        ok: false,
        errorMessage: `共享基础设施 Compose 文件不存在：${trimmed}`,
      };
    }

    const upRes = yield* runDocker(["compose", "-f", trimmed, "up", "-d", "postgres"], {
      cwd: path.dirname(trimmed),
      timeoutSeconds: 90,
    }).pipe(Effect.option);
    if (Option.isNone(upRes) || upRes.value.code !== 0) {
      const detail = Option.isSome(upRes)
        ? `${upRes.value.stderr}\n${upRes.value.stdout}`.trim().slice(-400)
        : "无法执行 docker compose";
      return {
        ok: false,
        errorMessage: `启动共享 PostgreSQL 失败：${detail}`,
      };
    }
    steps.push(`已确保共享数据库就绪 (${path.basename(path.dirname(trimmed))})`);

    for (let i = 0; i < 10; i += 1) {
      const readyRes = yield* runDocker(
        [
          "compose",
          "-f",
          trimmed,
          "exec",
          "-T",
          "postgres",
          "pg_isready",
          "-U",
          "postgres",
          "-d",
          "postgres",
        ],
        { cwd: path.dirname(trimmed), timeoutSeconds: 10 },
      ).pipe(Effect.option);
      if (Option.isSome(readyRes) && readyRes.value.code === 0) {
        steps.push("共享 PostgreSQL 健康检查通过 (pg_isready)");
        return { ok: true, errorMessage: null };
      }
      if (i < 9) {
        yield* Effect.sleep(Duration.seconds(1));
      }
    }

    steps.push("共享 PostgreSQL 已启动（pg_isready 未在 10s 内返回就绪，将继续启动业务栈）");
    return { ok: true, errorMessage: null };
  });

  const parseComposeFile = Effect.fn("FineDockerService.parseComposeFile")(function* (
    composeFilePath: string,
  ): Effect.fn.Return<FineHostParseComposeResult, FineDockerServiceError> {
    const resolvedPath = path.resolve(composeFilePath.trim());
    const exists = yield* fs.exists(resolvedPath).pipe(Effect.orElseSucceed(() => false));
    if (!exists) {
      return yield* new FineDockerValidationError({
        field: "composeFilePath",
        detail: `未找到 Compose 文件：${resolvedPath}`,
      });
    }

    const rawText = yield* fs
      .readFileString(resolvedPath)
      .pipe(
        Effect.mapError(
          (cause) => new FineDockerOperationError({ operation: "parse_compose", cause }),
        ),
      );

    const parsed = yield* Effect.try({
      try: () => parseComposeDocument(rawText, resolvedPath),
      catch: (err) =>
        new FineDockerValidationError({
          field: "composeFilePath",
          detail: err instanceof Error ? err.message : String(err),
        }),
    });

    let sharedInfraComposePath = parsed.result.docker.sharedInfraComposePath;
    if (parsed.candidateSharedInfraPath) {
      const sharedExists = yield* fs
        .exists(parsed.candidateSharedInfraPath)
        .pipe(Effect.orElseSucceed(() => false));
      if (sharedExists) {
        sharedInfraComposePath = parsed.candidateSharedInfraPath;
      }
    }

    return {
      ...parsed.result,
      docker: {
        ...parsed.result.docker,
        sharedInfraComposePath,
      },
    };
  });

  const getStackStatus = Effect.fn("FineDockerService.getStackStatus")(function* (
    env: FineHostEnvironment,
  ): Effect.fn.Return<FineDockerStackStatusResult, FineDockerServiceError> {
    return yield* Effect.gen(function* () {
      const composePath = env.docker.composeFilePath.trim();
      const composeFileExists = composePath
        ? yield* fs.exists(composePath).pipe(Effect.orElseSucceed(() => false))
        : false;

      const infoRes = yield* runDocker(["info", "--format", "{{.ServerVersion}}"], {
        timeoutSeconds: 8,
      }).pipe(Effect.option);
      const dockerAvailable =
        Option.isSome(infoRes) && infoRes.value.code === 0 && !infoRes.value.timedOut;

      let services = [] as ReturnType<typeof parseDockerComposePsOutput>;
      if (dockerAvailable && composeFileExists) {
        const psRes = yield* runDocker(
          [...buildComposeBaseArgs(env), "ps", "--all", "--format", "json"],
          {
            cwd: path.dirname(composePath),
            timeoutSeconds: 15,
          },
        ).pipe(Effect.option);
        if (Option.isSome(psRes) && psRes.value.code === 0) {
          services = parseDockerComposePsOutput(psRes.value.stdout);
        }
      }

      const decisionBase = normalizeDecisionBaseUrl(env.serverUrl);
      const finebiHealthy = decisionBase
        ? yield* probeHttpHealthy(`${decisionBase}/login`, 4)
        : false;
      const aiHealthy = env.docker.aiHealthUrl.trim()
        ? yield* probeHttpHealthy(env.docker.aiHealthUrl, 4)
        : null;
      const parserHealthy = env.docker.parserHealthUrl.trim()
        ? yield* probeHttpHealthy(env.docker.parserHealthUrl, 4)
        : null;

      const runningCount = services.filter((s) => s.state.toLowerCase() === "running").length;
      const summaryParts: string[] = [];
      if (!dockerAvailable) {
        summaryParts.push("Docker 守护进程未运行或不可访问");
      } else if (!composeFileExists) {
        summaryParts.push("未找到 Compose 编排文件");
      } else {
        summaryParts.push(`${runningCount}/${services.length} 容器运行中`);
      }
      if (decisionBase) {
        summaryParts.push(finebiHealthy ? "FineBI 在线" : "FineBI 离线");
      }
      if (aiHealthy !== null) {
        summaryParts.push(aiHealthy ? "FineAI 在线" : "FineAI 离线");
      }
      if (parserHealthy !== null) {
        summaryParts.push(parserHealthy ? "Parser 在线" : "Parser 离线");
      }

      return {
        environmentId: env.id,
        environmentName: env.name,
        dockerAvailable,
        composeFileExists,
        services: [...services],
        finebiHealthy,
        aiHealthy,
        parserHealthy,
        summary: summaryParts.join(" · "),
      };
    }).pipe(
      Effect.mapError(
        (cause) => new FineDockerOperationError({ operation: "stack_status", cause }),
      ),
    );
  });

  const deployStack = Effect.fn("FineDockerService.deployStack")(function* (
    env: FineHostEnvironment,
    options?: { readonly includeSharedInfra?: boolean | undefined },
  ): Effect.fn.Return<FineDockerStackActionResult, FineDockerServiceError> {
    const composePath = env.docker.composeFilePath.trim();
    if (!composePath) {
      return yield* new FineDockerValidationError({
        field: "composeFilePath",
        detail: "该环境尚未配置 Docker Compose 文件路径。",
      });
    }

    const steps: string[] = [];
    const composeExists = yield* fs.exists(composePath).pipe(Effect.orElseSucceed(() => false));
    if (!composeExists) {
      const status = yield* getStackStatus(env);
      return {
        ok: false,
        action: "deploy",
        steps,
        status,
        errorMessage: `Compose 文件不存在：${composePath}`,
      };
    }

    if (options?.includeSharedInfra !== false && env.docker.sharedInfraComposePath.trim()) {
      const infraResult = yield* ensureSharedInfraReady(env.docker.sharedInfraComposePath, steps);
      if (!infraResult.ok) {
        const status = yield* getStackStatus(env);
        return {
          ok: false,
          action: "deploy",
          steps,
          status,
          errorMessage: infraResult.errorMessage,
        };
      }
    }

    const upRes = yield* runDocker([...buildComposeBaseArgs(env), "up", "-d", "--pull", "never"], {
      cwd: path.dirname(composePath),
      timeoutSeconds: 180,
    }).pipe(
      Effect.mapError(
        (cause) => new FineDockerOperationError({ operation: "deploy_stack", cause }),
      ),
    );

    if (upRes.code !== 0 || upRes.timedOut) {
      const detail = `${upRes.stderr}\n${upRes.stdout}`.trim().slice(-600);
      steps.push(`docker compose up 失败 (exit ${String(upRes.code)})`);
      const status = yield* getStackStatus(env);
      return {
        ok: false,
        action: "deploy",
        steps,
        status,
        errorMessage:
          detail || "Docker Compose 启动失败，请检查镜像是否已在本地存在以及端口是否冲突。",
      };
    }

    steps.push(
      `已执行 docker compose up -d --pull never (${env.docker.composeProjectName || env.name})`,
    );
    yield* Effect.sleep(Duration.seconds(2));
    const status = yield* getStackStatus(env);
    steps.push(status.summary);

    return {
      ok: true,
      action: "deploy",
      steps,
      status,
      errorMessage: null,
    };
  });

  const stopStack = Effect.fn("FineDockerService.stopStack")(function* (
    env: FineHostEnvironment,
  ): Effect.fn.Return<FineDockerStackActionResult, FineDockerServiceError> {
    const composePath = env.docker.composeFilePath.trim();
    if (!composePath) {
      return yield* new FineDockerValidationError({
        field: "composeFilePath",
        detail: "该环境尚未配置 Docker Compose 文件路径。",
      });
    }

    const steps: string[] = [];
    // Never run `down -v` and never stop shared infrastructure (e.g. local-postgres).
    const stopRes = yield* runDocker([...buildComposeBaseArgs(env), "stop"], {
      cwd: path.dirname(composePath),
      timeoutSeconds: 90,
    }).pipe(
      Effect.mapError((cause) => new FineDockerOperationError({ operation: "stop_stack", cause })),
    );

    if (stopRes.code !== 0 || stopRes.timedOut) {
      const detail = `${stopRes.stderr}\n${stopRes.stdout}`.trim().slice(-500);
      const status = yield* getStackStatus(env);
      return {
        ok: false,
        action: "stop",
        steps: [...steps, "停止容器栈失败"],
        status,
        errorMessage: detail || `docker compose stop 失败 (exit ${String(stopRes.code)})`,
      };
    }

    steps.push("已安全停止业务容器栈（保留数据卷与共享数据库）");
    const status = yield* getStackStatus(env);
    return {
      ok: true,
      action: "stop",
      steps,
      status,
      errorMessage: null,
    };
  });

  const upgradeProductJars = Effect.fn("FineDockerService.upgradeProductJars")(function* (
    env: FineHostEnvironment,
    input: FineDockerUpgradeJarsInput,
  ): Effect.fn.Return<FineDockerUpgradeJarsResult, FineDockerServiceError> {
    const composePath = env.docker.composeFilePath.trim();
    if (!composePath) {
      return yield* new FineDockerValidationError({
        field: "composeFilePath",
        detail: "该环境尚未配置 Docker Compose 文件路径。",
      });
    }
    const webrootTarget = env.docker.webrootVolumeName.trim();
    if (!webrootTarget) {
      return yield* new FineDockerValidationError({
        field: "webrootVolumeName",
        detail: "未配置 FineBI webroot 卷名称或宿主机挂载路径。",
      });
    }

    const sourceDir = path.resolve(input.sourceJarDir.trim());
    const sourceExists = yield* fs.exists(sourceDir).pipe(Effect.orElseSucceed(() => false));
    if (!sourceExists) {
      return {
        ok: false,
        versionBi: null,
        jarCount: 0,
        backupDir: null,
        sha256Verified: false,
        steps: [],
        errorMessage: `JAR 源目录不存在：${sourceDir}`,
      };
    }

    return yield* Effect.gen(function* () {
      const steps: string[] = [];
      const entries = yield* fs.readDirectory(sourceDir);
      const jarNames = entries
        .filter((name) => /^fine-.*\.jar$/i.test(name))
        .toSorted((a, b) => a.localeCompare(b));

      if (jarNames.length === 0) {
        return {
          ok: false,
          versionBi: null,
          jarCount: 0,
          backupDir: null,
          sha256Verified: false,
          steps,
          errorMessage: `目录 ${sourceDir} 中未找到任何 fine-*.jar 产品包。`,
        };
      }

      const sourceHashes = new Map<string, string>();
      for (const name of jarNames) {
        const bytes = yield* fs.readFile(path.join(sourceDir, name));
        const digest = yield* sha256Hex(bytes);
        sourceHashes.set(name, digest);
      }

      const versionFilePath = path.join(sourceDir, "version-bi.txt");
      const versionBi = (yield* fs.exists(versionFilePath).pipe(Effect.orElseSucceed(() => false)))
        ? (yield* fs.readFileString(versionFilePath).pipe(Effect.orElseSucceed(() => ""))).trim() ||
          null
        : null;
      steps.push(
        `审计源目录完成：共 ${jarNames.length} 个 fine-*.jar${versionBi ? `（version-bi: ${versionBi}）` : ""}`,
      );

      let helperImage = env.docker.finebiImage.trim();
      if (!helperImage && env.docker.finebiContainerName.trim()) {
        const inspectRes = yield* runDocker(
          ["inspect", "--format", "{{.Config.Image}}", env.docker.finebiContainerName.trim()],
          { timeoutSeconds: 15 },
        ).pipe(Effect.option);
        if (Option.isSome(inspectRes) && inspectRes.value.code === 0) {
          helperImage = inspectRes.value.stdout.trim();
        }
      }
      if (!helperImage) {
        return {
          ok: false,
          versionBi,
          jarCount: jarNames.length,
          backupDir: null,
          sha256Verified: false,
          steps,
          errorMessage: "未配置 FineBI 运行镜像（finebiImage），无法挂载数据卷执行离线替换。",
        };
      }

      const composeDir = path.dirname(composePath);
      const now = yield* DateTime.now;
      const backupDir = path.join(composeDir, "backups", `jars-${formatBackupTimestamp(now)}`);
      yield* fs.makeDirectory(backupDir, { recursive: true });

      const finebiService = env.docker.finebiServiceName.trim() || "finebi";
      const stopRes = yield* runDocker([...buildComposeBaseArgs(env), "stop", finebiService], {
        cwd: composeDir,
        timeoutSeconds: 90,
      });
      if (stopRes.code !== 0) {
        return {
          ok: false,
          versionBi,
          jarCount: jarNames.length,
          backupDir,
          sha256Verified: false,
          steps: [...steps, `停止 ${finebiService} 失败`],
          errorMessage:
            `${stopRes.stderr}\n${stopRes.stdout}`.trim().slice(-400) || "停止 FineBI 容器失败",
        };
      }
      steps.push(`已停止 ${finebiService} 容器（不中断其他服务）`);

      // Never store backups inside WEB-INF/lib; backup to host directory outside webroot.
      const removeOldStep =
        input.allowExtra === true ? ":" : "rm -f /webroot/WEB-INF/lib/fine-*.jar";
      const containerScript = [
        "set -eu",
        "mkdir -p /webroot/WEB-INF/lib",
        "if ls /webroot/WEB-INF/lib/fine-*.jar >/dev/null 2>&1; then cp -a /webroot/WEB-INF/lib/fine-*.jar /backup/; fi",
        "if [ -f /webroot/WEB-INF/lib/version-bi.txt ]; then cp -a /webroot/WEB-INF/lib/version-bi.txt /backup/; fi",
        removeOldStep,
        "cp -a /src/fine-*.jar /webroot/WEB-INF/lib/",
        "if [ -f /src/version-bi.txt ]; then cp -a /src/version-bi.txt /webroot/WEB-INF/lib/; fi",
        "cd /webroot/WEB-INF/lib && sha256sum fine-*.jar",
      ].join("; ");

      const swapRes = yield* runDocker(
        [
          "run",
          "--rm",
          "--pull",
          "never",
          "--network",
          "none",
          "-v",
          `${webrootTarget}:/webroot`,
          "-v",
          `${sourceDir}:/src:ro`,
          "-v",
          `${backupDir}:/backup`,
          helperImage,
          "sh",
          "-c",
          containerScript,
        ],
        { cwd: composeDir, timeoutSeconds: 180, maxOutputBytes: 256_000 },
      );

      if (swapRes.code !== 0 || swapRes.timedOut) {
        return {
          ok: false,
          versionBi,
          jarCount: jarNames.length,
          backupDir,
          sha256Verified: false,
          steps: [...steps, "容器卷内 JAR 备份与替换执行失败"],
          errorMessage:
            `${swapRes.stderr}\n${swapRes.stdout}`.trim().slice(-500) || "JAR 替换脚本执行失败",
        };
      }
      steps.push(`旧 JAR 已备份至 ${backupDir}，新包已写入 webroot/WEB-INF/lib`);

      const targetHashes = new Map<string, string>();
      for (const line of swapRes.stdout.split(/\r?\n/)) {
        const match = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line.trim());
        if (match) {
          targetHashes.set(path.basename(match[2]!.trim()), match[1]!.toLowerCase());
        }
      }

      const mismatches: string[] = [];
      for (const [name, expectedHash] of sourceHashes.entries()) {
        const actual = targetHashes.get(name);
        if (actual !== expectedHash) {
          mismatches.push(name);
        }
      }
      const extraJars =
        input.allowExtra === true
          ? []
          : [...targetHashes.keys()].filter((name) => !sourceHashes.has(name));

      const sha256Verified = mismatches.length === 0 && extraJars.length === 0;
      if (!sha256Verified) {
        return {
          ok: false,
          versionBi,
          jarCount: jarNames.length,
          backupDir,
          sha256Verified: false,
          steps: [
            ...steps,
            `SHA-256 校验未通过（不匹配 ${mismatches.length} 项，多余 ${extraJars.length} 项）`,
          ],
          errorMessage: `SHA-256 校验失败：${[...mismatches, ...extraJars].slice(0, 6).join(", ")}`,
        };
      }
      steps.push(`SHA-256 校验 100% 一致（${jarNames.length}/${jarNames.length}）`);

      if (input.restartAfter !== false) {
        const startRes = yield* runDocker(
          [...buildComposeBaseArgs(env), "up", "-d", "--pull", "never", finebiService],
          { cwd: composeDir, timeoutSeconds: 120 },
        );
        if (startRes.code !== 0) {
          return {
            ok: false,
            versionBi,
            jarCount: jarNames.length,
            backupDir,
            sha256Verified: true,
            steps: [...steps, `重启 ${finebiService} 失败`],
            errorMessage: `${startRes.stderr}\n${startRes.stdout}`.trim().slice(-400),
          };
        }
        steps.push(`已重新启动 ${finebiService} 容器`);
      }

      return {
        ok: true,
        versionBi,
        jarCount: jarNames.length,
        backupDir,
        sha256Verified: true,
        steps,
        errorMessage: null,
      };
    }).pipe(
      Effect.mapError(
        (cause) => new FineDockerOperationError({ operation: "upgrade_jars", cause }),
      ),
    );
  });

  const upgradeDora = Effect.fn("FineDockerService.upgradeDora")(function* (
    env: FineHostEnvironment,
    input: FineDockerUpgradeDoraInput,
    auth: { readonly username: string; readonly password: string },
    installPluginZip: (zipPath: string) => Effect.Effect<DoraPluginInstallResult, never>,
  ): Effect.fn.Return<FineDockerUpgradeDoraResult, FineDockerServiceError> {
    const composePath = env.docker.composeFilePath.trim();
    if (!composePath) {
      return yield* new FineDockerValidationError({
        field: "composeFilePath",
        detail: "该环境尚未配置 Docker Compose 文件路径。",
      });
    }

    let nextAiImage = input.aiImage?.trim() || "";
    let nextParserImage = input.parserImage?.trim() || "";
    const aiArchive = input.aiArchivePath?.trim() || "";
    const parserArchive = input.parserArchivePath?.trim() || "";
    const pluginZip = input.dataAgentPluginZipPath?.trim() || "";

    if (!nextAiImage && !nextParserImage && !aiArchive && !parserArchive && !pluginZip) {
      return yield* new FineDockerValidationError({
        field: "aiImage",
        detail:
          "请至少提供一项升级目标（FineAI 镜像/归档、Parser 镜像/归档 或 数据助手插件 .zip）。",
      });
    }

    return yield* Effect.gen(function* () {
      const steps: string[] = [];
      const composeDir = path.dirname(composePath);

      if (aiArchive) {
        const loadRes = yield* runDocker(["load", "-i", aiArchive], { timeoutSeconds: 300 });
        if (loadRes.code !== 0) {
          return {
            ok: false,
            backupComposePath: null,
            aiImage: nextAiImage || null,
            parserImage: nextParserImage || null,
            pluginVersion: null,
            fineAiVersion: null,
            versionMatched: null,
            steps,
            errorMessage: `导入 FineAI 镜像包失败：${loadRes.stderr || loadRes.stdout}`.slice(
              0,
              400,
            ),
          };
        }
        const loaded = parseLoadedDockerImage(`${loadRes.stdout}\n${loadRes.stderr}`);
        if (!nextAiImage && loaded) nextAiImage = loaded;
        steps.push(`已导入 FineAI 镜像归档${loaded ? ` (${loaded})` : ""}`);
      }

      if (parserArchive) {
        const loadRes = yield* runDocker(["load", "-i", parserArchive], { timeoutSeconds: 300 });
        if (loadRes.code !== 0) {
          return {
            ok: false,
            backupComposePath: null,
            aiImage: nextAiImage || null,
            parserImage: nextParserImage || null,
            pluginVersion: null,
            fineAiVersion: null,
            versionMatched: null,
            steps,
            errorMessage: `导入 Parser 镜像包失败：${loadRes.stderr || loadRes.stdout}`.slice(
              0,
              400,
            ),
          };
        }
        const loaded = parseLoadedDockerImage(`${loadRes.stdout}\n${loadRes.stderr}`);
        if (!nextParserImage && loaded) nextParserImage = loaded;
        steps.push(`已导入 Parser 镜像归档${loaded ? ` (${loaded})` : ""}`);
      }

      for (const [label, imageTag] of [
        ["FineAI", nextAiImage],
        ["Parser", nextParserImage],
      ] as const) {
        if (!imageTag) continue;
        const inspectRes = yield* runDocker(["image", "inspect", imageTag], { timeoutSeconds: 15 });
        if (inspectRes.code !== 0) {
          return {
            ok: false,
            backupComposePath: null,
            aiImage: nextAiImage || null,
            parserImage: nextParserImage || null,
            pluginVersion: null,
            fineAiVersion: null,
            versionMatched: null,
            steps,
            errorMessage: `本地未找到 ${label} 目标镜像：${imageTag}（请先 docker load 或检查 tag）`,
          };
        }
        steps.push(`已确认本地存在 ${label} 镜像：${imageTag}`);
      }

      let backupComposePath: string | null = null;
      const servicesToRestart: string[] = [];

      if (nextAiImage || nextParserImage) {
        const rawCompose = yield* fs.readFileString(composePath);
        const backupDir = path.join(composeDir, "backups");
        yield* fs.makeDirectory(backupDir, { recursive: true });
        const now = yield* DateTime.now;
        backupComposePath = path.join(backupDir, `compose-${formatBackupTimestamp(now)}.yaml`);
        yield* fs.writeFileString(backupComposePath, rawCompose);
        steps.push(`已备份 Compose 文件至 ${backupComposePath}`);

        const updated = yield* Effect.try({
          try: () =>
            updateComposeImages(rawCompose, {
              aiServiceName: env.docker.aiServiceName.trim() || "ai",
              aiImage: nextAiImage || undefined,
              parserServiceName: env.docker.parserServiceName.trim() || "parser",
              parserImage: nextParserImage || undefined,
            }),
          catch: (err) =>
            new FineDockerValidationError({
              field: "composeFilePath",
              detail: err instanceof Error ? err.message : String(err),
            }),
        });

        yield* fs.writeFileString(composePath, updated.content);
        const validateRes = yield* runDocker([...buildComposeBaseArgs(env), "config", "--quiet"], {
          cwd: composeDir,
          timeoutSeconds: 20,
        });
        if (validateRes.code !== 0) {
          yield* fs.writeFileString(composePath, rawCompose);
          return {
            ok: false,
            backupComposePath,
            aiImage: nextAiImage || null,
            parserImage: nextParserImage || null,
            pluginVersion: null,
            fineAiVersion: null,
            versionMatched: null,
            steps: [...steps, "更新后的 Compose 校验失败，已自动回滚原文件"],
            errorMessage: `${validateRes.stderr}\n${validateRes.stdout}`.trim().slice(-400),
          };
        }
        servicesToRestart.push(...updated.updatedServices);
        steps.push(`已更新 Compose 镜像配置并通过语法校验 (${updated.updatedServices.join(", ")})`);

        if (env.docker.sharedInfraComposePath.trim()) {
          const infraResult = yield* ensureSharedInfraReady(
            env.docker.sharedInfraComposePath,
            steps,
          );
          if (!infraResult.ok) {
            return {
              ok: false,
              backupComposePath,
              aiImage: nextAiImage || null,
              parserImage: nextParserImage || null,
              pluginVersion: null,
              fineAiVersion: null,
              versionMatched: null,
              steps,
              errorMessage: infraResult.errorMessage,
            };
          }
        }

        const upRes = yield* runDocker(
          [...buildComposeBaseArgs(env), "up", "-d", "--pull", "never", ...servicesToRestart],
          { cwd: composeDir, timeoutSeconds: 180 },
        );
        if (upRes.code !== 0) {
          return {
            ok: false,
            backupComposePath,
            aiImage: nextAiImage || null,
            parserImage: nextParserImage || null,
            pluginVersion: null,
            fineAiVersion: null,
            versionMatched: null,
            steps: [...steps, "重建 Dora 容器失败"],
            errorMessage: `${upRes.stderr}\n${upRes.stdout}`.trim().slice(-500),
          };
        }
        steps.push(`已重建并启动容器 (${servicesToRestart.join(", ")})`);
      }

      if (pluginZip) {
        const pluginResult = yield* installPluginZip(pluginZip);
        steps.push(...pluginResult.steps);
        if (!pluginResult.ok) {
          return {
            ok: false,
            backupComposePath,
            aiImage: nextAiImage || null,
            parserImage: nextParserImage || null,
            pluginVersion: null,
            fineAiVersion: null,
            versionMatched: null,
            steps,
            errorMessage: pluginResult.errorMessage ?? "数据助手插件热更新失败",
          };
        }
      }

      if (env.docker.aiHealthUrl.trim()) {
        const aiOk = yield* probeHttpWithRetries(env.docker.aiHealthUrl, 6);
        steps.push(
          aiOk
            ? `FineAI 健康检查通过 (${env.docker.aiHealthUrl})`
            : `FineAI 暂未就绪 (${env.docker.aiHealthUrl})`,
        );
      }
      if (env.docker.parserHealthUrl.trim()) {
        const parserOk = yield* probeHttpWithRetries(env.docker.parserHealthUrl, 6);
        steps.push(
          parserOk
            ? `Parser 健康检查通过 (${env.docker.parserHealthUrl})`
            : `Parser 暂未就绪 (${env.docker.parserHealthUrl})`,
        );
      }

      let pluginVersion: string | null = null;
      let fineAiVersion: string | null = null;
      let versionMatched: boolean | null = null;

      const decisionBase = normalizeDecisionBaseUrl(env.serverUrl);
      if (
        input.verifyCallback !== false &&
        decisionBase &&
        auth.username.trim() &&
        auth.password.length > 0
      ) {
        const loginParams = new URLSearchParams({
          fine_username: auth.username.trim(),
          fine_password: auth.password,
          validity: "-2",
        });
        const loginRespOpt = yield* http
          .execute(
            HttpClientRequest.get(`${decisionBase}/login/cross/domain?${loginParams.toString()}`),
          )
          .pipe(Effect.timeout(Duration.seconds(10)), Effect.option);

        if (Option.isSome(loginRespOpt)) {
          const cookieEntries = Object.values(loginRespOpt.value.cookies.cookies);
          const authToken = cookieEntries.find((c) => c.name === "fine_auth_token")?.value ?? "";
          const cookieHeader = cookieEntries.map((c) => `${c.name}=${c.valueEncoded}`).join("; ");
          const authHeaders: Record<string, string> = {
            ...(cookieHeader ? { Cookie: cookieHeader } : {}),
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          };

          const callbackAddress =
            env.docker.doraCallbackAddress.trim() ||
            `http://${env.docker.finebiServiceName.trim() || "finebi"}:8080/webroot/decision`;

          const cbRespOpt = yield* http
            .execute(
              HttpClientRequest.post(`${decisionBase}/dora/config/finebi/address/test`).pipe(
                HttpClientRequest.setHeaders(authHeaders),
                HttpClientRequest.bodyJsonUnsafe({ address: callbackAddress }),
              ),
            )
            .pipe(Effect.timeout(Duration.seconds(15)), Effect.option);

          if (Option.isSome(cbRespOpt)) {
            const cbJson = yield* cbRespOpt.value.json.pipe(
              Effect.flatMap(Schema.decodeUnknownEffect(DoraAddressTestResponseSchema)),
              Effect.orElseSucceed((): typeof DoraAddressTestResponseSchema.Type => ({})),
            );
            pluginVersion = cbJson.data?.plugin_version ?? null;
            fineAiVersion = cbJson.data?.fine_ai_version ?? null;
            versionMatched = cbJson.data?.version_matched ?? null;
            steps.push(
              `Dora 回调连通验证完成（callback=${callbackAddress}, plugin=${pluginVersion ?? "-"}, fine_ai=${fineAiVersion ?? "-"}, matched=${String(versionMatched ?? "-")}）`,
            );
          } else {
            steps.push("Dora 回调验证请求超时或不可达（请确认 FineBI 内数据助手插件已启用）");
          }
        }
      }

      return {
        ok: true,
        backupComposePath,
        aiImage: nextAiImage || env.docker.aiImage || null,
        parserImage: nextParserImage || env.docker.parserImage || null,
        pluginVersion,
        fineAiVersion,
        versionMatched,
        steps,
        errorMessage: null,
      };
    }).pipe(
      Effect.mapError(
        (cause) => new FineDockerOperationError({ operation: "upgrade_dora", cause }),
      ),
    );
  });

  const readDockerLogs = Effect.fn("FineDockerService.readDockerLogs")(function* (
    env: FineHostEnvironment,
    options: {
      readonly source: FineHostLogSource;
      readonly maxEntries: number;
      readonly packageFilter: string;
    },
  ): Effect.fn.Return<FineHostLogsResult, FineDockerServiceError> {
    return yield* Effect.gen(function* () {
      const containerForSource = (): string => {
        switch (options.source) {
          case "ai":
            return env.docker.aiContainerName.trim();
          case "parser":
            return env.docker.parserContainerName.trim();
          case "finebi":
          case "app":
            return env.docker.finebiContainerName.trim();
        }
      };

      const containerName = containerForSource();
      if (!containerName) {
        return {
          logPath: null,
          source: options.source,
          packageFilter: options.packageFilter,
          entries: [],
        };
      }

      if (options.source === "app") {
        const containerWebroot =
          env.docker.containerWebrootPath.trim() || "/usr/local/tomcat/webapps/webroot";
        const logsDir = `${containerWebroot.replace(/\/+$/, "")}/logs`;
        const configuredFile = (yield* Config.String("FINECODE_HOST_LOG_FILENAME").pipe(
          Config.withDefault(""),
          Effect.orElseSucceed(() => ""),
        )).trim();
        const logFile = configuredFile ? `${logsDir}/${configuredFile}` : `${logsDir}/app.log`;
        const tailCmd = configuredFile
          ? ["exec", containerName, "tail", "-n", "1500", logFile]
          : [
              "exec",
              containerName,
              "sh",
              "-lc",
              `f="${logFile}"; if [ ! -f "$f" ]; then f=$(ls -t "${logsDir}"/*.log 2>/dev/null | head -n 1); fi; [ -n "$f" ] && tail -n 1500 "$f"`,
            ];
        const tailRes = yield* runDocker(tailCmd, {
          timeoutSeconds: 15,
          maxOutputBytes: 512 * 1024,
        }).pipe(Effect.option);

        if (Option.isNone(tailRes) || tailRes.value.code !== 0) {
          return {
            logPath: `docker://${containerName}:${logFile}`,
            source: "app" as const,
            packageFilter: options.packageFilter,
            entries: [],
          };
        }

        const entries = parseFilteredHostLogEntries(
          tailRes.value.stdout,
          options.packageFilter,
          options.maxEntries,
        );
        return {
          logPath: `docker://${containerName}:${logFile}`,
          source: "app" as const,
          packageFilter: options.packageFilter,
          entries: [...entries],
        };
      }

      const logsRes = yield* runDocker(["logs", "--tail", "300", containerName], {
        timeoutSeconds: 15,
        maxOutputBytes: 512 * 1024,
      }).pipe(Effect.option);

      if (Option.isNone(logsRes) || logsRes.value.code !== 0) {
        return {
          logPath: `docker://${containerName}/stdout`,
          source: options.source,
          packageFilter: options.packageFilter,
          entries: [],
        };
      }

      const combined = `${logsRes.value.stdout}\n${logsRes.value.stderr}`.trim();
      const entries = parseContainerLogLines(combined, options.packageFilter, options.maxEntries);
      return {
        logPath: `docker://${containerName}/stdout`,
        source: options.source,
        packageFilter: options.packageFilter,
        entries: [...entries],
      };
    }).pipe(
      Effect.mapError((cause) => new FineDockerOperationError({ operation: "read_logs", cause })),
    );
  });

  return FineDockerService.of({
    parseComposeFile,
    getStackStatus,
    deployStack,
    stopStack,
    upgradeProductJars,
    upgradeDora,
    readDockerLogs,
  });
});

export const layer = Layer.effect(FineDockerService, make);
