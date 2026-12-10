// @effect-diagnostics nodeBuiltinImport:off -- homedir resolves ~/.finecode/daily-workflows when no explicit homeDir is supplied.
import * as NodeOS from "node:os";

import {
  type FineDailyWorkflowDetailResult,
  type FineDailyWorkflowFileEntry,
  type FineDailyWorkflowListResult,
  type FineDailyWorkflowMetaEntry,
  type FineDailyWorkflowSourceDir,
  type FineDailyWorkflowSourceKind,
  type FineDailyWorkflowStatus,
  type FineDailyWorkflowSummary,
} from "@t3tools/contracts";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { parse as parseYaml } from "yaml";

import * as ServerConfig from "../config.ts";

const WORKFLOW_FILENAME = "workflow.md";
const DEFAULT_DIAGRAM_FILENAME = "flowchart.svg";
const README_FILENAME = "README.md";
const RELATIVE_REPO_WORKFLOWS_SUBPATH = ["docs", "finecode", "daily-workflows"] as const;
const MAX_ANCESTOR_DEPTH = 6;
const MAX_SUMMARY_LENGTH = 220;

const KNOWN_FRONTMATTER_KEYS = new Set([
  "id",
  "name",
  "status",
  "version",
  "category",
  "triggers",
  "baseBranch",
  "deployTarget",
  "diagram",
  "modules",
  "mcpTools",
]);

const VALID_STATUSES = new Set<FineDailyWorkflowStatus>([
  "draft",
  "designed",
  "implemented",
  "self-iterating",
]);

export class FineDailyWorkflowValidationError extends Schema.TaggedError<FineDailyWorkflowValidationError>()(
  "FineDailyWorkflowValidationError",
  {
    field: Schema.String,
    detail: Schema.String,
  },
) {}

export class FineDailyWorkflowOperationError extends Schema.TaggedError<FineDailyWorkflowOperationError>()(
  "FineDailyWorkflowOperationError",
  {
    operation: Schema.String,
    detail: Schema.String,
  },
) {}

export type FineDailyWorkflowServiceError =
  | FineDailyWorkflowValidationError
  | FineDailyWorkflowOperationError;

export interface FineDailyWorkflowQueryContext {
  readonly workspaceRoots?: ReadonlyArray<string>;
}

export class FineDailyWorkflowsService extends Context.Service<
  FineDailyWorkflowsService,
  {
    readonly listWorkflows: (
      context?: FineDailyWorkflowQueryContext,
    ) => Effect.Effect<FineDailyWorkflowListResult, FineDailyWorkflowServiceError>;
    readonly getWorkflowDetail: (
      id: string,
      context?: FineDailyWorkflowQueryContext,
    ) => Effect.Effect<FineDailyWorkflowDetailResult, FineDailyWorkflowServiceError>;
  }
>()("t3/finecode/FineDailyWorkflowsService") {}

export interface FineDailyWorkflowsServiceOptions {
  readonly homeDir?: string;
  readonly envDir?: string | null;
  readonly bundledDir?: string | null;
  readonly searchRoots?: ReadonlyArray<string>;
}

interface ParsedFrontmatter {
  readonly data: Record<string, unknown>;
  readonly body: string;
}

function splitFrontmatter(raw: string): ParsedFrontmatter {
  const normalized = raw.replace(/\r\n/g, "\n");
  const match = normalized.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!match) {
    return { data: {}, body: normalized };
  }
  const yamlBlock = match[1] ?? "";
  const body = normalized.slice(match[0].length);
  try {
    const parsed: unknown = parseYaml(yamlBlock);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { data: parsed as Record<string, unknown>, body };
    }
  } catch {
    // Keep body readable even if frontmatter YAML has a syntax glitch.
  }
  return { data: {}, body };
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function asStringArray(value: unknown): ReadonlyArray<string> {
  if (!Array.isArray(value)) return [];
  const items: Array<string> = [];
  for (const entry of value) {
    const text = asNonEmptyString(entry);
    if (text) items.push(text);
  }
  return items;
}

function parseStatus(value: unknown): FineDailyWorkflowStatus {
  const text = asNonEmptyString(value);
  if (text && VALID_STATUSES.has(text as FineDailyWorkflowStatus)) {
    return text as FineDailyWorkflowStatus;
  }
  return "draft";
}

function formatMetaValue(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    const parts = value.map((item) => formatMetaValue(item)).filter((v): v is string => v !== null);
    return parts.length > 0 ? parts.join(", ") : null;
  }
  return null;
}

function extractFirstHeading(body: string): string | null {
  for (const line of body.split("\n")) {
    const match = line.match(/^#\s+(.+?)\s*$/);
    if (match?.[1]) return match[1].trim();
  }
  return null;
}

function extractFirstParagraphSummary(body: string): string | null {
  const lines = body.split("\n");
  const paragraphLines: Array<string> = [];
  let inCodeBlock = false;
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith("```")) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;
    if (trimmed.length === 0) {
      if (paragraphLines.length > 0) break;
      continue;
    }
    if (
      trimmed.startsWith("#") ||
      trimmed.startsWith("![") ||
      trimmed.startsWith("---") ||
      trimmed.startsWith("|") ||
      trimmed.startsWith(">")
    ) {
      if (paragraphLines.length > 0) break;
      continue;
    }
    paragraphLines.push(trimmed);
  }
  if (paragraphLines.length === 0) return null;
  const plain = paragraphLines
    .join(" ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return null;
  if (plain.length <= MAX_SUMMARY_LENGTH) return plain;
  return `${plain.slice(0, MAX_SUMMARY_LENGTH - 1).trimEnd()}…`;
}

function stripEmbeddedFlowchartSection(body: string, diagramRelativePath: string): string {
  const escapedDiagram = diagramRelativePath
    .replace(/^\.\//, "")
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const sectionPattern = new RegExp(
    `(?:^|\\n)##\\s+[^\\n]*(?:流程图|flowchart)[^\\n]*\\n+!\\[[^\\]]*\\]\\((?:\\.\\/)?${escapedDiagram}\\)\\s*(?:\\n+---\\s*)?`,
    "iu",
  );
  if (sectionPattern.test(body)) {
    return body.replace(sectionPattern, "\n").trim();
  }
  const imagePattern = new RegExp(
    `(?:^|\\n)!\\[[^\\]]*\\]\\((?:\\.\\/)?${escapedDiagram}\\)\\s*(?:\\n|$)`,
    "iu",
  );
  return body.replace(imagePattern, "\n").trim();
}

function extractSvgDesc(svg: string): string | null {
  const match = svg.match(/<desc\b[^>]*>([\s\S]*?)<\/desc>/i);
  if (!match?.[1]) return null;
  const cleaned = match[1].replace(/\s+/g, " ").trim();
  return cleaned.length > 0 ? cleaned : null;
}

function parseDirOrderAndSlug(dirName: string): {
  readonly order: string | null;
  readonly slug: string;
} {
  const match = dirName.match(/^(\d+)[-_](.+)$/);
  if (match?.[1] && match[2]) {
    return { order: match[1], slug: match[2] };
  }
  return { order: null, slug: dirName };
}

function compareWorkflows(a: FineDailyWorkflowSummary, b: FineDailyWorkflowSummary): number {
  const aNum = a.order !== null ? Number(a.order) : Number.POSITIVE_INFINITY;
  const bNum = b.order !== null ? Number(b.order) : Number.POSITIVE_INFINITY;
  if (aNum !== bNum) return aNum - bNum;
  return a.slug.localeCompare(b.slug);
}

interface DiscoveredWorkflowEntry {
  readonly summary: FineDailyWorkflowSummary;
  readonly diagramRelativePath: string;
}

export const makeFineDailyWorkflowsService = Effect.fn("FineDailyWorkflowsService.make")(function* (
  options?: FineDailyWorkflowsServiceOptions,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const serverConfig = yield* ServerConfig.ServerConfig;

  const homeDir = options?.homeDir ?? NodeOS.homedir();
  const configuredEnvDir = yield* Config.option(Config.String("FINECODE_DAILY_WORKFLOWS_DIR")).pipe(
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  const envDir =
    options?.envDir !== undefined
      ? options.envDir
      : Option.match(configuredEnvDir, {
          onNone: () => null,
          onSome: (value) => value.trim() || null,
        });
  const bundledDir =
    options?.bundledDir !== undefined
      ? options.bundledDir
      : path.join(import.meta.dirname, "daily-workflows");

  const collectAncestorWorkflowDirs = (startDir: string): ReadonlyArray<string> => {
    const dirs: Array<string> = [];
    let current = path.resolve(startDir);
    for (let depth = 0; depth <= MAX_ANCESTOR_DEPTH; depth += 1) {
      dirs.push(path.join(current, ...RELATIVE_REPO_WORKFLOWS_SUBPATH));
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
    return dirs;
  };

  const resolveSourceCandidates = Effect.fn("FineDailyWorkflowsService.resolveSourceCandidates")(
    function* (context?: FineDailyWorkflowQueryContext) {
      const seen = new Set<string>();
      const candidates: Array<{
        readonly kind: FineDailyWorkflowSourceKind;
        readonly path: string;
      }> = [];

      const addCandidate = (
        kind: FineDailyWorkflowSourceKind,
        dirPath: string | null | undefined,
      ) => {
        if (!dirPath) return;
        const resolved = path.resolve(dirPath);
        if (seen.has(resolved)) return;
        seen.add(resolved);
        candidates.push({ kind, path: resolved });
      };

      addCandidate("env", envDir);
      addCandidate("user", path.join(homeDir, ".finecode", "daily-workflows"));

      for (const workspaceRoot of context?.workspaceRoots ?? []) {
        if (workspaceRoot.trim().length === 0) continue;
        addCandidate("workspace", path.join(workspaceRoot, ...RELATIVE_REPO_WORKFLOWS_SUBPATH));
      }

      const rootsToWalk = options?.searchRoots ?? [serverConfig.cwd, import.meta.dirname];
      for (const root of rootsToWalk) {
        for (const candidate of collectAncestorWorkflowDirs(root)) {
          addCandidate("workspace", candidate);
        }
      }

      addCandidate("bundled", bundledDir);

      const resolvedDirs: Array<FineDailyWorkflowSourceDir> = [];
      for (const candidate of candidates) {
        const exists = yield* fs.stat(candidate.path).pipe(
          Effect.map((stat) => stat.type === "Directory"),
          Effect.orElseSucceed(() => false),
        );
        if (exists || candidate.kind === "env" || candidate.kind === "user") {
          resolvedDirs.push({
            kind: candidate.kind,
            path: candidate.path,
            exists,
          });
        }
      }

      return resolvedDirs;
    },
  );

  const isPathInside = (parentDir: string, childPath: string): boolean => {
    const relative = path.relative(parentDir, childPath);
    return relative.length > 0 && !relative.startsWith("..") && !path.isAbsolute(relative);
  };

  const scanWorkflows = Effect.fn("FineDailyWorkflowsService.scanWorkflows")(function* (
    context?: FineDailyWorkflowQueryContext,
  ) {
    const sourceDirs = yield* resolveSourceCandidates(context);
    const byId = new Map<string, DiscoveredWorkflowEntry>();
    let primaryDirPath: string | null = null;
    let readmeMarkdown: string | null = null;

    for (const sourceDir of sourceDirs) {
      if (!sourceDir.exists) continue;
      if (primaryDirPath === null) {
        primaryDirPath = sourceDir.path;
      }

      if (readmeMarkdown === null) {
        const readmePath = path.join(sourceDir.path, README_FILENAME);
        const readmeContent = yield* fs.readFileString(readmePath).pipe(
          Effect.map((text) => text.trim()),
          Effect.orElseSucceed(() => null),
        );
        if (readmeContent) {
          readmeMarkdown = readmeContent;
        }
      }

      const entries = yield* fs
        .readDirectory(sourceDir.path)
        .pipe(Effect.orElseSucceed(() => [] as Array<string>));

      for (const entryName of entries) {
        if (entryName.startsWith(".")) continue;
        const entryDir = path.join(sourceDir.path, entryName);
        const isDir = yield* fs.stat(entryDir).pipe(
          Effect.map((stat) => stat.type === "Directory"),
          Effect.orElseSucceed(() => false),
        );
        if (!isDir) continue;

        const workflowFilePath = path.join(entryDir, WORKFLOW_FILENAME);
        const workflowStat = yield* fs.stat(workflowFilePath).pipe(Effect.option);
        if (Option.isNone(workflowStat) || workflowStat.value.type !== "File") continue;

        const rawMarkdown = yield* fs
          .readFileString(workflowFilePath)
          .pipe(Effect.orElseSucceed(() => null));
        if (rawMarkdown === null) continue;

        const { order, slug } = parseDirOrderAndSlug(entryName);
        const { data, body } = splitFrontmatter(rawMarkdown);
        const id = asNonEmptyString(data.id) ?? slug;
        if (byId.has(id)) continue;

        const diagramRelativePath =
          asNonEmptyString(data.diagram) ?? `./${DEFAULT_DIAGRAM_FILENAME}`;
        const candidateFlowchartPath = path.resolve(entryDir, diagramRelativePath);
        const safeFlowchartPath = isPathInside(entryDir, candidateFlowchartPath)
          ? candidateFlowchartPath
          : null;
        const hasFlowchart =
          safeFlowchartPath !== null
            ? yield* fs.stat(safeFlowchartPath).pipe(
                Effect.map((stat) => stat.type === "File"),
                Effect.orElseSucceed(() => false),
              )
            : false;

        const extraMeta: Array<FineDailyWorkflowMetaEntry> = [];
        for (const [key, value] of Object.entries(data)) {
          if (KNOWN_FRONTMATTER_KEYS.has(key)) continue;
          const formatted = formatMetaValue(value);
          if (formatted !== null) {
            extraMeta.push({ key, value: formatted });
          }
        }

        const updatedAt = Option.match(workflowStat.value.mtime, {
          onNone: () => null,
          onSome: (mtime) => DateTime.formatIso(DateTime.fromDateUnsafe(mtime)),
        });

        const summary: FineDailyWorkflowSummary = {
          id,
          slug,
          order,
          name: asNonEmptyString(data.name) ?? extractFirstHeading(body) ?? id,
          status: parseStatus(data.status),
          version: asFiniteNumber(data.version),
          category: asNonEmptyString(data.category),
          summary: extractFirstParagraphSummary(body),
          triggers: asStringArray(data.triggers),
          baseBranch: asNonEmptyString(data.baseBranch),
          deployTarget: asNonEmptyString(data.deployTarget),
          modules: asStringArray(data.modules),
          mcpTools: asStringArray(data.mcpTools),
          extraMeta,
          hasFlowchart,
          sourceKind: sourceDir.kind,
          dirPath: entryDir,
          workflowFilePath,
          flowchartFilePath: hasFlowchart ? safeFlowchartPath : null,
          updatedAt,
        };

        byId.set(id, { summary, diagramRelativePath });
      }
    }

    const workflows = Array.from(byId.values()).sort((a, b) =>
      compareWorkflows(a.summary, b.summary),
    );

    return {
      workflows,
      sourceDirs,
      primaryDirPath,
      readmeMarkdown,
    };
  });

  const listWorkflows = Effect.fn("FineDailyWorkflowsService.listWorkflows")(function* (
    context?: FineDailyWorkflowQueryContext,
  ): Effect.fn.Return<FineDailyWorkflowListResult, FineDailyWorkflowServiceError> {
    const scanned = yield* scanWorkflows(context);
    return {
      workflows: scanned.workflows.map((entry) => entry.summary),
      sourceDirs: scanned.sourceDirs,
      primaryDirPath: scanned.primaryDirPath,
      readmeMarkdown: scanned.readmeMarkdown,
    };
  });

  const getWorkflowDetail = Effect.fn("FineDailyWorkflowsService.getWorkflowDetail")(function* (
    id: string,
    context?: FineDailyWorkflowQueryContext,
  ): Effect.fn.Return<FineDailyWorkflowDetailResult, FineDailyWorkflowServiceError> {
    const trimmedId = id.trim();
    if (trimmedId.length === 0) {
      return yield* new FineDailyWorkflowValidationError({
        field: "id",
        detail: "Workflow id is required.",
      });
    }

    const scanned = yield* scanWorkflows(context);
    const entry = scanned.workflows.find((item) => item.summary.id === trimmedId);
    if (!entry) {
      return yield* new FineDailyWorkflowValidationError({
        field: "id",
        detail: `Daily workflow "${trimmedId}" was not found.`,
      });
    }

    const rawMarkdown = yield* fs.readFileString(entry.summary.workflowFilePath).pipe(
      Effect.mapError(
        (cause) =>
          new FineDailyWorkflowOperationError({
            operation: "readWorkflowMarkdown",
            detail: String(cause),
          }),
      ),
    );

    const { body } = splitFrontmatter(rawMarkdown);

    let flowchartSvg: string | null = null;
    let flowchartDesc: string | null = null;
    if (entry.summary.flowchartFilePath) {
      flowchartSvg = yield* fs
        .readFileString(entry.summary.flowchartFilePath)
        .pipe(Effect.orElseSucceed(() => null));
      if (flowchartSvg) {
        flowchartDesc = extractSvgDesc(flowchartSvg);
      }
    }

    const markdown =
      flowchartSvg !== null
        ? stripEmbeddedFlowchartSection(body, entry.diagramRelativePath)
        : body.trim();

    const dirEntries = yield* fs
      .readDirectory(entry.summary.dirPath)
      .pipe(Effect.orElseSucceed(() => [] as Array<string>));
    const files: Array<FineDailyWorkflowFileEntry> = [];
    for (const fileName of dirEntries.sort()) {
      if (fileName.startsWith(".")) continue;
      const absolutePath = path.join(entry.summary.dirPath, fileName);
      const stat = yield* fs.stat(absolutePath).pipe(Effect.option);
      if (Option.isNone(stat) || stat.value.type !== "File") continue;
      files.push({
        relativePath: fileName,
        absolutePath,
        sizeBytes: Number(stat.value.size),
      });
    }

    return {
      workflow: entry.summary,
      markdown,
      rawMarkdown,
      flowchartSvg,
      flowchartDesc,
      files,
    };
  });

  return FineDailyWorkflowsService.of({
    listWorkflows,
    getWorkflowDetail,
  });
});

export const layer = Layer.effect(FineDailyWorkflowsService, makeFineDailyWorkflowsService());
