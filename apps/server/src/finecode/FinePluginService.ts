import {
  CommandId,
  FineDockerConfig,
  type FineDockerStackActionInput,
  type FineDockerStackActionResult,
  type FineDockerStackStatusInput,
  type FineDockerStackStatusResult,
  type FineDockerUpgradeDoraInput,
  type FineDockerUpgradeDoraResult,
  type FineDockerUpgradeJarsInput,
  type FineDockerUpgradeJarsResult,
  type FineHostEnvironment,
  type FineHostEnvironmentDeleteInput,
  type FineHostEnvironmentListResult,
  type FineHostEnvironmentSetDefaultInput,
  type FineHostEnvironmentUpsertInput,
  type FineHostLogsInput,
  type FineHostLogsResult,
  FineHostMode,
  type FineHostParseComposeInput,
  type FineHostParseComposeResult,
  type FineHostProbeInput,
  type FineHostProbeResult,
  type FineHostProfile,
  type FineHostProfileUpdateInput,
  type FineHostThreadSelectInput,
  type FinePluginBootstrapInput,
  type FinePluginBootstrapResult,
  type FinePluginDeployInput,
  type FinePluginDeployResult,
  type FinePluginManifestSummary,
  type FinePluginScaffoldInput,
  type FinePluginScaffoldResult,
  type FinePluginVerifyBuildInput,
  type FinePluginVerifyBuildResult,
  type FineProjectBuildConfigResult,
  type FineProjectBuildConfigUpdateInput,
  type FineProjectStatusInput,
  type FineProjectStatusResult,
  type FineToolchainCheckItem,
  type FineToolchainDoctorResult,
  ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { HttpClient, HttpClientRequest } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { DEFAULT_FINE_DOCKER_CONFIG } from "./dockerComposeParser.ts";
import * as FineDockerService from "./FineDockerService.ts";
import * as FineHarnessService from "./FineHarnessService.ts";
import {
  parseFilteredHostLogEntries,
  parsePluginXml,
  renderDefaultT3Json,
  renderScaffoldFiles,
  renderVerifyPluginMjs,
  runInProcessPluginChecks,
} from "./pluginTemplates.ts";

const MAX_LOG_TAIL_BYTES = 512 * 1024;

const StoredHostProfileV1Schema = Schema.Struct({
  mode: Schema.Literals(["local", "remote"]),
  serverUrl: Schema.String,
  localWebrootPath: Schema.String,
  testDashboardPath: Schema.String,
  username: Schema.String,
  logPackageFilter: Schema.String,
});

const StoredHostProfilesV1MapSchema = Schema.Record(Schema.String, StoredHostProfileV1Schema);
const decodeHostProfilesV1Map = Schema.decodeUnknownEffect(
  Schema.fromJsonString(StoredHostProfilesV1MapSchema),
);

const StoredHostEnvironmentSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  mode: FineHostMode,
  serverUrl: Schema.String,
  localWebrootPath: Schema.String,
  testDashboardPath: Schema.String,
  username: Schema.String,
  logPackageFilter: Schema.String,
  docker: FineDockerConfig,
});
type StoredHostEnvironment = typeof StoredHostEnvironmentSchema.Type;

const StoredProjectHostConfigSchema = Schema.Struct({
  defaultEnvironmentId: Schema.NullOr(Schema.String),
  environments: Schema.Array(StoredHostEnvironmentSchema),
  buildCommand: Schema.optionalKey(Schema.String),
});
type StoredProjectHostConfig = typeof StoredProjectHostConfigSchema.Type;

const StoredHostStoreV2Schema = Schema.Struct({
  version: Schema.Literal(2),
  projects: Schema.Record(Schema.String, StoredProjectHostConfigSchema),
  threadSelections: Schema.Record(Schema.String, Schema.String),
});
type StoredHostStoreV2 = typeof StoredHostStoreV2Schema.Type;

const decodeHostStoreV2 = Schema.decodeUnknownEffect(
  Schema.fromJsonString(StoredHostStoreV2Schema),
);
const encodeHostStoreV2 = Schema.encodeEffect(Schema.fromJsonString(StoredHostStoreV2Schema));

const DEFAULT_FALLBACK_PROFILE: FineHostProfile = {
  mode: "docker",
  serverUrl: "http://localhost:8080/webroot/decision",
  localWebrootPath: "",
  testDashboardPath: "",
  username: "admin",
  hasPassword: false,
  logPackageFilter: "",
};

export class FinePluginValidationError extends Schema.TaggedError<FinePluginValidationError>()(
  "FinePluginValidationError",
  {
    field: Schema.String,
    reason: Schema.Literals([
      "project_not_found",
      "folder_already_exists",
      "invalid_module_name",
      "missing_host_url",
      "environment_not_found",
      "not_docker_environment",
      "invalid_docker_input",
    ]),
    detail: Schema.optionalKey(Schema.String),
  },
) {
  override get message(): string {
    if (this.detail) return this.detail;
    switch (this.reason) {
      case "project_not_found":
        return `Project '${this.field}' was not found.`;
      case "folder_already_exists":
        return `Target plugin folder '${this.field}' already exists.`;
      case "invalid_module_name":
        return `Invalid plugin module or package identifier '${this.field}'.`;
      case "missing_host_url":
        return `FineBI host URL is required for '${this.field}'.`;
      case "environment_not_found":
        return `Debug environment '${this.field}' was not found for this project.`;
      case "not_docker_environment":
        return `Environment '${this.field}' is not configured in Docker Compose mode.`;
      case "invalid_docker_input":
        return `Invalid Docker configuration for '${this.field}'.`;
    }
  }
}

export class FinePluginOperationError extends Schema.TaggedError<FinePluginOperationError>()(
  "FinePluginOperationError",
  {
    operation: Schema.Literals([
      "doctor",
      "inspect",
      "scaffold",
      "bootstrap",
      "host_profile",
      "probe",
      "verify_build",
      "deploy",
      "logs",
      "docker",
    ]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `FineCode plugin operation '${this.operation}' failed.`;
  }
}

export type FinePluginServiceError = FinePluginValidationError | FinePluginOperationError;

function normalizeDecisionBaseUrl(rawUrl: string): {
  readonly decisionBase: string;
  readonly previewBase: string;
} {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  const decisionIdx = trimmed.indexOf("/webroot/decision");
  if (decisionIdx >= 0) {
    const base = trimmed.slice(0, decisionIdx + "/webroot/decision".length);
    return { decisionBase: base, previewBase: base };
  }
  const altIdx = trimmed.indexOf("/decision");
  if (altIdx >= 0) {
    const base = trimmed.slice(0, altIdx + "/decision".length);
    return { decisionBase: base, previewBase: base };
  }
  const base = `${trimmed}/webroot/decision`;
  return { decisionBase: base, previewBase: base };
}

const PluginInstallationListSchema = Schema.Struct({
  data: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        id: Schema.optionalKey(Schema.String),
        version: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
});

const AttachUploadResponseSchema = Schema.Struct({
  attach_id: Schema.optionalKey(Schema.String),
});

const PluginDiskInstallResponseSchema = Schema.Struct({
  data: Schema.optionalKey(Schema.Unknown),
  errorMsg: Schema.optionalKey(Schema.String),
});

function mapDockerError(error: FineDockerService.FineDockerServiceError): FinePluginServiceError {
  if (error._tag === "FineDockerValidationError") {
    return new FinePluginValidationError({
      field: error.field,
      reason: "invalid_docker_input",
      detail: error.detail,
    });
  }
  return new FinePluginOperationError({ operation: "docker", cause: error });
}

export class FinePluginService extends Context.Service<
  FinePluginService,
  {
    readonly toolchainDoctor: Effect.Effect<FineToolchainDoctorResult, FinePluginServiceError>;
    readonly inspectWorkspace: (
      workspaceRoot: string,
    ) => Effect.Effect<FinePluginManifestSummary, FinePluginServiceError>;
    readonly getProjectStatus: (
      input: FineProjectStatusInput,
    ) => Effect.Effect<FineProjectStatusResult, FinePluginServiceError>;
    readonly updateProjectBuildConfig: (
      input: FineProjectBuildConfigUpdateInput,
    ) => Effect.Effect<FineProjectBuildConfigResult, FinePluginServiceError>;
    readonly scaffoldPlugin: (
      input: FinePluginScaffoldInput,
    ) => Effect.Effect<FinePluginScaffoldResult, FinePluginServiceError>;
    readonly bootstrapProject: (
      input: FinePluginBootstrapInput,
    ) => Effect.Effect<FinePluginBootstrapResult, FinePluginServiceError>;
    readonly updateHostProfile: (
      input: FineHostProfileUpdateInput,
    ) => Effect.Effect<FineHostProfile, FinePluginServiceError>;
    readonly upsertHostEnvironment: (
      input: FineHostEnvironmentUpsertInput,
    ) => Effect.Effect<FineHostEnvironmentListResult, FinePluginServiceError>;
    readonly deleteHostEnvironment: (
      input: FineHostEnvironmentDeleteInput,
    ) => Effect.Effect<FineHostEnvironmentListResult, FinePluginServiceError>;
    readonly setDefaultHostEnvironment: (
      input: FineHostEnvironmentSetDefaultInput,
    ) => Effect.Effect<FineHostEnvironmentListResult, FinePluginServiceError>;
    readonly selectThreadHostEnvironment: (
      input: FineHostThreadSelectInput,
    ) => Effect.Effect<FineHostEnvironmentListResult, FinePluginServiceError>;
    readonly parseComposeFile: (
      input: FineHostParseComposeInput,
    ) => Effect.Effect<FineHostParseComposeResult, FinePluginServiceError>;
    readonly dockerStackStatus: (
      input: FineDockerStackStatusInput,
    ) => Effect.Effect<FineDockerStackStatusResult, FinePluginServiceError>;
    readonly dockerDeployStack: (
      input: FineDockerStackActionInput,
    ) => Effect.Effect<FineDockerStackActionResult, FinePluginServiceError>;
    readonly dockerStopStack: (
      input: FineDockerStackActionInput,
    ) => Effect.Effect<FineDockerStackActionResult, FinePluginServiceError>;
    readonly dockerUpgradeJars: (
      input: FineDockerUpgradeJarsInput,
    ) => Effect.Effect<FineDockerUpgradeJarsResult, FinePluginServiceError>;
    readonly dockerUpgradeDora: (
      input: FineDockerUpgradeDoraInput,
    ) => Effect.Effect<FineDockerUpgradeDoraResult, FinePluginServiceError>;
    readonly probeHost: (
      input: FineHostProbeInput,
    ) => Effect.Effect<FineHostProbeResult, FinePluginServiceError>;
    readonly verifyAndBuild: (
      input: FinePluginVerifyBuildInput,
    ) => Effect.Effect<FinePluginVerifyBuildResult, FinePluginServiceError>;
    readonly deployPlugin: (
      input: FinePluginDeployInput,
    ) => Effect.Effect<FinePluginDeployResult, FinePluginServiceError>;
    readonly readHostLogs: (
      input: FineHostLogsInput,
    ) => Effect.Effect<FineHostLogsResult, FinePluginServiceError>;
  }
>()("t3/finecode/FinePluginService") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const projects = yield* ProjectService.ProjectService;
  const harness = yield* FineHarnessService.FineHarnessService;
  const dockerService = yield* FineDockerService.FineDockerService;
  const random = yield* SecureRandom.SecureRandom;
  const http = yield* HttpClient.HttpClient;

  const hostProfilesPath = path.join(config.stateDir, "finecode-hosts.json");
  const hostSecretsDir = path.join(config.secretsDir, "finecode-hosts");

  const legacySecretPathForProject = (projectId: ProjectId) =>
    path.join(hostSecretsDir, `${encodeURIComponent(projectId)}.secret`);

  const secretPathForEnvironment = (projectId: ProjectId, environmentId: string) =>
    path.join(
      hostSecretsDir,
      `${encodeURIComponent(projectId)}__${encodeURIComponent(environmentId)}.secret`,
    );

  const emptyStore = (): {
    version: 2;
    projects: Record<string, StoredProjectHostConfig>;
    threadSelections: Record<string, string>;
  } => ({
    version: 2,
    projects: {},
    threadSelections: {},
  });

  const readHostStore = Effect.fn("FinePluginService.readHostStore")(function* () {
    const raw = yield* fs
      .readFileString(hostProfilesPath)
      .pipe(Effect.orElseSucceed(() => undefined));
    if (raw === undefined) return emptyStore();

    const v2Opt = yield* decodeHostStoreV2(raw).pipe(Effect.option);
    if (Option.isSome(v2Opt)) {
      return {
        version: 2 as const,
        projects: { ...v2Opt.value.projects } as Record<string, StoredProjectHostConfig>,
        threadSelections: { ...v2Opt.value.threadSelections } as Record<string, string>,
      };
    }

    const v1Opt = yield* decodeHostProfilesV1Map(raw).pipe(Effect.option);
    if (Option.isSome(v1Opt)) {
      const migratedProjects: Record<string, StoredProjectHostConfig> = {};
      for (const [projectId, profile] of Object.entries(v1Opt.value)) {
        migratedProjects[projectId] = {
          defaultEnvironmentId: "default",
          environments: [
            {
              id: "default",
              name: profile.mode === "local" ? "默认本地环境" : "默认远程环境",
              mode: profile.mode,
              serverUrl: profile.serverUrl,
              localWebrootPath: profile.localWebrootPath,
              testDashboardPath: profile.testDashboardPath,
              username: profile.username,
              logPackageFilter: profile.logPackageFilter,
              docker: { ...DEFAULT_FINE_DOCKER_CONFIG },
            },
          ],
        };
      }
      return {
        version: 2 as const,
        projects: migratedProjects,
        threadSelections: {} as Record<string, string>,
      };
    }

    return emptyStore();
  });

  const writeHostStore = Effect.fn("FinePluginService.writeHostStore")(function* (
    store: StoredHostStoreV2,
  ) {
    yield* fs.makeDirectory(config.stateDir, { recursive: true });
    const encoded = yield* encodeHostStoreV2(store);
    yield* fs.writeFileString(hostProfilesPath, encoded);
  });

  const readEnvironmentPassword = Effect.fn("FinePluginService.readEnvironmentPassword")(function* (
    projectId: ProjectId,
    environmentId: string,
  ) {
    const envSecret = yield* fs
      .readFileString(secretPathForEnvironment(projectId, environmentId))
      .pipe(Effect.orElseSucceed(() => ""));
    if (envSecret.length > 0) return envSecret;
    if (environmentId === "default") {
      return yield* fs
        .readFileString(legacySecretPathForProject(projectId))
        .pipe(Effect.orElseSucceed(() => ""));
    }
    return "";
  });

  const hydrateEnvironment = Effect.fn("FinePluginService.hydrateEnvironment")(function* (
    projectId: ProjectId,
    stored: StoredHostEnvironment,
    manifest?: FinePluginManifestSummary | undefined,
  ): Effect.fn.Return<FineHostEnvironment> {
    const password = yield* readEnvironmentPassword(projectId, stored.id);
    const inferredFilter =
      stored.logPackageFilter.trim() || manifest?.javaPackagePrefix || manifest?.pluginId || "";
    return {
      id: stored.id,
      name: stored.name,
      mode: stored.mode,
      serverUrl: stored.serverUrl,
      localWebrootPath: stored.localWebrootPath,
      testDashboardPath: stored.testDashboardPath,
      username: stored.username,
      hasPassword: password.length > 0,
      logPackageFilter: inferredFilter,
      docker: stored.docker,
    };
  });

  const resolveProjectEnvironments = Effect.fn("FinePluginService.resolveProjectEnvironments")(
    function* (
      projectId: ProjectId,
      options?: {
        readonly environmentId?: string | undefined;
        readonly threadId?: ThreadId | undefined;
        readonly manifest?: FinePluginManifestSummary | undefined;
      },
    ): Effect.fn.Return<
      {
        readonly environments: ReadonlyArray<FineHostEnvironment>;
        readonly defaultEnvironmentId: string | null;
        readonly activeEnvironmentId: string | null;
        readonly activeEnvironment: FineHostEnvironment | null;
        readonly hostProfile: FineHostProfile;
      },
      FinePluginServiceError
    > {
      return yield* Effect.gen(function* () {
        const store = yield* readHostStore();
        const projectConfig = store.projects[projectId];
        const storedEnvs = projectConfig?.environments ?? [];
        const environments = yield* Effect.forEach(storedEnvs, (item) =>
          hydrateEnvironment(projectId, item, options?.manifest),
        );

        const findById = (id: string | null | undefined) =>
          id ? (environments.find((env) => env.id === id) ?? null) : null;

        const defaultEnv = findById(projectConfig?.defaultEnvironmentId) ?? environments[0] ?? null;
        const threadSelectedId = options?.threadId
          ? store.threadSelections[options.threadId]
          : undefined;
        const activeEnvironment =
          findById(options?.environmentId) ?? findById(threadSelectedId) ?? defaultEnv;

        const inferredFilter =
          options?.manifest?.javaPackagePrefix ?? options?.manifest?.pluginId ?? "";

        const hostProfile: FineHostProfile = activeEnvironment
          ? {
              mode: activeEnvironment.mode,
              serverUrl: activeEnvironment.serverUrl,
              localWebrootPath: activeEnvironment.localWebrootPath,
              testDashboardPath: activeEnvironment.testDashboardPath,
              username: activeEnvironment.username,
              hasPassword: activeEnvironment.hasPassword,
              logPackageFilter: activeEnvironment.logPackageFilter,
            }
          : {
              ...DEFAULT_FALLBACK_PROFILE,
              logPackageFilter: inferredFilter,
            };

        return {
          environments,
          defaultEnvironmentId: defaultEnv?.id ?? null,
          activeEnvironmentId: activeEnvironment?.id ?? null,
          activeEnvironment,
          hostProfile,
        };
      }).pipe(
        Effect.mapError(
          (cause) => new FinePluginOperationError({ operation: "host_profile", cause }),
        ),
      );
    },
  );

  const requireDockerEnvironment = Effect.fn("FinePluginService.requireDockerEnvironment")(
    function* (
      projectId: ProjectId,
      options?: {
        readonly environmentId?: string | undefined;
        readonly threadId?: ThreadId | undefined;
      },
    ): Effect.fn.Return<FineHostEnvironment, FinePluginServiceError> {
      const resolved = yield* resolveProjectEnvironments(projectId, options);
      const env = resolved.activeEnvironment;
      if (!env) {
        return yield* new FinePluginValidationError({
          field: options?.environmentId ?? projectId,
          reason: "environment_not_found",
          detail: "该项目尚未配置任何调试环境，请先在「设置 → 项目」中添加 Docker 环境。",
        });
      }
      if (env.mode !== "docker") {
        return yield* new FinePluginValidationError({
          field: env.name,
          reason: "not_docker_environment",
          detail: `当前选中的环境「${env.name}」不是 Docker Compose 模式。`,
        });
      }
      return env;
    },
  );

  const resolveProjectWorkspace = Effect.fn("FinePluginService.resolveProjectWorkspace")(function* (
    projectId: ProjectId,
    cwdOverride?: string | undefined,
  ): Effect.fn.Return<string, FinePluginServiceError> {
    const projectOpt = yield* projects
      .getById(projectId)
      .pipe(
        Effect.mapError((cause) => new FinePluginOperationError({ operation: "inspect", cause })),
      );
    if (Option.isNone(projectOpt)) {
      return yield* new FinePluginValidationError({
        field: projectId,
        reason: "project_not_found",
      });
    }
    const candidate = cwdOverride?.trim();
    if (candidate && candidate.length > 0) {
      const exists = yield* fs.exists(candidate).pipe(Effect.orElseSucceed(() => false));
      if (exists) return candidate;
    }
    return projectOpt.value.workspaceRoot;
  });

  const findPluginXmlPath = Effect.fn("FinePluginService.findPluginXmlPath")(function* (
    rootDir: string,
  ): Effect.fn.Return<string | null> {
    const direct = path.join(rootDir, "plugin.xml");
    if (yield* fs.exists(direct).pipe(Effect.orElseSucceed(() => false))) {
      return direct;
    }
    const level1 = yield* fs
      .readDirectory(rootDir)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    for (const entry of [...level1].sort()) {
      if (entry.startsWith(".") || entry === "node_modules" || entry === "build") continue;
      const subDir = path.join(rootDir, entry);
      const subXml = path.join(subDir, "plugin.xml");
      if (yield* fs.exists(subXml).pipe(Effect.orElseSucceed(() => false))) {
        return subXml;
      }
      const level2 = yield* fs
        .readDirectory(subDir)
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      for (const nested of [...level2].sort()) {
        if (nested.startsWith(".") || nested === "node_modules" || nested === "build") continue;
        const nestedXml = path.join(subDir, nested, "plugin.xml");
        if (yield* fs.exists(nestedXml).pipe(Effect.orElseSucceed(() => false))) {
          return nestedXml;
        }
      }
    }
    return null;
  });

  const inspectWorkspace = Effect.fn("FinePluginService.inspectWorkspace")(function* (
    workspaceRoot: string,
  ): Effect.fn.Return<FinePluginManifestSummary, FinePluginServiceError> {
    return yield* Effect.gen(function* () {
      const xmlAbsPath = yield* findPluginXmlPath(workspaceRoot);
      const hasT3Json = yield* fs
        .exists(path.join(workspaceRoot, "t3.json"))
        .pipe(Effect.orElseSucceed(() => false));
      const hasFineCodeChecks = yield* fs
        .exists(path.join(workspaceRoot, ".finecode", "checks", "verify-plugin.mjs"))
        .pipe(Effect.orElseSucceed(() => false));

      const pluginBaseDir = xmlAbsPath ? path.dirname(xmlAbsPath) : workspaceRoot;
      const entries = yield* fs
        .readDirectory(pluginBaseDir)
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      const frontendDirs: string[] = [];
      for (const entry of entries) {
        if (entry === "web-code" || entry.endsWith("-webui") || entry === "webui") {
          const pkgExists = yield* fs
            .exists(path.join(pluginBaseDir, entry, "package.json"))
            .pipe(Effect.orElseSucceed(() => false));
          if (pkgExists) frontendDirs.push(entry);
        }
      }

      if (!xmlAbsPath) {
        return {
          isPluginProject: false,
          pluginXmlPath: null,
          pluginId: null,
          name: null,
          version: null,
          envVersion: null,
          javaPackagePrefix: null,
          extensionPoints: [],
          frontendDirs,
          hasT3Json,
          hasFineCodeChecks,
        };
      }

      const xmlContent = yield* fs.readFileString(xmlAbsPath);
      const parsed = parsePluginXml(xmlContent);
      return {
        isPluginProject: true,
        pluginXmlPath: path.relative(workspaceRoot, xmlAbsPath) || "plugin.xml",
        pluginId: parsed.pluginId,
        name: parsed.name,
        version: parsed.version,
        envVersion: parsed.envVersion,
        javaPackagePrefix: parsed.javaPackagePrefix,
        extensionPoints: [...parsed.extensionPoints],
        frontendDirs,
        hasT3Json,
        hasFineCodeChecks,
      };
    }).pipe(
      Effect.mapError((cause) => new FinePluginOperationError({ operation: "inspect", cause })),
    );
  });

  const getProjectStatus = Effect.fn("FinePluginService.getProjectStatus")(function* (
    input: FineProjectStatusInput,
  ): Effect.fn.Return<FineProjectStatusResult, FinePluginServiceError> {
    const workspaceRoot = yield* resolveProjectWorkspace(input.projectId, input.cwd);
    const manifest = yield* inspectWorkspace(workspaceRoot);
    if (manifest.isPluginProject) {
      yield* harness.mountWorkspace(workspaceRoot).pipe(Effect.ignore);
    }
    const envState = yield* resolveProjectEnvironments(input.projectId, {
      environmentId: input.environmentId,
      threadId: input.threadId,
      manifest,
    });
    const store = yield* readHostStore().pipe(
      Effect.mapError((cause) => new FinePluginOperationError({ operation: "inspect", cause })),
    );
    const harnessStatus = yield* harness.getStatus.pipe(
      Effect.mapError((cause) => new FinePluginOperationError({ operation: "inspect", cause })),
    );
    return {
      manifest,
      hostProfile: envState.hostProfile,
      environments: [...envState.environments],
      defaultEnvironmentId: envState.defaultEnvironmentId,
      activeEnvironmentId: envState.activeEnvironmentId,
      buildCommand: store.projects[input.projectId]?.buildCommand ?? "",
      harness: harnessStatus,
    };
  });

  const updateProjectBuildConfig = Effect.fn("FinePluginService.updateProjectBuildConfig")(
    function* (
      input: FineProjectBuildConfigUpdateInput,
    ): Effect.fn.Return<FineProjectBuildConfigResult, FinePluginServiceError> {
      const normalized = input.buildCommand.trim();
      yield* Effect.gen(function* () {
        const store = yield* readHostStore();
        const existingProject = store.projects[input.projectId] ?? {
          defaultEnvironmentId: null,
          environments: [],
        };
        store.projects[input.projectId] = {
          ...existingProject,
          buildCommand: normalized,
        };
        yield* writeHostStore(store);
      }).pipe(
        Effect.mapError(
          (cause) => new FinePluginOperationError({ operation: "host_profile", cause }),
        ),
      );
      return { buildCommand: normalized };
    },
  );

  const toolchainDoctor = Effect.fn("FinePluginService.toolchainDoctor")(
    function* (): Effect.fn.Return<FineToolchainDoctorResult, FinePluginServiceError> {
      return yield* Effect.gen(function* () {
        const probeTool = (
          name: string,
          command: string,
          args: ReadonlyArray<string>,
          hint: string,
        ) =>
          processRunner
            .run({
              command,
              args,
              timeout: Duration.seconds(8),
              outputMode: "truncate",
              maxOutputBytes: 4_096,
            })
            .pipe(
              Effect.map((out): FineToolchainCheckItem => {
                const combined = `${out.stdout}\n${out.stderr}`.trim();
                const firstLine = combined.split(/\r?\n/)[0]?.trim() ?? null;
                const ok = out.code === 0 && !out.timedOut;
                return {
                  name,
                  available: ok,
                  version: ok ? firstLine : null,
                  hint: ok ? null : hint,
                };
              }),
              Effect.orElseSucceed((): FineToolchainCheckItem => ({
                name,
                available: false,
                version: null,
                hint,
              })),
            );

        const items = yield* Effect.all([
          probeTool("Java (JDK)", "java", ["-version"], "请安装 JDK 8 / 11 / 17 并配置 JAVA_HOME"),
          probeTool(
            "Gradle",
            "gradle",
            ["--version"],
            "未检测到全局 Gradle（若插件工程自带 ./gradlew 可忽略）",
          ),
          probeTool("Git", "git", ["--version"], "请安装 Git 以支持项目初始化与 Worktree 并行开发"),
          probeTool("pnpm", "pnpm", ["--version"], "开发含前端 web-code 的 BI 插件建议安装 pnpm"),
          probeTool(
            "Docker",
            "docker",
            ["--version"],
            "配置和一键部署 FineBI / Dora Docker 调试环境需要安装 Docker Desktop 或 OrbStack",
          ),
        ]);

        const homeDir = yield* HostProcess.HomeDirectory;
        const devWork = path.join(homeDir, "Developer", "work");
        const devRoot = path.join(homeDir, "Developer");
        const defaultProjectsRoot = (yield* fs
          .exists(devWork)
          .pipe(Effect.orElseSucceed(() => false)))
          ? devWork
          : (yield* fs.exists(devRoot).pipe(Effect.orElseSucceed(() => false)))
            ? devRoot
            : homeDir;

        return {
          items,
          defaultProjectsRoot,
        };
      }).pipe(
        Effect.mapError((cause) => new FinePluginOperationError({ operation: "doctor", cause })),
      );
    },
  );

  const scaffoldPlugin = Effect.fn("FinePluginService.scaffoldPlugin")(function* (
    input: FinePluginScaffoldInput,
  ): Effect.fn.Return<FinePluginScaffoldResult, FinePluginServiceError> {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(input.moduleName)) {
      return yield* new FinePluginValidationError({
        field: input.moduleName,
        reason: "invalid_module_name",
      });
    }
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z_][a-zA-Z0-9_]*)+$/.test(input.javaPackage)) {
      return yield* new FinePluginValidationError({
        field: input.javaPackage,
        reason: "invalid_module_name",
      });
    }

    const homeDir = yield* HostProcess.HomeDirectory;
    const fallbackParent = path.join(homeDir, "Developer", "work");
    const baseParent =
      input.parentDirectory && input.parentDirectory.length > 0
        ? input.parentDirectory
        : (yield* fs.exists(fallbackParent).pipe(Effect.orElseSucceed(() => false)))
          ? fallbackParent
          : homeDir;
    const workspaceRoot = path.resolve(baseParent, input.moduleName);

    const alreadyExists = yield* fs.exists(workspaceRoot).pipe(Effect.orElseSucceed(() => false));
    if (alreadyExists) {
      return yield* new FinePluginValidationError({
        field: workspaceRoot,
        reason: "folder_already_exists",
      });
    }

    const files = renderScaffoldFiles(input);
    const createdFiles: string[] = [];

    yield* Effect.gen(function* () {
      yield* fs.makeDirectory(workspaceRoot, { recursive: true });
      for (const file of files) {
        const target = path.join(workspaceRoot, file.relativePath);
        yield* fs.makeDirectory(path.dirname(target), { recursive: true });
        yield* fs.writeFileString(target, file.content);
        if (file.relativePath.endsWith(".mjs")) {
          yield* fs.chmod(target, 0o755).pipe(Effect.ignore);
        }
        createdFiles.push(file.relativePath);
      }

      yield* processRunner
        .run({
          command: "git",
          args: ["init"],
          cwd: workspaceRoot,
          timeout: Duration.seconds(15),
          outputMode: "truncate",
          maxOutputBytes: 16_384,
        })
        .pipe(Effect.ignore);

      yield* harness.mountWorkspace(workspaceRoot).pipe(Effect.ignore);
    }).pipe(
      Effect.mapError((cause) => new FinePluginOperationError({ operation: "scaffold", cause })),
    );

    const rawProjectId = yield* random.uuidV4();
    const rawCommandId = yield* random.uuidV4();
    const projectId = ProjectId.make(rawProjectId);
    const commandId = CommandId.make(rawCommandId);

    yield* projects
      .create({
        commandId,
        projectId,
        title: input.displayName,
        workspaceRoot,
        defaultModelSelection: null,
      })
      .pipe(
        Effect.mapError((cause) => new FinePluginOperationError({ operation: "scaffold", cause })),
      );

    return {
      projectId,
      workspaceRoot,
      pluginId: input.pluginId,
      createdFiles,
    };
  });

  const bootstrapProject = Effect.fn("FinePluginService.bootstrapProject")(function* (
    input: FinePluginBootstrapInput,
  ): Effect.fn.Return<FinePluginBootstrapResult, FinePluginServiceError> {
    const workspaceRoot = yield* resolveProjectWorkspace(input.projectId, input.cwd);
    const currentManifest = yield* inspectWorkspace(workspaceRoot);
    const writtenFiles: string[] = [];

    yield* Effect.gen(function* () {
      const checkFile = path.join(workspaceRoot, ".finecode", "checks", "verify-plugin.mjs");
      if (!(yield* fs.exists(checkFile))) {
        yield* fs.makeDirectory(path.dirname(checkFile), { recursive: true });
        yield* fs.writeFileString(checkFile, renderVerifyPluginMjs());
        yield* fs.chmod(checkFile, 0o755).pipe(Effect.ignore);
        writtenFiles.push(".finecode/checks/verify-plugin.mjs");
      }

      const t3JsonPath = path.join(workspaceRoot, "t3.json");
      if (!(yield* fs.exists(t3JsonPath))) {
        const moduleLabel = currentManifest.name ?? path.basename(workspaceRoot);
        yield* fs.writeFileString(t3JsonPath, renderDefaultT3Json(moduleLabel));
        writtenFiles.push("t3.json");
      }

      const agentsMdPath = path.join(workspaceRoot, "AGENTS.md");
      if (!(yield* fs.exists(agentsMdPath))) {
        const title = currentManifest.name ?? path.basename(workspaceRoot);
        const pluginId = currentManifest.pluginId ?? "unknown";
        const content = `# ${title}

- **插件 ID**：\`${pluginId}\`
- **Java 包前缀**：\`${currentManifest.javaPackagePrefix ?? "com.fr.plugin"}\`

## 项目研发约定

1. 涉及底座扩展点、数据存储或 FineUI 组件时，先调用 \`fine_search_knowledge\` 确认接口契约。
2. 禁止 \`System.out\` / \`printStackTrace\`，统一使用 \`FineLoggerFactory.getLogger()\`。
3. 提交或结算前运行 \`node .finecode/checks/verify-plugin.mjs\` 并结合宿主联调面板验证加载无异常。
`;
        yield* fs.writeFileString(agentsMdPath, content);
        writtenFiles.push("AGENTS.md");
      }

      yield* harness.mountWorkspace(workspaceRoot).pipe(Effect.ignore);
    }).pipe(
      Effect.mapError((cause) => new FinePluginOperationError({ operation: "bootstrap", cause })),
    );

    const updatedManifest = yield* inspectWorkspace(workspaceRoot);
    return {
      writtenFiles,
      manifest: updatedManifest,
    };
  });

  const upsertHostEnvironment = Effect.fn("FinePluginService.upsertHostEnvironment")(function* (
    input: FineHostEnvironmentUpsertInput,
  ): Effect.fn.Return<FineHostEnvironmentListResult, FinePluginServiceError> {
    const envId = input.id?.trim() || (yield* random.uuidV4());

    yield* Effect.gen(function* () {
      const store = yield* readHostStore();
      const existingProject = store.projects[input.projectId] ?? {
        defaultEnvironmentId: null,
        environments: [],
      };
      const nextEntry: StoredHostEnvironment = {
        id: envId,
        name: input.name,
        mode: input.mode,
        serverUrl: input.serverUrl,
        localWebrootPath: input.localWebrootPath,
        testDashboardPath: input.testDashboardPath,
        username: input.username,
        logPackageFilter: input.logPackageFilter,
        docker: input.docker,
      };
      const existingIndex = existingProject.environments.findIndex((item) => item.id === envId);
      const nextEnvs =
        existingIndex >= 0
          ? existingProject.environments.map((item, idx) =>
              idx === existingIndex ? nextEntry : item,
            )
          : [...existingProject.environments, nextEntry];

      const nextDefaultId =
        input.setAsDefault === true || !existingProject.defaultEnvironmentId
          ? envId
          : existingProject.defaultEnvironmentId;

      store.projects[input.projectId] = {
        ...existingProject,
        defaultEnvironmentId: nextDefaultId,
        environments: nextEnvs,
      };
      yield* writeHostStore(store);

      const secretFile = secretPathForEnvironment(input.projectId, envId);
      if (input.clearPassword === true) {
        yield* fs.remove(secretFile, { force: true });
        if (envId === "default") {
          yield* fs.remove(legacySecretPathForProject(input.projectId), { force: true });
        }
      } else if (input.password !== undefined && input.password.length > 0) {
        yield* fs.makeDirectory(hostSecretsDir, { recursive: true });
        yield* fs.writeFileString(secretFile, input.password);
        yield* fs.chmod(secretFile, 0o600).pipe(Effect.ignore);
      }
    }).pipe(
      Effect.mapError(
        (cause) => new FinePluginOperationError({ operation: "host_profile", cause }),
      ),
    );

    const resolved = yield* resolveProjectEnvironments(input.projectId, { environmentId: envId });
    return {
      environments: [...resolved.environments],
      defaultEnvironmentId: resolved.defaultEnvironmentId,
      activeEnvironmentId: resolved.activeEnvironmentId,
    };
  });

  const deleteHostEnvironment = Effect.fn("FinePluginService.deleteHostEnvironment")(function* (
    input: FineHostEnvironmentDeleteInput,
  ): Effect.fn.Return<FineHostEnvironmentListResult, FinePluginServiceError> {
    yield* Effect.gen(function* () {
      const store = yield* readHostStore();
      const existingProject = store.projects[input.projectId];
      if (!existingProject) return;

      const nextEnvs = existingProject.environments.filter(
        (item) => item.id !== input.environmentId,
      );
      const nextDefaultId =
        existingProject.defaultEnvironmentId === input.environmentId
          ? (nextEnvs[0]?.id ?? null)
          : existingProject.defaultEnvironmentId;

      store.projects[input.projectId] = {
        ...existingProject,
        defaultEnvironmentId: nextDefaultId,
        environments: nextEnvs,
      };
      for (const [threadKey, selectedId] of Object.entries(store.threadSelections)) {
        if (selectedId === input.environmentId) {
          delete store.threadSelections[threadKey];
        }
      }
      yield* writeHostStore(store);

      yield* fs
        .remove(secretPathForEnvironment(input.projectId, input.environmentId), { force: true })
        .pipe(Effect.ignore);
    }).pipe(
      Effect.mapError(
        (cause) => new FinePluginOperationError({ operation: "host_profile", cause }),
      ),
    );

    const resolved = yield* resolveProjectEnvironments(input.projectId);
    return {
      environments: [...resolved.environments],
      defaultEnvironmentId: resolved.defaultEnvironmentId,
      activeEnvironmentId: resolved.activeEnvironmentId,
    };
  });

  const setDefaultHostEnvironment = Effect.fn("FinePluginService.setDefaultHostEnvironment")(
    function* (
      input: FineHostEnvironmentSetDefaultInput,
    ): Effect.fn.Return<FineHostEnvironmentListResult, FinePluginServiceError> {
      const store = yield* readHostStore().pipe(
        Effect.mapError(
          (cause) => new FinePluginOperationError({ operation: "host_profile", cause }),
        ),
      );
      const existingProject = store.projects[input.projectId];
      if (
        !existingProject ||
        !existingProject.environments.some((item) => item.id === input.environmentId)
      ) {
        return yield* new FinePluginValidationError({
          field: input.environmentId,
          reason: "environment_not_found",
        });
      }

      store.projects[input.projectId] = {
        ...existingProject,
        defaultEnvironmentId: input.environmentId,
      };
      yield* writeHostStore(store).pipe(
        Effect.mapError(
          (cause) => new FinePluginOperationError({ operation: "host_profile", cause }),
        ),
      );

      const resolved = yield* resolveProjectEnvironments(input.projectId);
      return {
        environments: [...resolved.environments],
        defaultEnvironmentId: resolved.defaultEnvironmentId,
        activeEnvironmentId: resolved.activeEnvironmentId,
      };
    },
  );

  const selectThreadHostEnvironment = Effect.fn("FinePluginService.selectThreadHostEnvironment")(
    function* (
      input: FineHostThreadSelectInput,
    ): Effect.fn.Return<FineHostEnvironmentListResult, FinePluginServiceError> {
      const store = yield* readHostStore().pipe(
        Effect.mapError(
          (cause) => new FinePluginOperationError({ operation: "host_profile", cause }),
        ),
      );
      const existingProject = store.projects[input.projectId];

      if (input.environmentId === null) {
        delete store.threadSelections[input.threadId];
      } else {
        const exists = existingProject?.environments.some(
          (item) => item.id === input.environmentId,
        );
        if (!exists) {
          return yield* new FinePluginValidationError({
            field: input.environmentId,
            reason: "environment_not_found",
          });
        }
        store.threadSelections[input.threadId] = input.environmentId;
      }

      yield* writeHostStore(store).pipe(
        Effect.mapError(
          (cause) => new FinePluginOperationError({ operation: "host_profile", cause }),
        ),
      );

      const resolved = yield* resolveProjectEnvironments(input.projectId, {
        threadId: input.threadId,
      });
      return {
        environments: [...resolved.environments],
        defaultEnvironmentId: resolved.defaultEnvironmentId,
        activeEnvironmentId: resolved.activeEnvironmentId,
      };
    },
  );

  const updateHostProfile = Effect.fn("FinePluginService.updateHostProfile")(function* (
    input: FineHostProfileUpdateInput,
  ): Effect.fn.Return<FineHostProfile, FinePluginServiceError> {
    const resolvedBefore = yield* resolveProjectEnvironments(input.projectId, {
      environmentId: input.environmentId,
    });
    const target = resolvedBefore.activeEnvironment;
    const envId = target?.id ?? "default";
    const envName =
      target?.name ??
      (input.mode === "docker"
        ? "默认 Docker 环境"
        : input.mode === "local"
          ? "默认本地环境"
          : "默认远程环境");

    yield* upsertHostEnvironment({
      projectId: input.projectId,
      id: envId,
      name: envName,
      mode: input.mode,
      serverUrl: input.serverUrl,
      localWebrootPath: input.localWebrootPath,
      testDashboardPath: input.testDashboardPath,
      username: input.username,
      ...(input.password !== undefined ? { password: input.password } : {}),
      ...(input.clearPassword !== undefined ? { clearPassword: input.clearPassword } : {}),
      logPackageFilter: input.logPackageFilter,
      docker: target?.docker ?? DEFAULT_FINE_DOCKER_CONFIG,
    });

    const resolvedAfter = yield* resolveProjectEnvironments(input.projectId, {
      environmentId: envId,
    });
    return resolvedAfter.hostProfile;
  });

  const parseComposeFile = Effect.fn("FinePluginService.parseComposeFile")(function* (
    input: FineHostParseComposeInput,
  ): Effect.fn.Return<FineHostParseComposeResult, FinePluginServiceError> {
    return yield* dockerService
      .parseComposeFile(input.composeFilePath)
      .pipe(Effect.mapError(mapDockerError));
  });

  const dockerStackStatus = Effect.fn("FinePluginService.dockerStackStatus")(function* (
    input: FineDockerStackStatusInput,
  ): Effect.fn.Return<FineDockerStackStatusResult, FinePluginServiceError> {
    const env = yield* requireDockerEnvironment(input.projectId, {
      environmentId: input.environmentId,
      threadId: input.threadId,
    });
    return yield* dockerService.getStackStatus(env).pipe(Effect.mapError(mapDockerError));
  });

  const dockerDeployStack = Effect.fn("FinePluginService.dockerDeployStack")(function* (
    input: FineDockerStackActionInput,
  ): Effect.fn.Return<FineDockerStackActionResult, FinePluginServiceError> {
    const env = yield* requireDockerEnvironment(input.projectId, {
      environmentId: input.environmentId,
      threadId: input.threadId,
    });
    return yield* dockerService
      .deployStack(env, { includeSharedInfra: input.includeSharedInfra })
      .pipe(Effect.mapError(mapDockerError));
  });

  const dockerStopStack = Effect.fn("FinePluginService.dockerStopStack")(function* (
    input: FineDockerStackActionInput,
  ): Effect.fn.Return<FineDockerStackActionResult, FinePluginServiceError> {
    const env = yield* requireDockerEnvironment(input.projectId, {
      environmentId: input.environmentId,
      threadId: input.threadId,
    });
    return yield* dockerService.stopStack(env).pipe(Effect.mapError(mapDockerError));
  });

  const dockerUpgradeJars = Effect.fn("FinePluginService.dockerUpgradeJars")(function* (
    input: FineDockerUpgradeJarsInput,
  ): Effect.fn.Return<FineDockerUpgradeJarsResult, FinePluginServiceError> {
    const env = yield* requireDockerEnvironment(input.projectId, {
      environmentId: input.environmentId,
      threadId: input.threadId,
    });
    return yield* dockerService
      .upgradeProductJars(env, input)
      .pipe(Effect.mapError(mapDockerError));
  });

  const installPluginZipViaHttp = Effect.fn("FinePluginService.installPluginZipViaHttp")(
    function* (params: {
      readonly decisionBase: string;
      readonly username: string;
      readonly password: string;
      readonly zipPath: string;
      readonly pluginIdHint?: string | null | undefined;
      readonly preferPutUpdate?: boolean | undefined;
    }): Effect.fn.Return<FineDockerService.DoraPluginInstallResult> {
      const steps: string[] = [];
      return yield* Effect.gen(function* () {
        const zipBytes = yield* fs.readFile(params.zipPath);
        const filename = path.basename(params.zipPath);

        const loginParams = new URLSearchParams({
          fine_username: params.username.trim(),
          fine_password: params.password,
          validity: "-2",
        });
        const loginResp = yield* http
          .execute(
            HttpClientRequest.get(
              `${params.decisionBase}/login/cross/domain?${loginParams.toString()}`,
            ),
          )
          .pipe(Effect.timeout(Duration.seconds(10)));
        const loginText = yield* loginResp.text;
        const cookieEntries = Object.values(loginResp.cookies.cookies);
        const authToken = cookieEntries.find((c) => c.name === "fine_auth_token")?.value ?? "";
        if (!loginText.trim().includes("success") && !authToken) {
          return {
            ok: false,
            steps: [...steps, `SSO 登录失败 (${params.decisionBase})`],
            errorMessage: "宿主系统管理员认证未通过，请检查账号密码与宿主地址。",
          };
        }
        steps.push("SSO 登录认证成功");

        const cookieHeader = cookieEntries.map((c) => `${c.name}=${c.valueEncoded}`).join("; ");
        const authHeaders: Record<string, string> = {
          ...(cookieHeader ? { Cookie: cookieHeader } : {}),
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        };

        let usePutInPlace = params.preferPutUpdate === true;
        if (params.pluginIdHint) {
          const listResp = yield* http
            .execute(
              HttpClientRequest.get(`${params.decisionBase}/v10/plugin/installation`).pipe(
                HttpClientRequest.setHeaders(authHeaders),
              ),
            )
            .pipe(Effect.timeout(Duration.seconds(10)));
          const listJson = yield* listResp.json.pipe(
            Effect.flatMap(Schema.decodeUnknownEffect(PluginInstallationListSchema)),
            Effect.orElseSucceed(() => ({ data: [] })),
          );

          const existing = (listJson.data ?? []).find((item) => item.id === params.pluginIdHint);
          if (existing?.id && existing.version) {
            if (params.preferPutUpdate === true) {
              usePutInPlace = true;
              steps.push(
                `检测到已安装版本 ${existing.id}_${existing.version}，将采用原地热更新 (PUT)`,
              );
            } else {
              const marker = `${existing.id}_${existing.version}`;
              const delParams = new URLSearchParams({
                pluginMarker: marker,
                forceDelete: "false",
                username: params.username.trim(),
              });
              yield* http
                .execute(
                  HttpClientRequest.delete(
                    `${params.decisionBase}/v10/plugin/installation?${delParams.toString()}`,
                  ).pipe(
                    HttpClientRequest.setHeaders(authHeaders),
                    HttpClientRequest.bodyJsonUnsafe({
                      pluginMarker: marker,
                      forceDelete: false,
                      username: params.username.trim(),
                    }),
                  ),
                )
                .pipe(Effect.timeout(Duration.seconds(15)));
              steps.push(`已卸载旧版本 ${marker}`);
            }
          } else {
            usePutInPlace = false;
          }
        }

        const uploadParams = new URLSearchParams({
          fine_auth_token: authToken,
          filename,
        });
        const formData = new FormData();
        formData.append(
          "file",
          new Blob([Uint8Array.from(zipBytes)], { type: "application/zip" }),
          filename,
        );

        const uploadResp = yield* http
          .execute(
            HttpClientRequest.post(
              `${params.decisionBase}/v10/attach/upload?${uploadParams.toString()}`,
            ).pipe(
              HttpClientRequest.setHeaders(authHeaders),
              HttpClientRequest.bodyFormData(formData),
            ),
          )
          .pipe(Effect.timeout(Duration.seconds(30)));
        const uploadJson = yield* uploadResp.json.pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(AttachUploadResponseSchema)),
          Effect.orElseSucceed((): { readonly attach_id?: string } => ({})),
        );

        if (!uploadJson.attach_id) {
          return {
            ok: false,
            steps: [...steps, "插件附件上传未返回 attach_id"],
            errorMessage: "上传插件包失败，请检查宿主权限或插件包完整性。",
          };
        }
        steps.push(`已上传插件附件 (${filename})`);

        const installParams = new URLSearchParams({
          id: uploadJson.attach_id,
          username: params.username.trim(),
          filename,
        });
        const installUrl = `${params.decisionBase}/v10/plugin/disk/installation?${installParams.toString()}`;
        const buildInstallReq = (method: "POST" | "PUT") =>
          (method === "PUT"
            ? HttpClientRequest.put(installUrl)
            : HttpClientRequest.post(installUrl)
          ).pipe(
            HttpClientRequest.setHeaders(authHeaders),
            HttpClientRequest.bodyJsonUnsafe({
              id: uploadJson.attach_id,
              username: params.username.trim(),
              filename,
            }),
          );

        let installResp = yield* http
          .execute(buildInstallReq(usePutInPlace ? "PUT" : "POST"))
          .pipe(Effect.timeout(Duration.seconds(30)));
        let installJson = yield* installResp.json.pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(PluginDiskInstallResponseSchema)),
          Effect.orElseSucceed((): { readonly data?: unknown; readonly errorMsg?: string } => ({})),
        );

        // If PUT fails because plugin wasn't previously installed, fall back to POST fresh install.
        if (usePutInPlace && installJson.data !== "success" && installResp.status >= 400) {
          installResp = yield* http
            .execute(buildInstallReq("POST"))
            .pipe(Effect.timeout(Duration.seconds(30)));
          installJson = yield* installResp.json.pipe(
            Effect.flatMap(Schema.decodeUnknownEffect(PluginDiskInstallResponseSchema)),
            Effect.orElseSucceed(
              (): { readonly data?: unknown; readonly errorMsg?: string } => ({}),
            ),
          );
        }

        if (installJson.data !== "success" && installResp.status >= 400) {
          return {
            ok: false,
            steps: [...steps, "调用 /v10/plugin/disk/installation 安装失败"],
            errorMessage: installJson.errorMsg ?? `安装响应 HTTP ${installResp.status}`,
          };
        }

        steps.push(`宿主热安装完成 (${filename})`);
        return {
          ok: true,
          steps,
          errorMessage: null,
        };
      }).pipe(
        Effect.catch((cause) =>
          Effect.succeed({
            ok: false,
            steps,
            errorMessage: cause instanceof Error ? cause.message : String(cause),
          }),
        ),
      );
    },
  );

  const dockerUpgradeDora = Effect.fn("FinePluginService.dockerUpgradeDora")(function* (
    input: FineDockerUpgradeDoraInput,
  ): Effect.fn.Return<FineDockerUpgradeDoraResult, FinePluginServiceError> {
    const env = yield* requireDockerEnvironment(input.projectId, {
      environmentId: input.environmentId,
      threadId: input.threadId,
    });
    const password = yield* readEnvironmentPassword(input.projectId, env.id).pipe(
      Effect.mapError((cause) => new FinePluginOperationError({ operation: "docker", cause })),
    );
    const { decisionBase } = env.serverUrl.trim()
      ? normalizeDecisionBaseUrl(env.serverUrl)
      : { decisionBase: "" };

    const result = yield* dockerService
      .upgradeDora(env, input, { username: env.username, password }, (zipPath) => {
        if (!decisionBase || !env.username.trim() || !password) {
          return Effect.succeed({
            ok: false,
            steps: [],
            errorMessage: "未配置 FineBI 地址或管理员账号密码，无法通过 HTTP 热更新数据助手插件。",
          });
        }
        return installPluginZipViaHttp({
          decisionBase,
          username: env.username,
          password,
          zipPath,
          preferPutUpdate: true,
        });
      })
      .pipe(Effect.mapError(mapDockerError));

    if (
      result.ok &&
      ((result.aiImage && result.aiImage !== env.docker.aiImage) ||
        (result.parserImage && result.parserImage !== env.docker.parserImage))
    ) {
      yield* upsertHostEnvironment({
        projectId: input.projectId,
        id: env.id,
        name: env.name,
        mode: env.mode,
        serverUrl: env.serverUrl,
        localWebrootPath: env.localWebrootPath,
        testDashboardPath: env.testDashboardPath,
        username: env.username,
        logPackageFilter: env.logPackageFilter,
        docker: {
          ...env.docker,
          aiImage: result.aiImage ?? env.docker.aiImage,
          parserImage: result.parserImage ?? env.docker.parserImage,
        },
      }).pipe(Effect.ignore);
    }

    return result;
  });

  const resolveLocalLogFilePath = Effect.fn("FinePluginService.resolveLocalLogFilePath")(function* (
    localWebrootPath: string,
  ): Effect.fn.Return<string | null> {
    const trimmed = localWebrootPath.trim();
    if (!trimmed) return null;
    if (trimmed.endsWith(".log")) {
      return (yield* fs.exists(trimmed).pipe(Effect.orElseSucceed(() => false))) ? trimmed : null;
    }

    const configuredFile = (yield* Config.String("FINECODE_HOST_LOG_FILENAME").pipe(
      Config.withDefault(""),
      Effect.orElseSucceed(() => ""),
    )).trim();
    const logDirs = [path.join(trimmed, "logs"), path.join(trimmed, "..", "..", "logs")];
    const preferredNames = [configuredFile, "app.log"].filter((name): name is string =>
      Boolean(name),
    );

    for (const dir of logDirs) {
      for (const name of preferredNames) {
        const candidate = path.join(dir, name);
        if (yield* fs.exists(candidate).pipe(Effect.orElseSucceed(() => false))) {
          return candidate;
        }
      }
      const entries = yield* fs.readDirectory(dir).pipe(Effect.orElseSucceed(() => [] as string[]));
      const fallback = entries.find(
        (entry) =>
          entry.endsWith(".log") &&
          !entry.startsWith("gc") &&
          !entry.startsWith("catalina") &&
          !entry.startsWith("localhost"),
      );
      if (fallback) {
        return path.join(dir, fallback);
      }
    }
    return null;
  });

  const probeHost = Effect.fn("FinePluginService.probeHost")(function* (
    input: FineHostProbeInput,
  ): Effect.fn.Return<FineHostProbeResult, FinePluginServiceError> {
    const resolved = yield* resolveProjectEnvironments(input.projectId, {
      environmentId: input.environmentId,
      threadId: input.threadId,
    });
    const profile = resolved.hostProfile;
    const activeEnv = resolved.activeEnvironment;
    const startedAt = yield* Clock.currentTimeMillis;

    return yield* Effect.gen(function* () {
      const logFile = yield* resolveLocalLogFilePath(profile.localWebrootPath);
      const localLogFileFound =
        logFile !== null ||
        (activeEnv?.mode === "docker" && activeEnv.docker.finebiContainerName.trim().length > 0);

      const probeOptionalUrl = Effect.fn("FinePluginService.probeOptionalUrl")(function* (
        url: string | undefined,
      ) {
        const clean = url?.trim() ?? "";
        if (!clean) return null;
        const resp = yield* http
          .execute(HttpClientRequest.get(clean))
          .pipe(Effect.timeout(Duration.seconds(4)), Effect.option);
        if (Option.isNone(resp)) return false;
        return resp.value.status >= 200 && resp.value.status < 500;
      });

      const aiReachable =
        activeEnv?.mode === "docker" ? yield* probeOptionalUrl(activeEnv.docker.aiHealthUrl) : null;
      const parserReachable =
        activeEnv?.mode === "docker"
          ? yield* probeOptionalUrl(activeEnv.docker.parserHealthUrl)
          : null;

      if (!profile.serverUrl.trim()) {
        const elapsed = (yield* Clock.currentTimeMillis) - startedAt;
        return {
          reachable: false,
          statusCode: null,
          latencyMs: Math.max(0, elapsed),
          localLogFileFound,
          aiReachable,
          parserReachable,
          summary: localLogFileFound ? `未配置 HTTP 地址，但已定位日志源` : "尚未配置宿主服务地址",
        };
      }

      const { decisionBase } = normalizeDecisionBaseUrl(profile.serverUrl);
      const response = yield* http
        .execute(HttpClientRequest.get(decisionBase))
        .pipe(Effect.timeout(Duration.seconds(6)), Effect.option);

      const elapsed = (yield* Clock.currentTimeMillis) - startedAt;
      const extraParts: string[] = [];
      if (aiReachable !== null) extraParts.push(aiReachable ? "FineAI 在线" : "FineAI 离线");
      if (parserReachable !== null)
        extraParts.push(parserReachable ? "Parser 在线" : "Parser 离线");
      const extraSuffix = extraParts.length > 0 ? ` · ${extraParts.join(" · ")}` : "";

      if (Option.isNone(response)) {
        return {
          reachable: false,
          statusCode: null,
          latencyMs: Math.max(0, elapsed),
          localLogFileFound,
          aiReachable,
          parserReachable,
          summary: `无法连接 ${decisionBase}${extraSuffix}`,
        };
      }

      const status = response.value.status;
      const reachable = status >= 200 && status < 500;
      return {
        reachable,
        statusCode: status,
        latencyMs: Math.max(0, elapsed),
        localLogFileFound,
        aiReachable,
        parserReachable,
        summary: reachable
          ? `宿主在线 (${decisionBase}, HTTP ${status})${extraSuffix}`
          : `宿主响应异常 (HTTP ${status})${extraSuffix}`,
      };
    }).pipe(
      Effect.mapError((cause) => new FinePluginOperationError({ operation: "probe", cause })),
    );
  });

  const collectJavaSources = Effect.fn("FinePluginService.collectJavaSources")(function* (
    javaRoot: string,
    workspaceRoot: string,
  ): Effect.fn.Return<ReadonlyArray<{ readonly relativePath: string; readonly content: string }>> {
    const acc: Array<{ readonly relativePath: string; readonly content: string }> = [];
    // Walk executes inside `collectJavaSources`'s span to gather bounded Java files.
    const walk: (dir: string) => Effect.Effect<void> = Effect.fnUntraced(function* (dir: string) {
      const entries = yield* fs
        .readDirectory(dir)
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      for (const name of entries) {
        const full = path.join(dir, name);
        const statOpt = yield* fs.stat(full).pipe(Effect.option);
        if (Option.isNone(statOpt)) continue;
        if (statOpt.value.type === "Directory") {
          if (acc.length < 300) yield* walk(full);
        } else if (name.endsWith(".java") && acc.length < 300) {
          const content = yield* fs.readFileString(full).pipe(Effect.orElseSucceed(() => ""));
          acc.push({
            relativePath: path.relative(workspaceRoot, full),
            content,
          });
        }
      }
    });

    if (yield* fs.exists(javaRoot).pipe(Effect.orElseSucceed(() => false))) {
      yield* walk(javaRoot);
    }
    return acc;
  });

  const findNewestZipArtifact = Effect.fn("FinePluginService.findNewestZipArtifact")(function* (
    pluginDir: string,
    workspaceRoot: string,
  ): Effect.fn.Return<string | null> {
    const searchDirSet = new Set<string>([
      path.join(pluginDir, "build", "distributions"),
      path.join(pluginDir, "build", "zip"),
      path.join(pluginDir, "build", "libs"),
      path.join(pluginDir, "build"),
      path.join(pluginDir, "dist"),
      path.join(pluginDir, "target"),
      path.join(workspaceRoot, "build", "distributions"),
      path.join(workspaceRoot, "build", "zip"),
      path.join(workspaceRoot, "build", "libs"),
      path.join(workspaceRoot, "build"),
      path.join(workspaceRoot, "dist"),
      path.join(workspaceRoot, "target"),
    ]);

    const rootEntries = yield* fs
      .readDirectory(workspaceRoot)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    for (const entry of rootEntries) {
      if (entry.startsWith(".") || entry === "node_modules" || entry === "build") continue;
      searchDirSet.add(path.join(workspaceRoot, entry, "build", "distributions"));
      searchDirSet.add(path.join(workspaceRoot, entry, "build", "zip"));
      searchDirSet.add(path.join(workspaceRoot, entry, "build"));
    }

    let bestPath: string | null = null;
    let bestMtime = -1;

    for (const dir of searchDirSet) {
      if (!(yield* fs.exists(dir).pipe(Effect.orElseSucceed(() => false)))) continue;
      const entries = yield* fs
        .readDirectory(dir)
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      for (const entry of entries) {
        if (!entry.toLowerCase().endsWith(".zip")) continue;
        const full = path.join(dir, entry);
        const statOpt = yield* fs.stat(full).pipe(Effect.option);
        if (Option.isSome(statOpt) && Option.isSome(statOpt.value.mtime)) {
          const ms = statOpt.value.mtime.value.getTime();
          if (ms > bestMtime) {
            bestMtime = ms;
            bestPath = full;
          }
        } else if (bestPath === null) {
          bestPath = full;
        }
      }
    }
    return bestPath;
  });

  const verifyAndBuild = Effect.fn("FinePluginService.verifyAndBuild")(function* (
    input: FinePluginVerifyBuildInput,
  ): Effect.fn.Return<FinePluginVerifyBuildResult, FinePluginServiceError> {
    const startedAt = yield* Clock.currentTimeMillis;
    const workspaceRoot = yield* resolveProjectWorkspace(input.projectId, input.cwd);

    return yield* Effect.gen(function* () {
      const xmlAbsPath = yield* findPluginXmlPath(workspaceRoot);
      const pluginDir = xmlAbsPath ? path.dirname(xmlAbsPath) : workspaceRoot;
      const xmlRelPath = xmlAbsPath
        ? path.relative(workspaceRoot, xmlAbsPath) || "plugin.xml"
        : null;
      const xmlContent = xmlAbsPath
        ? yield* fs.readFileString(xmlAbsPath).pipe(Effect.orElseSucceed(() => null))
        : null;

      const javaRoot = path.join(pluginDir, "src", "main", "java");
      const javaSourceRootExists = yield* fs
        .exists(javaRoot)
        .pipe(Effect.orElseSucceed(() => false));
      const javaFiles = javaSourceRootExists
        ? yield* collectJavaSources(javaRoot, workspaceRoot)
        : [];
      const javaRelSet = new Set(
        javaFiles.map((file) =>
          path.relative(javaRoot, path.join(workspaceRoot, file.relativePath)),
        ),
      );

      const issues = runInProcessPluginChecks({
        pluginXmlRelativePath: xmlRelPath,
        pluginXmlContent: xmlContent,
        javaFiles,
        javaSourceRootExists,
        javaClassExists: (className) =>
          javaRelSet.has(`${className.replace(/\./g, path.sep)}.java`),
      });

      const hasBlockingIssue = issues.some((item) => item.severity === "error");
      let buildOutputTail = "";

      if (!hasBlockingIssue && input.skipGradleBuild !== true) {
        const store = yield* readHostStore();
        const customBuildCommand =
          input.buildCommand?.trim() || store.projects[input.projectId]?.buildCommand?.trim() || "";

        const rootGradleFile = (yield* fs
          .exists(path.join(workspaceRoot, "build.gradle"))
          .pipe(Effect.orElseSucceed(() => false)))
          ? path.join(workspaceRoot, "build.gradle")
          : (yield* fs
                .exists(path.join(workspaceRoot, "build.gradle.kts"))
                .pipe(Effect.orElseSucceed(() => false)))
            ? path.join(workspaceRoot, "build.gradle.kts")
            : null;
        const pluginGradleFile = (yield* fs
          .exists(path.join(pluginDir, "build.gradle"))
          .pipe(Effect.orElseSucceed(() => false)))
          ? path.join(pluginDir, "build.gradle")
          : (yield* fs
                .exists(path.join(pluginDir, "build.gradle.kts"))
                .pipe(Effect.orElseSucceed(() => false)))
            ? path.join(pluginDir, "build.gradle.kts")
            : null;
        const hasBuildGradle = rootGradleFile !== null || pluginGradleFile !== null;

        if (customBuildCommand.length > 0 || hasBuildGradle) {
          const hasRootGradlew = yield* fs
            .exists(path.join(workspaceRoot, "gradlew"))
            .pipe(Effect.orElseSucceed(() => false));
          const hasLocalGradlew = yield* fs
            .exists(path.join(pluginDir, "gradlew"))
            .pipe(Effect.orElseSucceed(() => false));
          const buildCwd = hasRootGradlew
            ? workspaceRoot
            : hasLocalGradlew
              ? pluginDir
              : rootGradleFile
                ? workspaceRoot
                : pluginDir;

          let buildRes: Option.Option<{
            readonly stdout: string;
            readonly stderr: string;
            readonly code: number | null;
          }>;
          if (customBuildCommand.length > 0) {
            buildRes = yield* processRunner
              .run({
                command: "/bin/sh",
                args: ["-lc", customBuildCommand],
                cwd: buildCwd,
                timeout: Duration.minutes(4),
                outputMode: "truncate",
                maxOutputBytes: 64_000,
              })
              .pipe(Effect.option);
          } else {
            const localGradlew = path.join(pluginDir, "gradlew");
            const parentGradlew = path.join(workspaceRoot, "gradlew");
            const parent2Gradlew = path.resolve(workspaceRoot, "..", "gradlew");
            const gradlewCmd = hasLocalGradlew
              ? localGradlew
              : hasRootGradlew
                ? parentGradlew
                : (yield* fs.exists(parent2Gradlew).pipe(Effect.orElseSucceed(() => false)))
                  ? parent2Gradlew
                  : "gradle";

            const gradleTexts = [
              rootGradleFile
                ? yield* fs.readFileString(rootGradleFile).pipe(Effect.orElseSucceed(() => ""))
                : "",
              pluginGradleFile && pluginGradleFile !== rootGradleFile
                ? yield* fs.readFileString(pluginGradleFile).pipe(Effect.orElseSucceed(() => ""))
                : "",
            ].join("\n");

            const defaultGradleArgs =
              /\btask\s+zip\b|tasks\.register\s*\(\s*['"]zip['"]|tasks\.named\s*\(\s*['"]zip['"]|task\s*\(\s*['"]zip['"]/.test(
                gradleTexts,
              )
                ? ["zip"]
                : /\btask\s+packagePlugin\b|tasks\.register\s*\(\s*['"]packagePlugin['"]/.test(
                      gradleTexts,
                    )
                  ? ["packagePlugin"]
                  : ["build", "-x", "test"];

            buildRes = yield* processRunner
              .run({
                command: gradlewCmd,
                args: defaultGradleArgs,
                cwd: buildCwd,
                timeout: Duration.minutes(4),
                outputMode: "truncate",
                maxOutputBytes: 64_000,
              })
              .pipe(Effect.option);
          }

          if (Option.isNone(buildRes)) {
            buildOutputTail =
              "未能在当前环境启动 Gradle 构建进程（请检查 Gradle 或 ./gradlew 是否就绪）。";
          } else {
            const combined = `${buildRes.value.stdout}\n${buildRes.value.stderr}`.trim();
            buildOutputTail = combined.slice(-3_500);
            if (buildRes.value.code !== 0) {
              const durationMs = (yield* Clock.currentTimeMillis) - startedAt;
              return {
                ok: false,
                issues: [
                  ...issues,
                  {
                    severity: "error" as const,
                    rule: "gradle-build",
                    file: "build.gradle",
                    message: `构建打包失败 (exit ${String(buildRes.value.code)})${customBuildCommand ? `: ${customBuildCommand}` : ""}`,
                  },
                ],
                artifactZipPath: null,
                buildOutputTail,
                durationMs: Math.max(0, durationMs),
              };
            }
          }
        }
      }

      const artifactZipPath = yield* findNewestZipArtifact(pluginDir, workspaceRoot);
      const durationMs = (yield* Clock.currentTimeMillis) - startedAt;

      return {
        ok: !hasBlockingIssue,
        issues: [...issues],
        artifactZipPath,
        buildOutputTail:
          buildOutputTail || (hasBlockingIssue ? "静态红线校验未通过。" : "静态红线校验通过。"),
        durationMs: Math.max(0, durationMs),
      };
    }).pipe(
      Effect.mapError(
        (cause) => new FinePluginOperationError({ operation: "verify_build", cause }),
      ),
    );
  });

  const deployPlugin = Effect.fn("FinePluginService.deployPlugin")(function* (
    input: FinePluginDeployInput,
  ): Effect.fn.Return<FinePluginDeployResult, FinePluginServiceError> {
    const workspaceRoot = yield* resolveProjectWorkspace(input.projectId, input.cwd);
    const manifest = yield* inspectWorkspace(workspaceRoot);
    const resolved = yield* resolveProjectEnvironments(input.projectId, {
      environmentId: input.environmentId,
      threadId: input.threadId,
      manifest,
    });
    const profile = resolved.hostProfile;
    const activeEnvId = resolved.activeEnvironmentId ?? "default";
    const password = yield* readEnvironmentPassword(input.projectId, activeEnvId).pipe(
      Effect.mapError((cause) => new FinePluginOperationError({ operation: "deploy", cause })),
    );

    if (!profile.serverUrl.trim() && !profile.localWebrootPath.trim()) {
      return yield* new FinePluginValidationError({
        field: "serverUrl",
        reason: "missing_host_url",
      });
    }

    const steps: string[] = [];
    if (resolved.activeEnvironment) {
      steps.push(`目标调试环境：${resolved.activeEnvironment.name} (${profile.mode})`);
    }
    let zipPath: string | null = null;

    if (input.rebuildFirst) {
      const buildResult = yield* verifyAndBuild({
        projectId: input.projectId,
        ...(input.cwd ? { cwd: input.cwd } : {}),
      });
      if (!buildResult.ok) {
        return {
          ok: false,
          mode: profile.mode,
          artifactZipPath: null,
          previewUrl: null,
          steps: [...steps, "前置校验与打包未通过，已中止热部署。"],
          errorMessage: buildResult.issues[0]?.message ?? "构建失败",
        };
      }
      zipPath = buildResult.artifactZipPath;
      steps.push("静态红线检查与打包通过");
    } else {
      const xmlAbsPath = yield* findPluginXmlPath(workspaceRoot).pipe(
        Effect.mapError((cause) => new FinePluginOperationError({ operation: "deploy", cause })),
      );
      const pluginDir = xmlAbsPath ? path.dirname(xmlAbsPath) : workspaceRoot;
      zipPath = yield* findNewestZipArtifact(pluginDir, workspaceRoot).pipe(
        Effect.mapError((cause) => new FinePluginOperationError({ operation: "deploy", cause })),
      );
    }

    if (!zipPath) {
      return {
        ok: false,
        mode: profile.mode,
        artifactZipPath: null,
        previewUrl: null,
        steps,
        errorMessage: "未找到待部署的插件 .zip 产物，请先执行构建打包。",
      };
    }

    const { decisionBase, previewBase } = profile.serverUrl.trim()
      ? normalizeDecisionBaseUrl(profile.serverUrl)
      : { decisionBase: "", previewBase: "" };

    const dashboardSuffix = profile.testDashboardPath.trim();
    const previewUrl = previewBase
      ? dashboardSuffix
        ? dashboardSuffix.startsWith("http")
          ? dashboardSuffix
          : `${previewBase}${dashboardSuffix.startsWith("/") ? "" : "/"}${dashboardSuffix}`
        : previewBase
      : null;

    return yield* Effect.gen(function* () {
      const filename = path.basename(zipPath);

      if (decisionBase && profile.username.trim() && password.length > 0) {
        const httpRes = yield* installPluginZipViaHttp({
          decisionBase,
          username: profile.username,
          password,
          zipPath,
          pluginIdHint: manifest.pluginId,
          preferPutUpdate: false,
        });
        return {
          ok: httpRes.ok,
          mode: profile.mode,
          artifactZipPath: zipPath,
          previewUrl,
          steps: [...steps, ...httpRes.steps],
          errorMessage: httpRes.errorMessage,
        };
      }

      if (profile.mode === "local" && profile.localWebrootPath.trim()) {
        const stageDir = path.join(profile.localWebrootPath.trim(), "WEB-INF", "plugins", "staged");
        yield* fs.makeDirectory(stageDir, { recursive: true });
        const destZip = path.join(stageDir, filename);
        yield* fs.copyFile(zipPath, destZip);
        steps.push(`本地未配置管理员密码，已将产物投递至 ${destZip}`);
        return {
          ok: true,
          mode: profile.mode,
          artifactZipPath: zipPath,
          previewUrl,
          steps,
          errorMessage: null,
        };
      }

      return {
        ok: false,
        mode: profile.mode,
        artifactZipPath: zipPath,
        previewUrl,
        steps,
        errorMessage:
          "请先在「设置 → 项目」的调试环境配置中填写管理员账号密码（用于 HTTP 热安装）或本地 webroot 路径。",
      };
    }).pipe(
      Effect.mapError((cause) => new FinePluginOperationError({ operation: "deploy", cause })),
    );
  });

  const readHostLogs = Effect.fn("FinePluginService.readHostLogs")(function* (
    input: FineHostLogsInput,
  ): Effect.fn.Return<FineHostLogsResult, FinePluginServiceError> {
    const workspaceRoot = yield* resolveProjectWorkspace(input.projectId);
    const manifest = yield* inspectWorkspace(workspaceRoot);
    const resolved = yield* resolveProjectEnvironments(input.projectId, {
      environmentId: input.environmentId,
      threadId: input.threadId,
      manifest,
    });
    const profile = resolved.hostProfile;
    const activeEnv = resolved.activeEnvironment;
    const packageFilter =
      input.filterOverride?.trim() ??
      profile.logPackageFilter.trim() ??
      manifest.javaPackagePrefix ??
      manifest.pluginId ??
      "";
    const source = input.source ?? "app";

    if (activeEnv?.mode === "docker") {
      return yield* dockerService
        .readDockerLogs(activeEnv, {
          source,
          maxEntries: input.maxEntries ?? 20,
          packageFilter,
        })
        .pipe(Effect.mapError(mapDockerError));
    }

    return yield* Effect.gen(function* () {
      const logFile = yield* resolveLocalLogFilePath(profile.localWebrootPath);
      if (!logFile) {
        return {
          logPath: null,
          source: "app" as const,
          packageFilter,
          entries: [],
        };
      }

      const statOpt = yield* fs.stat(logFile).pipe(Effect.option);
      const size = Option.isSome(statOpt) ? Number(statOpt.value.size) : 0;
      if (size <= 0) {
        return { logPath: logFile, source: "app" as const, packageFilter, entries: [] };
      }

      const start = size > MAX_LOG_TAIL_BYTES ? size - MAX_LOG_TAIL_BYTES : 0;
      const bytesOpt = yield* Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* fs.open(logFile, { flag: "r" });
          yield* handle.seek(BigInt(start), "start");
          return yield* handle.readAlloc(size - start);
        }),
      ).pipe(Effect.orElseSucceed(() => Option.none<Uint8Array>()));

      if (Option.isNone(bytesOpt)) {
        return { logPath: logFile, source: "app" as const, packageFilter, entries: [] };
      }

      let first = 0;
      if (start > 0) {
        while (((bytesOpt.value[first] ?? 0) & 0xc0) === 0x80) first += 1;
      }
      const decoder = new TextDecoder("utf-8", { fatal: false });
      const rawTail = decoder.decode(bytesOpt.value.subarray(first));
      const entries = parseFilteredHostLogEntries(rawTail, packageFilter, input.maxEntries ?? 20);

      return {
        logPath: logFile,
        source: "app" as const,
        packageFilter,
        entries: [...entries],
      };
    }).pipe(Effect.mapError((cause) => new FinePluginOperationError({ operation: "logs", cause })));
  });

  return FinePluginService.of({
    toolchainDoctor: toolchainDoctor(),
    inspectWorkspace,
    getProjectStatus,
    updateProjectBuildConfig,
    scaffoldPlugin,
    bootstrapProject,
    updateHostProfile,
    upsertHostEnvironment,
    deleteHostEnvironment,
    setDefaultHostEnvironment,
    selectThreadHostEnvironment,
    parseComposeFile,
    dockerStackStatus,
    dockerDeployStack,
    dockerStopStack,
    dockerUpgradeJars,
    dockerUpgradeDora,
    probeHost,
    verifyAndBuild,
    deployPlugin,
    readHostLogs,
  });
});

export const layer = Layer.effect(FinePluginService, make);
