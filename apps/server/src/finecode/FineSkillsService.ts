/* oxlint-disable effecttsgo/node-builtin-import -- requires lstat/readlink/realpath for symlink & broken-link inspection and SHA-256 directory hashing. */
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as HostProcess from "@t3tools/shared/HostProcess";

import type {
  FineSkillAdoptInput,
  FineSkillAdoptResult,
  FineSkillCustomTargetConfig,
  FineSkillDeleteInput,
  FineSkillDetailInput,
  FineSkillDetailResult,
  FineSkillDoctorFixInput,
  FineSkillDoctorFixResult,
  FineSkillDoctorIssue,
  FineSkillDuplicateGroup,
  FineSkillDuplicateInstance,
  FineSkillFileEntry,
  FineSkillRecord,
  FineSkillScope,
  FineSkillSyncMode,
  FineSkillTarget,
  FineSkillTargetBinding,
  FineSkillToggleTargetInput,
  FineSkillsConfig,
  FineSkillsConfigUpdateInput,
  FineSkillsOverviewInput,
  FineSkillsOverviewResult,
  FineSkillsTargetDeleteInput,
  FineSkillsTargetUpsertInput,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { parse as parseYamlDocument } from "yaml";

import * as ServerConfig from "../config.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as FineHarnessService from "./FineHarnessService.ts";

const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const IGNORED_ENTRY_NAMES = new Set([".DS_Store", ".git", "node_modules", ".svn", "Thumbs.db"]);
const MAX_SKILL_MD_PREVIEW_BYTES = 512_000;
const MAX_HASH_FILES = 2_000;
const GIT_EXCLUDE_MARKER_PREFIX = "# FineCode managed skill:";

interface BuiltinTargetDefinition {
  readonly id: string;
  readonly label: string;
  readonly isUniversal: boolean;
  readonly followsSymlinks: boolean;
  readonly compatibleTargetIds: ReadonlyArray<string>;
  readonly userRelativeDir: string;
  readonly projectRelativeDir: string;
  readonly detectHomePaths: ReadonlyArray<string>;
}

const BUILTIN_TARGET_DEFINITIONS: ReadonlyArray<BuiltinTargetDefinition> = [
  {
    id: "agents",
    label: "Agents (Universal)",
    isUniversal: true,
    followsSymlinks: true,
    compatibleTargetIds: [],
    userRelativeDir: ".agents/skills",
    projectRelativeDir: ".agents/skills",
    detectHomePaths: [".agents"],
  },
  {
    id: "claude",
    label: "Claude Code",
    isUniversal: false,
    followsSymlinks: true,
    compatibleTargetIds: [],
    userRelativeDir: ".claude/skills",
    projectRelativeDir: ".claude/skills",
    detectHomePaths: [".claude"],
  },
  {
    id: "codex",
    label: "Codex",
    isUniversal: false,
    followsSymlinks: true,
    compatibleTargetIds: ["agents"],
    userRelativeDir: ".codex/skills",
    projectRelativeDir: ".codex/skills",
    detectHomePaths: [".codex"],
  },
  {
    id: "cursor",
    label: "Cursor",
    isUniversal: false,
    followsSymlinks: true,
    compatibleTargetIds: ["agents", "claude", "codex"],
    userRelativeDir: ".cursor/skills",
    projectRelativeDir: ".cursor/skills",
    detectHomePaths: [".cursor"],
  },
  {
    id: "antigravity",
    label: "Antigravity",
    isUniversal: false,
    followsSymlinks: true,
    compatibleTargetIds: [],
    userRelativeDir: ".gemini/config/skills",
    projectRelativeDir: ".agents/skills",
    detectHomePaths: [".gemini"],
  },
  {
    id: "opencode",
    label: "OpenCode",
    isUniversal: false,
    followsSymlinks: true,
    compatibleTargetIds: ["agents", "claude"],
    userRelativeDir: ".config/opencode/skills",
    projectRelativeDir: ".opencode/skills",
    detectHomePaths: [".config/opencode"],
  },
  {
    id: "pi",
    label: "Pi",
    isUniversal: false,
    followsSymlinks: true,
    compatibleTargetIds: ["agents"],
    userRelativeDir: ".pi/agent/skills",
    projectRelativeDir: ".pi/skills",
    detectHomePaths: [".pi"],
  },
  {
    id: "fx",
    label: "Fx",
    isUniversal: false,
    // ~/.fx/skills does not follow symlinks directly, but fx follows symlinks in compatible roots.
    followsSymlinks: false,
    compatibleTargetIds: ["agents", "claude", "codex", "opencode"],
    userRelativeDir: ".fx/skills",
    projectRelativeDir: ".fx/skills",
    detectHomePaths: [".fx"],
  },
  {
    id: "grok",
    label: "Grok",
    isUniversal: false,
    followsSymlinks: true,
    compatibleTargetIds: ["agents"],
    userRelativeDir: ".grok/skills",
    projectRelativeDir: ".grok/skills",
    detectHomePaths: [".grok"],
  },
];

const BUILTIN_TARGET_IDS = new Set(BUILTIN_TARGET_DEFINITIONS.map((item) => item.id));

const PersistedCustomTargetSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  userDir: Schema.String,
  projectRelativeDir: Schema.String,
  followsSymlinks: Schema.Boolean,
});

const PersistedSkillsConfigSchema = Schema.Struct({
  storeDir: Schema.optionalKey(Schema.String),
  defaultSyncMode: Schema.optionalKey(Schema.Literals(["symlink", "copy"])),
  customTargets: Schema.optionalKey(Schema.Array(PersistedCustomTargetSchema)),
});

const decodePersistedConfig = Schema.decodeUnknownEffect(
  Schema.fromJsonString(PersistedSkillsConfigSchema),
);
const encodePersistedConfig = Schema.encodeEffect(
  Schema.fromJsonString(PersistedSkillsConfigSchema),
);

export class FineSkillsValidationError extends Schema.TaggedError<FineSkillsValidationError>()(
  "FineSkillsValidationError",
  {
    field: Schema.String,
    reason: Schema.String,
  },
) {
  override get message(): string {
    return `Invalid skills input for '${this.field}': ${this.reason}`;
  }
}

export class FineSkillsOperationError extends Schema.TaggedError<FineSkillsOperationError>()(
  "FineSkillsOperationError",
  {
    operation: Schema.String,
    targetPath: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `FineCode skills ${this.operation} failed at ${this.targetPath}.`;
  }
}

export type FineSkillsServiceError = FineSkillsValidationError | FineSkillsOperationError;

export class FineSkillsService extends Context.Service<
  FineSkillsService,
  {
    readonly getOverview: (
      input: FineSkillsOverviewInput,
    ) => Effect.Effect<FineSkillsOverviewResult, FineSkillsServiceError>;
    readonly getSkillDetail: (
      input: FineSkillDetailInput,
    ) => Effect.Effect<FineSkillDetailResult, FineSkillsServiceError>;
    readonly updateConfig: (
      input: FineSkillsConfigUpdateInput,
    ) => Effect.Effect<FineSkillsOverviewResult, FineSkillsServiceError>;
    readonly upsertCustomTarget: (
      input: FineSkillsTargetUpsertInput,
    ) => Effect.Effect<FineSkillsOverviewResult, FineSkillsServiceError>;
    readonly deleteCustomTarget: (
      input: FineSkillsTargetDeleteInput,
    ) => Effect.Effect<FineSkillsOverviewResult, FineSkillsServiceError>;
    readonly toggleTarget: (
      input: FineSkillToggleTargetInput,
    ) => Effect.Effect<FineSkillsOverviewResult, FineSkillsServiceError>;
    readonly adoptSkills: (
      input: FineSkillAdoptInput,
    ) => Effect.Effect<FineSkillAdoptResult, FineSkillsServiceError>;
    readonly deleteSkill: (
      input: FineSkillDeleteInput,
    ) => Effect.Effect<FineSkillsOverviewResult, FineSkillsServiceError>;
    readonly fixDoctorIssues: (
      input: FineSkillDoctorFixInput,
    ) => Effect.Effect<FineSkillDoctorFixResult, FineSkillsServiceError>;
  }
>()("t3/finecode/FineSkillsService") {}

interface ParsedFrontmatter {
  readonly name?: string;
  readonly description?: string;
  readonly userInvocable: boolean;
  readonly userInvocationOnly: boolean;
  readonly valid: boolean;
  readonly error: string | null;
}

interface ScannedDirectoryStats {
  readonly contentHash: string;
  readonly fileCount: number;
  readonly updatedAt: string | null;
  readonly skillMdPath: string | null;
  readonly frontmatter: ParsedFrontmatter;
}

interface TargetEntryInspection {
  readonly slug: string;
  readonly entryPath: string;
  readonly isSymlink: boolean;
  readonly brokenSymlink: boolean;
  readonly linkTarget: string | null;
  readonly realPath: string | null;
  readonly stats: ScannedDirectoryStats | null;
}

interface ResolvedTargetInternal extends FineSkillTarget {
  readonly projectRelativeDirNormalized: string;
}

function parseFrontmatterBoolean(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") {
    return value === 1 ? true : value === 0 ? false : undefined;
  }
  if (typeof value !== "string") return undefined;
  switch (value.trim().toLowerCase()) {
    case "true":
    case "yes":
    case "on":
    case "y":
      return true;
    case "false":
    case "no":
    case "off":
    case "n":
      return false;
    default:
      return undefined;
  }
}

function parseSkillMarkdownFrontmatter(contents: string): ParsedFrontmatter {
  const match = FRONTMATTER_PATTERN.exec(contents);
  if (!match) {
    return {
      userInvocable: true,
      userInvocationOnly: false,
      valid: false,
      error: "Missing YAML frontmatter block (--- ... ---).",
    };
  }
  const frontmatter = match[1] ?? "";
  let parsed: unknown;
  try {
    parsed = parseYamlDocument(frontmatter);
  } catch {
    const repaired = frontmatter.replace(
      /^([\w-]+:[ \t]*)([^\r\n]*)/gm,
      (line, prefix: string, value: string) => {
        const scalar = value.split(/[ \t]+#/)[0] ?? "";
        if (!/:[ \t]/.test(scalar) || /^(?:["'[\]{}|>&*!#%@`]|[-?:](?:[ \t]|$))/.test(scalar)) {
          return line;
        }
        return `${prefix}${JSON.stringify(scalar)}${value.slice(scalar.length)}`;
      },
    );
    try {
      parsed = parseYamlDocument(repaired);
    } catch {
      return {
        userInvocable: true,
        userInvocationOnly: false,
        valid: false,
        error: "Malformed YAML frontmatter.",
      };
    }
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return {
      userInvocable: true,
      userInvocationOnly: false,
      valid: false,
      error: "YAML frontmatter must be a mapping object.",
    };
  }
  const record = parsed as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name.trim() : "";
  const description = typeof record.description === "string" ? record.description.trim() : "";
  const userInvocable = parseFrontmatterBoolean(record["user-invocable"]) !== false;
  const userInvocationOnly = parseFrontmatterBoolean(record["disable-model-invocation"]) === true;
  if (!name) {
    return {
      ...(description ? { description } : {}),
      userInvocable,
      userInvocationOnly,
      valid: false,
      error: "Frontmatter is missing required 'name' field.",
    };
  }
  return {
    name,
    ...(description ? { description } : {}),
    userInvocable,
    userInvocationOnly,
    valid: true,
    error: null,
  };
}

function sanitizeSkillSlug(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "." || trimmed === "..") return null;
  if (trimmed.startsWith(".")) return null;
  if (trimmed.includes("/") || trimmed.includes("\\") || trimmed.includes("\0")) return null;
  if (trimmed.length > 128) return null;
  return trimmed;
}

function slugifyTargetId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function expandHomeDirectory(inputPath: string, homeDir: string): string {
  const trimmed = inputPath.trim();
  if (trimmed === "~") return homeDir;
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return NodePath.join(homeDir, trimmed.slice(2));
  }
  return NodePath.resolve(trimmed);
}

function resolveChildInside(parentDir: string, childName: string): string | null {
  const safeSlug = sanitizeSkillSlug(childName);
  if (!safeSlug) return null;
  const resolvedParent = NodePath.resolve(parentDir);
  const resolvedChild = NodePath.resolve(resolvedParent, safeSlug);
  const rel = NodePath.relative(resolvedParent, resolvedChild);
  if (!rel || rel.startsWith("..") || NodePath.isAbsolute(rel)) {
    return null;
  }
  return resolvedChild;
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await NodeFSP.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function safeRealpath(targetPath: string): Promise<string | null> {
  try {
    return await NodeFSP.realpath(targetPath);
  } catch {
    return null;
  }
}

async function collectFilesRecursive(rootDir: string): Promise<
  Array<{
    readonly relativePath: string;
    readonly absolutePath: string;
    readonly sizeBytes: number;
    readonly mtimeMs: number;
  }>
> {
  const results: Array<{
    readonly relativePath: string;
    readonly absolutePath: string;
    readonly sizeBytes: number;
    readonly mtimeMs: number;
  }> = [];

  const walk = async (currentDir: string, relPrefix: string): Promise<void> => {
    if (results.length >= MAX_HASH_FILES) return;
    let entries;
    try {
      entries = await NodeFSP.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (results.length >= MAX_HASH_FILES) break;
      if (IGNORED_ENTRY_NAMES.has(entry.name)) continue;
      const absPath = NodePath.join(currentDir, entry.name);
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(absPath, relPath);
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        try {
          const st = await NodeFSP.stat(absPath);
          if (st.isDirectory()) {
            await walk(absPath, relPath);
          } else if (st.isFile()) {
            results.push({
              relativePath: relPath,
              absolutePath: absPath,
              sizeBytes: st.size,
              mtimeMs: st.mtimeMs,
            });
          }
        } catch {
          // Ignore broken nested symlinks when hashing.
        }
      }
    }
  };

  await walk(rootDir, "");
  return results;
}

async function scanSkillDirectory(dirPath: string): Promise<ScannedDirectoryStats> {
  const files = await collectFilesRecursive(dirPath);
  const hash = NodeCrypto.createHash("sha256");
  let latestMtimeMs = 0;

  for (const file of files) {
    if (file.mtimeMs > latestMtimeMs) latestMtimeMs = file.mtimeMs;
    hash.update(file.relativePath);
    hash.update("\0");
    try {
      const content = await NodeFSP.readFile(file.absolutePath);
      hash.update(content);
    } catch {
      hash.update("<unreadable>");
    }
    hash.update("\0");
  }

  const skillMdEntry = files.find((f) => f.relativePath === "SKILL.md");
  let frontmatter: ParsedFrontmatter = {
    userInvocable: true,
    userInvocationOnly: false,
    valid: false,
    error: "Missing SKILL.md file.",
  };

  if (skillMdEntry) {
    try {
      const raw = await NodeFSP.readFile(skillMdEntry.absolutePath, "utf8");
      frontmatter = parseSkillMarkdownFrontmatter(raw);
    } catch {
      frontmatter = {
        userInvocable: true,
        userInvocationOnly: false,
        valid: false,
        error: "Unable to read SKILL.md.",
      };
    }
  }

  return {
    contentHash: hash.digest("hex").slice(0, 16),
    fileCount: files.length,
    updatedAt: latestMtimeMs > 0 ? DateTime.formatIso(DateTime.makeUnsafe(latestMtimeMs)) : null,
    skillMdPath: skillMdEntry ? skillMdEntry.absolutePath : null,
    frontmatter,
  };
}

async function inspectSkillEntriesInDirectory(
  directory: string,
): Promise<ReadonlyArray<TargetEntryInspection>> {
  let entries;
  try {
    entries = await NodeFSP.readdir(directory, { withFileTypes: true });
  } catch {
    return [];
  }

  const results: TargetEntryInspection[] = [];
  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    if (IGNORED_ENTRY_NAMES.has(entry.name) || entry.name.startsWith(".")) continue;
    const safeSlug = sanitizeSkillSlug(entry.name);
    if (!safeSlug) continue;
    const entryPath = NodePath.join(directory, entry.name);

    let lstat;
    try {
      lstat = await NodeFSP.lstat(entryPath);
    } catch {
      continue;
    }

    const isSymlink = lstat.isSymbolicLink();
    if (isSymlink) {
      let linkTarget: string | null = null;
      try {
        linkTarget = await NodeFSP.readlink(entryPath);
      } catch {
        linkTarget = null;
      }
      const resolvedReal = await safeRealpath(entryPath);
      if (!resolvedReal) {
        results.push({
          slug: safeSlug,
          entryPath,
          isSymlink: true,
          brokenSymlink: true,
          linkTarget,
          realPath: null,
          stats: null,
        });
        continue;
      }
      let targetStat;
      try {
        targetStat = await NodeFSP.stat(resolvedReal);
      } catch {
        results.push({
          slug: safeSlug,
          entryPath,
          isSymlink: true,
          brokenSymlink: true,
          linkTarget,
          realPath: null,
          stats: null,
        });
        continue;
      }
      if (!targetStat.isDirectory()) continue;
      const stats = await scanSkillDirectory(resolvedReal);
      results.push({
        slug: safeSlug,
        entryPath,
        isSymlink: true,
        brokenSymlink: false,
        linkTarget,
        realPath: resolvedReal,
        stats,
      });
      continue;
    }

    if (!lstat.isDirectory()) continue;
    const realPath = (await safeRealpath(entryPath)) ?? NodePath.resolve(entryPath);
    const stats = await scanSkillDirectory(entryPath);
    results.push({
      slug: safeSlug,
      entryPath,
      isSymlink: false,
      brokenSymlink: false,
      linkTarget: null,
      realPath,
      stats,
    });
  }

  return results;
}

async function createDirectorySymlink(
  sourceDir: string,
  linkPath: string,
  platform: NodeJS.Platform,
): Promise<void> {
  await NodeFSP.mkdir(NodePath.dirname(linkPath), { recursive: true });
  const symlinkType: "junction" | "dir" = platform === "win32" ? "junction" : "dir";
  await NodeFSP.symlink(NodePath.resolve(sourceDir), linkPath, symlinkType);
}

async function backupAndRemovePath(
  targetPath: string,
  backupRoot: string,
  backupLabel: string,
): Promise<string | null> {
  let lstat;
  try {
    lstat = await NodeFSP.lstat(targetPath);
  } catch {
    return null;
  }

  if (lstat.isSymbolicLink()) {
    await NodeFSP.unlink(targetPath);
    return null;
  }

  const destBackup = NodePath.join(backupRoot, backupLabel);
  await NodeFSP.mkdir(NodePath.dirname(destBackup), { recursive: true });
  await NodeFSP.cp(targetPath, destBackup, { recursive: true, force: true });
  await NodeFSP.rm(targetPath, { recursive: true, force: true });
  return destBackup;
}

async function updateWorkspaceGitExclude(
  workspaceRoot: string,
  relativeSkillPath: string,
  action: "add" | "remove",
): Promise<void> {
  const gitExcludePath = NodePath.join(workspaceRoot, ".git", "info", "exclude");
  if (!(await pathExists(gitExcludePath))) return;

  const normalizedRel = relativeSkillPath.replaceAll("\\", "/").replace(/^\/+/, "");
  const markerLine = `${GIT_EXCLUDE_MARKER_PREFIX} ${normalizedRel}`;

  let content = "";
  try {
    content = await NodeFSP.readFile(gitExcludePath, "utf8");
  } catch {
    return;
  }

  const lines = content.split(/\r?\n/);
  if (action === "add") {
    if (lines.includes(normalizedRel)) return;
    const suffix = content.length > 0 && !content.endsWith("\n") ? "\n" : "";
    await NodeFSP.writeFile(
      gitExcludePath,
      `${content}${suffix}${markerLine}\n${normalizedRel}\n`,
      "utf8",
    );
    return;
  }

  const filtered: string[] = [];
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx] ?? "";
    if (line === markerLine && lines[idx + 1] === normalizedRel) {
      idx += 1;
      continue;
    }
    filtered.push(line);
  }
  const nextContent = filtered.join("\n");
  if (nextContent !== content) {
    await NodeFSP.writeFile(gitExcludePath, nextContent, "utf8");
  }
}

export interface FineSkillsServiceOptions {
  readonly homeDir?: string;
}

export const makeFineSkillsService = Effect.fn("FineSkillsService.make")(function* (
  options?: FineSkillsServiceOptions,
) {
  const serverConfig = yield* ServerConfig.ServerConfig;
  const platform = yield* HostProcess.Platform;
  const harnessOpt = yield* Effect.serviceOption(FineHarnessService.FineHarnessService);
  const providerRegistryOpt = yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry);

  const homeDir = options?.homeDir ?? NodeOS.homedir();
  const defaultStoreDir = NodePath.join(serverConfig.stateDir, "skills");
  const configFilePath = NodePath.join(serverConfig.stateDir, "fine-skills-config.json");
  const backupBaseDir = NodePath.join(serverConfig.stateDir, "skills-backups");
  const builtinHarnessDir = Option.isSome(harnessOpt)
    ? NodePath.join(harnessOpt.value.managedDir, "skills")
    : NodePath.join(serverConfig.stateDir, "fine-harness", "skills");

  const triggerProviderRefresh = Effect.fnUntraced(function* () {
    if (Option.isNone(providerRegistryOpt)) return;
    yield* providerRegistryOpt.value.refresh().pipe(Effect.ignore, Effect.forkDetach);
  });

  const readConfig = Effect.fn("FineSkillsService.readConfig")(
    function* (): Effect.fn.Return<FineSkillsConfig> {
      const raw = yield* Effect.tryPromise({
        try: () => NodeFSP.readFile(configFilePath, "utf8"),
        catch: () => undefined,
      }).pipe(Effect.orElseSucceed(() => undefined));

      if (!raw) {
        return {
          storeDir: defaultStoreDir,
          defaultStoreDir,
          defaultSyncMode: "symlink",
          customTargets: [],
        };
      }

      const decoded = yield* decodePersistedConfig(raw).pipe(
        Effect.orElseSucceed(() => ({
          storeDir: undefined,
          defaultSyncMode: undefined,
          customTargets: undefined,
        })),
      );

      const resolvedStoreDir = decoded.storeDir?.trim()
        ? expandHomeDirectory(decoded.storeDir, homeDir)
        : defaultStoreDir;

      const customTargets: FineSkillCustomTargetConfig[] = [];
      const seenIds = new Set<string>(BUILTIN_TARGET_IDS);
      for (const item of decoded.customTargets ?? []) {
        const cleanId = slugifyTargetId(item.id);
        if (!cleanId || seenIds.has(cleanId)) continue;
        seenIds.add(cleanId);
        customTargets.push({
          id: cleanId,
          label: item.label.trim() || cleanId,
          userDir: expandHomeDirectory(item.userDir, homeDir),
          projectRelativeDir: item.projectRelativeDir.trim().replace(/^\/+/, ""),
          followsSymlinks: item.followsSymlinks,
        });
      }

      return {
        storeDir: resolvedStoreDir,
        defaultStoreDir,
        defaultSyncMode: decoded.defaultSyncMode ?? "symlink",
        customTargets,
      };
    },
  );

  const writeConfig = Effect.fn("FineSkillsService.writeConfig")(function* (
    config: FineSkillsConfig,
  ): Effect.fn.Return<void, FineSkillsOperationError> {
    const encoded = yield* encodePersistedConfig({
      storeDir: config.storeDir,
      defaultSyncMode: config.defaultSyncMode,
      customTargets: [...config.customTargets],
    }).pipe(
      Effect.mapError(
        (cause) =>
          new FineSkillsOperationError({
            operation: "write-config",
            targetPath: configFilePath,
            cause,
          }),
      ),
    );
    yield* Effect.tryPromise({
      try: async () => {
        await NodeFSP.mkdir(NodePath.dirname(configFilePath), { recursive: true });
        await NodeFSP.writeFile(configFilePath, encoded, "utf8");
      },
      catch: (cause) =>
        new FineSkillsOperationError({
          operation: "write-config",
          targetPath: configFilePath,
          cause,
        }),
    });
  });

  const resolveScopeAndWorkspace = (input: {
    readonly scope?: FineSkillScope | undefined;
    readonly workspaceRoot?: string | undefined;
  }): Effect.Effect<
    { readonly scope: FineSkillScope; readonly workspaceRoot: string | null },
    FineSkillsValidationError
  > => {
    const scope: FineSkillScope = input.scope ?? "user";
    const workspaceRoot = input.workspaceRoot?.trim()
      ? NodePath.resolve(input.workspaceRoot.trim())
      : null;
    if (scope === "project" && !workspaceRoot) {
      return Effect.fail(
        new FineSkillsValidationError({
          field: "workspaceRoot",
          reason: "Project scope requires a workspace root path.",
        }),
      );
    }
    return Effect.succeed({ scope, workspaceRoot });
  };

  const resolveTargets = Effect.fn("FineSkillsService.resolveTargets")(function* (
    config: FineSkillsConfig,
    scope: FineSkillScope,
    workspaceRoot: string | null,
  ): Effect.fn.Return<ReadonlyArray<ResolvedTargetInternal>, FineSkillsOperationError> {
    return yield* Effect.tryPromise({
      try: async () => {
        const targets: ResolvedTargetInternal[] = [];

        for (const def of BUILTIN_TARGET_DEFINITIONS) {
          const userDir = NodePath.join(homeDir, def.userRelativeDir);
          const resolvedDir =
            scope === "project" && workspaceRoot
              ? NodePath.join(workspaceRoot, def.projectRelativeDir)
              : userDir;

          let detected = false;
          if (scope === "project" && workspaceRoot) {
            detected = await pathExists(resolvedDir);
          }
          if (!detected) {
            for (const detectRel of def.detectHomePaths) {
              if (await pathExists(NodePath.join(homeDir, detectRel))) {
                detected = true;
                break;
              }
            }
          }

          targets.push({
            id: def.id,
            label: def.label,
            isBuiltin: true,
            isUniversal: def.isUniversal,
            followsSymlinks: def.followsSymlinks,
            compatibleTargetIds: [...def.compatibleTargetIds],
            userDir,
            projectRelativeDir: def.projectRelativeDir,
            projectRelativeDirNormalized: def.projectRelativeDir,
            resolvedDir,
            detected,
          });
        }

        for (const custom of config.customTargets) {
          const userDir = expandHomeDirectory(custom.userDir, homeDir);
          const projectRel = custom.projectRelativeDir.trim().replace(/^\/+/, "");
          const resolvedDir =
            scope === "project" && workspaceRoot && projectRel
              ? NodePath.join(workspaceRoot, projectRel)
              : userDir;
          const detected =
            (await pathExists(resolvedDir)) || (await pathExists(NodePath.dirname(userDir)));

          targets.push({
            id: custom.id,
            label: custom.label,
            isBuiltin: false,
            isUniversal: false,
            followsSymlinks: custom.followsSymlinks,
            compatibleTargetIds: [],
            userDir,
            projectRelativeDir: projectRel,
            projectRelativeDirNormalized: projectRel,
            resolvedDir,
            detected,
          });
        }

        return targets;
      },
      catch: (cause) =>
        new FineSkillsOperationError({
          operation: "resolve-targets",
          targetPath: workspaceRoot ?? homeDir,
          cause,
        }),
    });
  });

  const buildOverview = Effect.fn("FineSkillsService.buildOverview")(function* (input: {
    readonly scope: FineSkillScope;
    readonly workspaceRoot: string | null;
  }): Effect.fn.Return<FineSkillsOverviewResult, FineSkillsOperationError> {
    const config = yield* readConfig();
    const targets = yield* resolveTargets(config, input.scope, input.workspaceRoot);

    return yield* Effect.tryPromise({
      try: async () => {
        await NodeFSP.mkdir(config.storeDir, { recursive: true });
        const storeDirReal =
          (await safeRealpath(config.storeDir)) ?? NodePath.resolve(config.storeDir);
        const builtinDirReal =
          (await safeRealpath(builtinHarnessDir)) ?? NodePath.resolve(builtinHarnessDir);

        const storeEntries = await inspectSkillEntriesInDirectory(config.storeDir);
        const builtinEntries =
          input.scope === "user" ? await inspectSkillEntriesInDirectory(builtinHarnessDir) : [];

        const storeBySlug = new Map<string, TargetEntryInspection>();
        for (const entry of storeEntries) {
          if (!entry.brokenSymlink && entry.stats) {
            storeBySlug.set(entry.slug, entry);
          }
        }

        const builtinBySlug = new Map<string, TargetEntryInspection>();
        for (const entry of builtinEntries) {
          if (!entry.brokenSymlink && entry.stats && !storeBySlug.has(entry.slug)) {
            builtinBySlug.set(entry.slug, entry);
          }
        }

        // Inspect each distinct target directory once to avoid redundant disk scans.
        const inspectionsByDir = new Map<string, ReadonlyArray<TargetEntryInspection>>();
        for (const target of targets) {
          if (input.scope === "project" && !target.projectRelativeDirNormalized) {
            inspectionsByDir.set(target.resolvedDir, []);
            continue;
          }
          if (!inspectionsByDir.has(target.resolvedDir)) {
            inspectionsByDir.set(
              target.resolvedDir,
              await inspectSkillEntriesInDirectory(target.resolvedDir),
            );
          }
        }

        const targetEntriesByTarget = new Map<string, Map<string, TargetEntryInspection>>();
        const allSlugs = new Set<string>([...storeBySlug.keys(), ...builtinBySlug.keys()]);

        for (const target of targets) {
          const bySlug = new Map<string, TargetEntryInspection>();
          const entries = inspectionsByDir.get(target.resolvedDir) ?? [];
          for (const entry of entries) {
            bySlug.set(entry.slug, entry);
            allSlugs.add(entry.slug);
          }
          targetEntriesByTarget.set(target.id, bySlug);
        }

        const skills: FineSkillRecord[] = [];
        const duplicateGroups: FineSkillDuplicateGroup[] = [];
        const doctorIssues: FineSkillDoctorIssue[] = [];

        const sortedSlugs = [...allSlugs].sort((a, b) => a.localeCompare(b));

        for (const slug of sortedSlugs) {
          const storeEntry = storeBySlug.get(slug);
          const builtinEntry = builtinBySlug.get(slug);
          const origin = storeEntry ? "managed" : builtinEntry ? "builtin" : "unmanaged";
          const canonicalEntry = storeEntry ?? builtinEntry ?? null;
          const canonicalRealPath = canonicalEntry?.realPath ?? null;
          const canonicalHash = canonicalEntry?.stats?.contentHash ?? null;

          const rawBindings = new Map<string, FineSkillTargetBinding>();
          const duplicateInstances: FineSkillDuplicateInstance[] = [];
          const seenDuplicateRealPaths = new Set<string>();

          for (const target of targets) {
            const targetEntry = targetEntriesByTarget.get(target.id)?.get(slug);
            const expectedPath = NodePath.join(target.resolvedDir, slug);

            if (!targetEntry) {
              rawBindings.set(target.id, {
                targetId: target.id,
                kind: "absent",
                path: expectedPath,
                linkTarget: null,
                pointsToStore: false,
                drifted: false,
                inheritedFromTargetId: null,
                contentHash: null,
                updatedAt: null,
              });
              continue;
            }

            if (targetEntry.brokenSymlink) {
              rawBindings.set(target.id, {
                targetId: target.id,
                kind: "broken-symlink",
                path: targetEntry.entryPath,
                linkTarget: targetEntry.linkTarget,
                pointsToStore: false,
                drifted: false,
                inheritedFromTargetId: null,
                contentHash: null,
                updatedAt: null,
              });
              doctorIssues.push({
                id: `broken-symlink:${target.id}:${slug}`,
                kind: "broken-symlink",
                severity: "error",
                slug,
                targetId: target.id,
                path: targetEntry.entryPath,
                message: `${target.label} contains a broken symlink pointing to ${targetEntry.linkTarget ?? "unknown target"}.`,
                fixable: true,
              });
              continue;
            }

            const isCanonicalStoreDirectory =
              !targetEntry.isSymlink &&
              targetEntry.realPath !== null &&
              canonicalRealPath !== null &&
              targetEntry.realPath === canonicalRealPath;

            if (isCanonicalStoreDirectory) {
              rawBindings.set(target.id, {
                targetId: target.id,
                kind: "symlink",
                path: targetEntry.entryPath,
                linkTarget: null,
                pointsToStore: true,
                drifted: false,
                inheritedFromTargetId: null,
                contentHash: targetEntry.stats?.contentHash ?? null,
                updatedAt: targetEntry.stats?.updatedAt ?? null,
              });
              continue;
            }

            const pointsToManagedStore =
              targetEntry.isSymlink &&
              targetEntry.realPath !== null &&
              (targetEntry.realPath === canonicalRealPath ||
                targetEntry.realPath.startsWith(`${storeDirReal}${NodePath.sep}`) ||
                targetEntry.realPath.startsWith(`${builtinDirReal}${NodePath.sep}`));

            if (targetEntry.isSymlink) {
              rawBindings.set(target.id, {
                targetId: target.id,
                kind: "symlink",
                path: targetEntry.entryPath,
                linkTarget: targetEntry.linkTarget,
                pointsToStore: pointsToManagedStore,
                drifted: false,
                inheritedFromTargetId: null,
                contentHash: targetEntry.stats?.contentHash ?? null,
                updatedAt: targetEntry.stats?.updatedAt ?? null,
              });
              continue;
            }

            const entryHash = targetEntry.stats?.contentHash ?? null;
            const isCopyOfManaged = origin !== "unmanaged";
            const drifted =
              isCopyOfManaged &&
              canonicalHash !== null &&
              entryHash !== null &&
              entryHash !== canonicalHash;

            rawBindings.set(target.id, {
              targetId: target.id,
              kind: isCopyOfManaged ? "copy" : "external",
              path: targetEntry.entryPath,
              linkTarget: null,
              pointsToStore: false,
              drifted,
              inheritedFromTargetId: null,
              contentHash: entryHash,
              updatedAt: targetEntry.stats?.updatedAt ?? null,
            });

            const dedupeKey = targetEntry.realPath ?? targetEntry.entryPath;
            if (!seenDuplicateRealPaths.has(dedupeKey) && entryHash) {
              seenDuplicateRealPaths.add(dedupeKey);
              duplicateInstances.push({
                targetId: target.id,
                targetLabel: target.label,
                path: targetEntry.entryPath,
                contentHash: entryHash,
                updatedAt: targetEntry.stats?.updatedAt ?? null,
                fileCount: targetEntry.stats?.fileCount ?? 0,
              });
            }

            if (isCopyOfManaged && target.followsSymlinks) {
              doctorIssues.push({
                id: `${drifted ? "copy-drift" : "duplicate-copy"}:${target.id}:${slug}`,
                kind: drifted ? "copy-drift" : "duplicate-copy",
                severity: "warning",
                slug,
                targetId: target.id,
                path: targetEntry.entryPath,
                message: drifted
                  ? `${target.label} has a local copy of '${slug}' that drifted from the central store.`
                  : `${target.label} holds a duplicated directory copy of '${slug}' instead of a symlink.`,
                fixable: true,
              });
            } else if (drifted) {
              doctorIssues.push({
                id: `copy-drift:${target.id}:${slug}`,
                kind: "copy-drift",
                severity: "warning",
                slug,
                targetId: target.id,
                path: targetEntry.entryPath,
                message: `${target.label} copy of '${slug}' is out of sync with the central store.`,
                fixable: true,
              });
            }
          }

          // Second pass: mark inherited visibility and detect shadowed duplicates.
          const finalBindings: FineSkillTargetBinding[] = [];
          for (const target of targets) {
            const binding = rawBindings.get(target.id);
            if (!binding) continue;

            const activeCompatibleIds = target.compatibleTargetIds.filter((compatId) => {
              const compatBinding = rawBindings.get(compatId);
              return (
                compatBinding !== undefined &&
                (compatBinding.kind === "symlink" ||
                  compatBinding.kind === "copy" ||
                  compatBinding.kind === "external")
              );
            });

            if (binding.kind === "absent" && activeCompatibleIds.length > 0) {
              finalBindings.push({
                ...binding,
                kind: "inherited",
                inheritedFromTargetId: activeCompatibleIds[0] ?? null,
              });
              continue;
            }

            if (
              (binding.kind === "symlink" ||
                binding.kind === "copy" ||
                binding.kind === "external") &&
              activeCompatibleIds.length > 0
            ) {
              const firstCompat = targets.find((t) => t.id === activeCompatibleIds[0]);
              // Only warn when the paths are physically distinct directories.
              if (firstCompat && firstCompat.resolvedDir !== target.resolvedDir) {
                doctorIssues.push({
                  id: `shadowed-duplicate:${target.id}:${slug}`,
                  kind: "shadowed-duplicate",
                  severity: "warning",
                  slug,
                  targetId: target.id,
                  path: binding.path,
                  message: `${target.label} already sees '${slug}' via ${firstCompat.label}; having a separate link in ${target.label} may cause duplicate entries.`,
                  fixable: false,
                });
              }
            }

            finalBindings.push(binding);
          }

          // Determine representative metadata for the skill record.
          const firstExternalEntry =
            canonicalEntry ??
            targets
              .map((target) => targetEntriesByTarget.get(target.id)?.get(slug))
              .find((entry) => entry && !entry.brokenSymlink && entry.stats) ??
            null;

          const stats = firstExternalEntry?.stats ?? null;
          const fm = stats?.frontmatter;

          if (stats && fm && !fm.valid) {
            doctorIssues.push({
              id: `malformed-skill:${slug}`,
              kind: "malformed-skill",
              severity: "warning",
              slug,
              targetId: null,
              path: firstExternalEntry?.entryPath ?? NodePath.join(config.storeDir, slug),
              message: fm.error ?? "Invalid SKILL.md frontmatter.",
              fixable: false,
            });
          }

          // Build duplicate/adopt group if there are unmanaged copies or multiple copies.
          const allCopyHashes = new Set<string>(duplicateInstances.map((i) => i.contentHash));
          if (canonicalHash && duplicateInstances.length > 0) {
            allCopyHashes.add(canonicalHash);
          }
          const hasConflict = allCopyHashes.size > 1;

          if (
            (origin === "unmanaged" && duplicateInstances.length > 0) ||
            (origin === "managed" && duplicateInstances.length > 0)
          ) {
            duplicateGroups.push({
              slug,
              name: fm?.name ?? slug,
              alreadyInStore: origin === "managed",
              identical: !hasConflict,
              instances: duplicateInstances,
            });
          }

          skills.push({
            slug,
            name: fm?.name ?? slug,
            description: fm?.description ?? "",
            origin,
            canonicalPath: firstExternalEntry?.entryPath ?? null,
            contentHash: stats?.contentHash ?? null,
            fileCount: stats?.fileCount ?? 0,
            updatedAt: stats?.updatedAt ?? null,
            userInvocable: fm?.userInvocable ?? true,
            userInvocationOnly: fm?.userInvocationOnly ?? false,
            frontmatterValid: fm?.valid ?? false,
            frontmatterError: fm?.error ?? null,
            duplicateCount: duplicateInstances.length,
            hasConflict,
            bindings: finalBindings,
          });
        }

        return {
          scope: input.scope,
          workspaceRoot: input.workspaceRoot,
          config,
          builtinHarnessDir,
          targets: targets.map(
            ({ projectRelativeDirNormalized: _ignored, ...publicTarget }) => publicTarget,
          ),
          skills,
          duplicateGroups,
          doctorIssues,
          backupDir: backupBaseDir,
        };
      },
      catch: (cause) =>
        new FineSkillsOperationError({
          operation: "scan-overview",
          targetPath: config.storeDir,
          cause,
        }),
    });
  });

  const getOverview = Effect.fn("FineSkillsService.getOverview")(function* (
    input: FineSkillsOverviewInput,
  ): Effect.fn.Return<FineSkillsOverviewResult, FineSkillsServiceError> {
    const resolved = yield* resolveScopeAndWorkspace(input);
    return yield* buildOverview(resolved);
  });

  const getSkillDetail = Effect.fn("FineSkillsService.getSkillDetail")(function* (
    input: FineSkillDetailInput,
  ): Effect.fn.Return<FineSkillDetailResult, FineSkillsServiceError> {
    const safeSlug = sanitizeSkillSlug(input.slug);
    if (!safeSlug) {
      return yield* new FineSkillsValidationError({
        field: "slug",
        reason: "Skill slug contains illegal path characters.",
      });
    }
    const resolved = yield* resolveScopeAndWorkspace(input);
    const overview = yield* buildOverview(resolved);
    const record = overview.skills.find((s) => s.slug === safeSlug);

    const candidatePath = input.sourcePath?.trim()
      ? NodePath.resolve(input.sourcePath.trim())
      : record?.canonicalPath;

    if (!candidatePath) {
      return yield* new FineSkillsValidationError({
        field: "slug",
        reason: `Skill '${safeSlug}' was not found.`,
      });
    }

    // Ensure sourcePath belongs to either storeDir, builtinHarnessDir, or one of the target dirs.
    const allowedRoots = [
      overview.config.storeDir,
      overview.builtinHarnessDir,
      ...overview.targets.map((t) => t.resolvedDir),
    ].map((dir) => NodePath.resolve(dir));
    const normalizedCandidate = NodePath.resolve(candidatePath);
    const isAllowed = allowedRoots.some(
      (root) =>
        normalizedCandidate === root || normalizedCandidate.startsWith(`${root}${NodePath.sep}`),
    );
    if (!isAllowed) {
      return yield* new FineSkillsValidationError({
        field: "sourcePath",
        reason: "Path is outside configured skill directories.",
      });
    }

    return yield* Effect.tryPromise({
      try: async () => {
        const filesRaw = await collectFilesRecursive(normalizedCandidate);
        const files: FineSkillFileEntry[] = filesRaw.map((f) => ({
          relativePath: f.relativePath,
          sizeBytes: f.sizeBytes,
        }));
        const skillMdEntry = filesRaw.find((f) => f.relativePath === "SKILL.md");
        let content = "";
        let fm: ParsedFrontmatter = {
          userInvocable: true,
          userInvocationOnly: false,
          valid: false,
          error: "Missing SKILL.md file.",
        };
        if (skillMdEntry) {
          const buf = await NodeFSP.readFile(skillMdEntry.absolutePath);
          content = buf.subarray(0, MAX_SKILL_MD_PREVIEW_BYTES).toString("utf8");
          fm = parseSkillMarkdownFrontmatter(content);
        }

        return {
          slug: safeSlug,
          name: fm.name ?? record?.name ?? safeSlug,
          description: fm.description ?? record?.description ?? "",
          sourcePath: normalizedCandidate,
          skillMdPath: skillMdEntry?.absolutePath ?? null,
          content,
          files,
          frontmatterValid: fm.valid,
          frontmatterError: fm.error,
        };
      },
      catch: (cause) =>
        new FineSkillsOperationError({
          operation: "read-detail",
          targetPath: normalizedCandidate,
          cause,
        }),
    });
  });

  const updateConfig = Effect.fn("FineSkillsService.updateConfig")(function* (
    input: FineSkillsConfigUpdateInput,
  ): Effect.fn.Return<FineSkillsOverviewResult, FineSkillsServiceError> {
    const resolved = yield* resolveScopeAndWorkspace(input);
    const current = yield* readConfig();
    const nextStoreDir =
      input.storeDir !== undefined
        ? input.storeDir.trim()
          ? expandHomeDirectory(input.storeDir, homeDir)
          : defaultStoreDir
        : current.storeDir;

    const nextConfig: FineSkillsConfig = {
      ...current,
      storeDir: nextStoreDir,
      defaultSyncMode: input.defaultSyncMode ?? current.defaultSyncMode,
    };
    yield* writeConfig(nextConfig);
    return yield* buildOverview(resolved);
  });

  const upsertCustomTarget = Effect.fn("FineSkillsService.upsertCustomTarget")(function* (
    input: FineSkillsTargetUpsertInput,
  ): Effect.fn.Return<FineSkillsOverviewResult, FineSkillsServiceError> {
    const resolved = yield* resolveScopeAndWorkspace(input);
    const current = yield* readConfig();
    const generatedId = slugifyTargetId(input.id ?? input.label);
    if (!generatedId) {
      return yield* new FineSkillsValidationError({
        field: "label",
        reason: "Target identifier could not be derived from label.",
      });
    }
    if (BUILTIN_TARGET_IDS.has(generatedId)) {
      return yield* new FineSkillsValidationError({
        field: "id",
        reason: `Target id '${generatedId}' is reserved by a built-in provider.`,
      });
    }

    const expandedUserDir = expandHomeDirectory(input.userDir, homeDir);
    const cleanProjectRel = input.projectRelativeDir.trim().replace(/^\/+/, "");
    if (cleanProjectRel.includes("..") || NodePath.isAbsolute(cleanProjectRel)) {
      return yield* new FineSkillsValidationError({
        field: "projectRelativeDir",
        reason: "Project directory must be a relative path inside the workspace.",
      });
    }

    const entry: FineSkillCustomTargetConfig = {
      id: generatedId,
      label: input.label.trim(),
      userDir: expandedUserDir,
      projectRelativeDir: cleanProjectRel,
      followsSymlinks: input.followsSymlinks ?? true,
    };

    const nextTargets = [...current.customTargets.filter((t) => t.id !== generatedId), entry];
    yield* writeConfig({ ...current, customTargets: nextTargets });
    return yield* buildOverview(resolved);
  });

  const deleteCustomTarget = Effect.fn("FineSkillsService.deleteCustomTarget")(function* (
    input: FineSkillsTargetDeleteInput,
  ): Effect.fn.Return<FineSkillsOverviewResult, FineSkillsServiceError> {
    const resolved = yield* resolveScopeAndWorkspace(input);
    if (BUILTIN_TARGET_IDS.has(input.targetId)) {
      return yield* new FineSkillsValidationError({
        field: "targetId",
        reason: "Built-in provider targets cannot be deleted.",
      });
    }
    const current = yield* readConfig();
    const nextTargets = current.customTargets.filter((t) => t.id !== input.targetId);
    yield* writeConfig({ ...current, customTargets: nextTargets });
    return yield* buildOverview(resolved);
  });

  const toggleTarget = Effect.fn("FineSkillsService.toggleTarget")(function* (
    input: FineSkillToggleTargetInput,
  ): Effect.fn.Return<FineSkillsOverviewResult, FineSkillsServiceError> {
    const safeSlug = sanitizeSkillSlug(input.slug);
    if (!safeSlug) {
      return yield* new FineSkillsValidationError({
        field: "slug",
        reason: "Skill slug is invalid.",
      });
    }
    const resolved = yield* resolveScopeAndWorkspace(input);
    const overview = yield* buildOverview(resolved);
    const skill = overview.skills.find((s) => s.slug === safeSlug);
    if (!skill) {
      return yield* new FineSkillsValidationError({
        field: "slug",
        reason: `Skill '${safeSlug}' does not exist.`,
      });
    }

    const targetMap = new Map(overview.targets.map((t) => [t.id, t]));
    const chosenTargets: FineSkillTarget[] = [];
    for (const targetId of input.targetIds) {
      const found = targetMap.get(targetId);
      if (!found) {
        return yield* new FineSkillsValidationError({
          field: "targetIds",
          reason: `Unknown target '${targetId}'.`,
        });
      }
      chosenTargets.push(found);
    }

    for (const target of chosenTargets) {
      if (
        !input.enabled &&
        NodePath.resolve(target.resolvedDir) === NodePath.resolve(overview.config.storeDir)
      ) {
        return yield* new FineSkillsValidationError({
          field: "targetIds",
          reason: `Target '${target.label}' is currently configured as the central skills store directory.`,
        });
      }
    }

    const timestampTag = DateTime.formatIso(yield* DateTime.now).replace(/[:.]/g, "-");
    const backupDir = NodePath.join(backupBaseDir, timestampTag);

    yield* Effect.tryPromise({
      try: async () => {
        let canonicalSourcePath = skill.canonicalPath;
        if (input.enabled && skill.origin === "unmanaged") {
          // Auto-adopt into the central store first so every synced link shares one SSOT.
          const storeDest = resolveChildInside(overview.config.storeDir, safeSlug);
          if (!storeDest || !canonicalSourcePath) {
            throw new Error(`Cannot resolve store path for skill '${safeSlug}'.`);
          }
          await NodeFSP.mkdir(overview.config.storeDir, { recursive: true });
          await NodeFSP.cp(canonicalSourcePath, storeDest, { recursive: true, force: true });
          const oldSource = canonicalSourcePath;
          canonicalSourcePath = storeDest;
          // Convert the original unmanaged location into a symlink pointing to the central store.
          const originalReal = await safeRealpath(oldSource);
          const storeReal = await safeRealpath(storeDest);
          if (originalReal !== storeReal) {
            await backupAndRemovePath(oldSource, backupDir, `origin--${safeSlug}`);
            await createDirectorySymlink(storeDest, oldSource, platform);
          }
        }

        for (const target of chosenTargets) {
          if (resolved.scope === "project" && !target.projectRelativeDir) continue;
          const linkPath = resolveChildInside(target.resolvedDir, safeSlug);
          if (!linkPath) continue;

          if (!input.enabled) {
            await backupAndRemovePath(linkPath, backupDir, `${target.id}--${safeSlug}`);
            if (
              resolved.scope === "project" &&
              resolved.workspaceRoot &&
              target.projectRelativeDir
            ) {
              await updateWorkspaceGitExclude(
                resolved.workspaceRoot,
                `${target.projectRelativeDir}/${safeSlug}`,
                "remove",
              );
            }
            continue;
          }

          if (!canonicalSourcePath) continue;

          const requestedMode: FineSkillSyncMode =
            input.syncMode ??
            (!target.followsSymlinks && resolved.scope === "user"
              ? "copy"
              : overview.config.defaultSyncMode);

          const targetReal = await safeRealpath(linkPath);
          const sourceReal = await safeRealpath(canonicalSourcePath);
          if (targetReal && sourceReal && targetReal === sourceReal) {
            // Already linked or pointing to the exact canonical directory.
            continue;
          }

          await backupAndRemovePath(linkPath, backupDir, `${target.id}--${safeSlug}`);
          if (requestedMode === "copy") {
            await NodeFSP.mkdir(NodePath.dirname(linkPath), { recursive: true });
            await NodeFSP.cp(canonicalSourcePath, linkPath, { recursive: true, force: true });
          } else {
            await createDirectorySymlink(canonicalSourcePath, linkPath, platform);
          }

          if (resolved.scope === "project" && resolved.workspaceRoot && target.projectRelativeDir) {
            await updateWorkspaceGitExclude(
              resolved.workspaceRoot,
              `${target.projectRelativeDir}/${safeSlug}`,
              "add",
            );
          }
        }
      },
      catch: (cause) =>
        new FineSkillsOperationError({
          operation: "toggle-target",
          targetPath: overview.config.storeDir,
          cause,
        }),
    });

    yield* triggerProviderRefresh();
    return yield* buildOverview(resolved);
  });

  const adoptSkills = Effect.fn("FineSkillsService.adoptSkills")(function* (
    input: FineSkillAdoptInput,
  ): Effect.fn.Return<FineSkillAdoptResult, FineSkillsServiceError> {
    const resolved = yield* resolveScopeAndWorkspace(input);
    const overview = yield* buildOverview(resolved);
    const convertDuplicates = input.convertDuplicatesToSymlink ?? true;
    const syncAllDetected = input.syncAllDetectedTargets ?? false;

    const requestedSlugs: string[] = [];
    if (input.slug) {
      const clean = sanitizeSkillSlug(input.slug);
      if (!clean) {
        return yield* new FineSkillsValidationError({
          field: "slug",
          reason: "Skill slug is invalid.",
        });
      }
      requestedSlugs.push(clean);
    } else if (input.slugs && input.slugs.length > 0) {
      for (const raw of input.slugs) {
        const clean = sanitizeSkillSlug(raw);
        if (!clean) {
          return yield* new FineSkillsValidationError({
            field: "slugs",
            reason: `Skill slug '${raw}' is invalid.`,
          });
        }
        requestedSlugs.push(clean);
      }
    } else {
      // Bulk adopt/dedupe: only auto-process non-conflicting duplicate groups safely.
      for (const group of overview.duplicateGroups) {
        if (group.identical) {
          requestedSlugs.push(group.slug);
        }
      }
    }

    const timestampTag = DateTime.formatIso(yield* DateTime.now).replace(/[:.]/g, "-");
    const backupDir = NodePath.join(backupBaseDir, timestampTag);
    const targetById = new Map(overview.targets.map((t) => [t.id, t]));

    const outcome = yield* Effect.tryPromise({
      try: async () => {
        await NodeFSP.mkdir(overview.config.storeDir, { recursive: true });
        const adoptedSlugs: string[] = [];
        let replacedCopies = 0;
        let usedBackup = false;

        for (const slug of requestedSlugs) {
          const group = overview.duplicateGroups.find((g) => g.slug === slug);
          if (!group || group.instances.length === 0) continue;

          const storeDest = resolveChildInside(overview.config.storeDir, slug);
          if (!storeDest) continue;

          // Choose the canonical source: explicit preferredSourcePath > existing store > newest instance.
          let chosenSourcePath: string | null = null;
          if (input.preferredSourcePath?.trim() && requestedSlugs.length === 1) {
            const requestedAbs = NodePath.resolve(input.preferredSourcePath.trim());
            const matched =
              requestedAbs === NodePath.resolve(storeDest) ||
              group.instances.some((inst) => NodePath.resolve(inst.path) === requestedAbs);
            if (matched) {
              chosenSourcePath = requestedAbs;
            }
          }

          if (!chosenSourcePath) {
            if (group.alreadyInStore && (await pathExists(storeDest))) {
              chosenSourcePath = storeDest;
            } else {
              const sortedInstances = [...group.instances].sort((a, b) => {
                const ta = a.updatedAt ? Date.parse(a.updatedAt) : 0;
                const tb = b.updatedAt ? Date.parse(b.updatedAt) : 0;
                return tb - ta;
              });
              chosenSourcePath = sortedInstances[0]?.path ?? null;
            }
          }

          if (!chosenSourcePath) continue;

          const storeReal = await safeRealpath(storeDest);
          const chosenReal = await safeRealpath(chosenSourcePath);
          if (chosenReal !== storeReal) {
            if (await pathExists(storeDest)) {
              const backed = await backupAndRemovePath(storeDest, backupDir, `store--${slug}`);
              if (backed) usedBackup = true;
            }
            await NodeFSP.cp(chosenSourcePath, storeDest, { recursive: true, force: true });
          }

          adoptedSlugs.push(slug);

          if (convertDuplicates) {
            const processedPaths = new Set<string>();
            for (const inst of group.instances) {
              const instAbs = NodePath.resolve(inst.path);
              if (processedPaths.has(instAbs)) continue;
              processedPaths.add(instAbs);

              const instReal = await safeRealpath(instAbs);
              const canonicalRealNow = await safeRealpath(storeDest);
              if (instReal && canonicalRealNow && instReal === canonicalRealNow) continue;

              const target = targetById.get(inst.targetId);
              const backed = await backupAndRemovePath(
                instAbs,
                backupDir,
                `${inst.targetId}--${slug}`,
              );
              if (backed) usedBackup = true;

              if (target && !target.followsSymlinks && resolved.scope === "user") {
                await NodeFSP.cp(storeDest, instAbs, { recursive: true, force: true });
              } else {
                await createDirectorySymlink(storeDest, instAbs, platform);
              }
              replacedCopies += 1;

              if (
                resolved.scope === "project" &&
                resolved.workspaceRoot &&
                target?.projectRelativeDir
              ) {
                await updateWorkspaceGitExclude(
                  resolved.workspaceRoot,
                  `${target.projectRelativeDir}/${slug}`,
                  "add",
                );
              }
            }
          }

          if (syncAllDetected) {
            for (const target of overview.targets) {
              if (!target.detected || !target.followsSymlinks) continue;
              if (resolved.scope === "project" && !target.projectRelativeDir) continue;
              const linkPath = resolveChildInside(target.resolvedDir, slug);
              if (!linkPath) continue;
              if (await pathExists(linkPath)) continue;
              await createDirectorySymlink(storeDest, linkPath, platform);
              if (
                resolved.scope === "project" &&
                resolved.workspaceRoot &&
                target.projectRelativeDir
              ) {
                await updateWorkspaceGitExclude(
                  resolved.workspaceRoot,
                  `${target.projectRelativeDir}/${slug}`,
                  "add",
                );
              }
            }
          }
        }

        return {
          adoptedSlugs,
          replacedCopies,
          backupPath: usedBackup ? backupDir : null,
        };
      },
      catch: (cause) =>
        new FineSkillsOperationError({
          operation: "adopt",
          targetPath: overview.config.storeDir,
          cause,
        }),
    });

    yield* triggerProviderRefresh();
    const nextOverview = yield* buildOverview(resolved);
    return {
      ...outcome,
      overview: nextOverview,
    };
  });

  const deleteSkill = Effect.fn("FineSkillsService.deleteSkill")(function* (
    input: FineSkillDeleteInput,
  ): Effect.fn.Return<FineSkillsOverviewResult, FineSkillsServiceError> {
    const safeSlug = sanitizeSkillSlug(input.slug);
    if (!safeSlug) {
      return yield* new FineSkillsValidationError({
        field: "slug",
        reason: "Skill slug is invalid.",
      });
    }
    const resolved = yield* resolveScopeAndWorkspace(input);
    const overview = yield* buildOverview(resolved);
    const skill = overview.skills.find((s) => s.slug === safeSlug);
    if (!skill) {
      return yield* new FineSkillsValidationError({
        field: "slug",
        reason: `Skill '${safeSlug}' does not exist.`,
      });
    }
    if (skill.origin === "builtin") {
      return yield* new FineSkillsValidationError({
        field: "slug",
        reason: "Built-in FineCode Harness skills are read-only and cannot be deleted.",
      });
    }

    const timestampTag = DateTime.formatIso(yield* DateTime.now).replace(/[:.]/g, "-");
    const backupDir = NodePath.join(backupBaseDir, timestampTag);
    const removeLinks = input.removeTargetLinks ?? true;
    const targetById = new Map(overview.targets.map((t) => [t.id, t]));

    yield* Effect.tryPromise({
      try: async () => {
        if (removeLinks) {
          for (const binding of skill.bindings) {
            if (
              binding.kind === "symlink" ||
              binding.kind === "broken-symlink" ||
              binding.kind === "copy" ||
              binding.kind === "external"
            ) {
              await backupAndRemovePath(
                binding.path,
                backupDir,
                `delete-${binding.targetId}--${safeSlug}`,
              );
              const target = targetById.get(binding.targetId);
              if (
                resolved.scope === "project" &&
                resolved.workspaceRoot &&
                target?.projectRelativeDir
              ) {
                await updateWorkspaceGitExclude(
                  resolved.workspaceRoot,
                  `${target.projectRelativeDir}/${safeSlug}`,
                  "remove",
                );
              }
            }
          }
        }

        if (skill.origin === "managed") {
          const storeDest = resolveChildInside(overview.config.storeDir, safeSlug);
          if (storeDest && (await pathExists(storeDest))) {
            await backupAndRemovePath(storeDest, backupDir, `delete-store--${safeSlug}`);
          }
        }
      },
      catch: (cause) =>
        new FineSkillsOperationError({
          operation: "delete",
          targetPath: overview.config.storeDir,
          cause,
        }),
    });

    yield* triggerProviderRefresh();
    return yield* buildOverview(resolved);
  });

  const fixDoctorIssues = Effect.fn("FineSkillsService.fixDoctorIssues")(function* (
    input: FineSkillDoctorFixInput,
  ): Effect.fn.Return<FineSkillDoctorFixResult, FineSkillsServiceError> {
    const resolved = yield* resolveScopeAndWorkspace(input);
    const overview = yield* buildOverview(resolved);

    const candidates = overview.doctorIssues.filter((issue) => {
      if (!issue.fixable) return false;
      if (input.issueId && issue.id !== input.issueId) return false;
      if (input.kind && issue.kind !== input.kind) return false;
      return true;
    });

    const timestampTag = DateTime.formatIso(yield* DateTime.now).replace(/[:.]/g, "-");
    const backupDir = NodePath.join(backupBaseDir, timestampTag);
    const skillBySlug = new Map(overview.skills.map((s) => [s.slug, s]));
    const targetById = new Map(overview.targets.map((t) => [t.id, t]));

    const result = yield* Effect.tryPromise({
      try: async () => {
        let fixedCount = 0;
        let usedBackup = false;

        for (const issue of candidates) {
          if (issue.kind === "broken-symlink") {
            try {
              const st = await NodeFSP.lstat(issue.path);
              if (st.isSymbolicLink()) {
                await NodeFSP.unlink(issue.path);
                fixedCount += 1;
              }
            } catch {
              // Already removed.
            }
            continue;
          }

          if (issue.kind === "duplicate-copy" || issue.kind === "copy-drift") {
            const skill = skillBySlug.get(issue.slug);
            const canonical = skill?.canonicalPath;
            if (!canonical || !(await pathExists(canonical))) continue;

            const backed = await backupAndRemovePath(
              issue.path,
              backupDir,
              `doctor-${issue.targetId ?? "target"}--${issue.slug}`,
            );
            if (backed) usedBackup = true;

            const target = issue.targetId ? targetById.get(issue.targetId) : undefined;
            if (target && !target.followsSymlinks && resolved.scope === "user") {
              await NodeFSP.cp(canonical, issue.path, { recursive: true, force: true });
            } else {
              await createDirectorySymlink(canonical, issue.path, platform);
            }
            fixedCount += 1;
          }
        }

        return {
          fixedCount,
          backupPath: usedBackup ? backupDir : null,
        };
      },
      catch: (cause) =>
        new FineSkillsOperationError({
          operation: "doctor-fix",
          targetPath: overview.config.storeDir,
          cause,
        }),
    });

    if (result.fixedCount > 0) {
      yield* triggerProviderRefresh();
    }
    const nextOverview = yield* buildOverview(resolved);
    return {
      ...result,
      overview: nextOverview,
    };
  });

  return FineSkillsService.of({
    getOverview,
    getSkillDetail,
    updateConfig,
    upsertCustomTarget,
    deleteCustomTarget,
    toggleTarget,
    adoptSkills,
    deleteSkill,
    fixDoctorIssues,
  });
});

export const layer = Layer.effect(FineSkillsService, makeFineSkillsService());
