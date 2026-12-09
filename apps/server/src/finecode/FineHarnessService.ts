import type {
  FineHarnessStatus,
  FineHarnessSyncInput,
  FineKnowledgeHit,
  FineKnowledgeSearchInput,
  FineKnowledgeSearchResult,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import { BUILTIN_DEPLOY_SKILL_BUNDLES } from "./builtinDockerSkills.ts";
import {
  BUILTIN_KNOWLEDGE_ITEMS,
  DEFAULT_HARNESS_GIT_URL,
  parseCsvRecords,
  scoreKnowledgeItems,
  SEED_GLOBAL_RULES_MD,
  SEED_SCOPED_RULES,
  SEED_SKILLS,
} from "./knowledgeCatalog.ts";

const EXCLUDED_SYNC_SKILLS = new Set([
  "_shared",
  "dev-mode",
  "jsd-workflow",
  "ops-image-builder",
  "scaffold-skill",
  "third",
]);

interface HarnessMetaState {
  readonly remoteGitUrl: string;
  readonly lastSyncedAt: string | null;
  readonly commitSha: string | null;
}

const HarnessMetaSchema = Schema.Struct({
  remoteGitUrl: Schema.String,
  lastSyncedAt: Schema.NullOr(Schema.String),
  commitSha: Schema.NullOr(Schema.String),
});

const decodeHarnessMeta = Schema.decodeUnknownEffect(Schema.fromJsonString(HarnessMetaSchema));
const encodeHarnessMeta = Schema.encodeEffect(Schema.fromJsonString(HarnessMetaSchema));

const SEED_CLAUDE_PLUGIN_JSON = `{
  "name": "finecode-harness",
  "version": "1.0.0",
  "description": "FineCode 内置帆软插件开发技能与规范包",
  "skills": "./skills"
}
`;

export class FineHarnessOperationError extends Schema.TaggedError<FineHarnessOperationError>()(
  "FineHarnessOperationError",
  {
    stage: Schema.Literals(["seed", "sync", "mount"]),
    targetPath: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `FineCode harness ${this.stage} failed at ${this.targetPath}.`;
  }
}

export class FineHarnessService extends Context.Service<
  FineHarnessService,
  {
    readonly managedDir: string;
    readonly globalRulesPath: string;
    readonly ensureSeeded: Effect.Effect<void, FineHarnessOperationError>;
    readonly getStatus: Effect.Effect<FineHarnessStatus, FineHarnessOperationError>;
    readonly sync: (
      input: FineHarnessSyncInput & { readonly workspaceRoot?: string | undefined },
    ) => Effect.Effect<FineHarnessStatus, FineHarnessOperationError>;
    readonly mountWorkspace: (
      workspaceRoot: string,
    ) => Effect.Effect<void, FineHarnessOperationError>;
    readonly searchKnowledge: (
      input: FineKnowledgeSearchInput,
    ) => Effect.Effect<FineKnowledgeSearchResult, FineHarnessOperationError>;
  }
>()("t3/finecode/FineHarnessService") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const processRunner = yield* ProcessRunner.ProcessRunner;

  const managedDir = path.join(config.stateDir, "fine-harness");
  const rulesDir = path.join(managedDir, "rules");
  const scopedRulesDir = path.join(rulesDir, "scoped");
  const skillsDir = path.join(managedDir, "skills");
  const dataDir = path.join(managedDir, "data");
  const repoCacheDir = path.join(managedDir, "upstream-repo");
  const metaPath = path.join(managedDir, "harness-meta.json");
  const globalRulesPath = path.join(rulesDir, "global.md");

  const dynamicHitsRef = yield* Ref.make<ReadonlyArray<FineKnowledgeHit> | null>(null);

  const readMeta = Effect.fn("FineHarnessService.readMeta")(
    function* (): Effect.fn.Return<HarnessMetaState> {
      const raw = yield* fs.readFileString(metaPath).pipe(Effect.orElseSucceed(() => undefined));
      if (raw === undefined) {
        return {
          remoteGitUrl: DEFAULT_HARNESS_GIT_URL,
          lastSyncedAt: null,
          commitSha: null,
        };
      }
      return yield* decodeHarnessMeta(raw).pipe(
        Effect.orElseSucceed(() => ({
          remoteGitUrl: DEFAULT_HARNESS_GIT_URL,
          lastSyncedAt: null,
          commitSha: null,
        })),
      );
    },
  );

  const writeMeta = Effect.fn("FineHarnessService.writeMeta")(function* (meta: HarnessMetaState) {
    const encoded = yield* encodeHarnessMeta(meta);
    yield* fs.writeFileString(metaPath, encoded);
  });

  const loadCsvKnowledge = Effect.fn("FineHarnessService.loadCsvKnowledge")(function* () {
    const extraHits: FineKnowledgeHit[] = [];
    const readCsv = (filePath: string) =>
      fs.readFileString(filePath).pipe(
        Effect.map(parseCsvRecords),
        Effect.orElseSucceed((): ReadonlyArray<Readonly<Record<string, string>>> => []),
      );

    const interfaceRows = yield* readCsv(path.join(dataDir, "interface_summary.csv"));
    for (const row of interfaceRows) {
      const name = row.interface_type || row.provider || row.name || "";
      if (!name) continue;
      const section = row.section || "extra-core";
      const count = row.plugin_count || row.plugins || "";
      const desc = row.description || "";
      extraHits.push({
        domain: "extension",
        title: name,
        subtitle: `section: ${section}${count ? ` | ${count} 个插件使用` : ""}`,
        snippet: `<${section}><${row.xml_tag || name} class="..."/></${section}> ${desc}`.trim(),
      });
    }

    const apiRows = yield* readCsv(path.join(dataDir, "api_summary.csv"));
    for (const row of apiRows.slice(0, 800)) {
      const method = row.method || row.api || row.class_method || "";
      if (!method) continue;
      extraHits.push({
        domain: "api",
        title: method,
        subtitle: `${row.return_type ? `returns ${row.return_type} | ` : ""}${row.plugin_count ? `${row.plugin_count} 插件调用` : "平台 API"}`,
        snippet: (row.sample || row.example || row.description || method).slice(0, 320),
      });
    }

    const frontendProviderRows = yield* readCsv(path.join(dataDir, "providers.csv"));
    for (const row of frontendProviderRows) {
      const key = row.provider || row.key || row.name || "";
      if (!key) continue;
      extraHits.push({
        domain: "frontend",
        title: `BI.config('${key}', ...)`,
        subtitle: row.module || "FineUI Provider 扩展点",
        snippet: (row.description || row.usage || row.example || key).slice(0, 320),
      });
    }

    const pointRows = yield* readCsv(path.join(dataDir, "points.csv"));
    for (const row of pointRows.slice(0, 500)) {
      const target = row.xtype || row.model || row.target || "";
      const method = row.method || row.action || "";
      if (!target && !method) continue;
      extraHits.push({
        domain: "frontend",
        title: `point('${target}', '${method}')`,
        subtitle: row.file || "FineBI Model 方法拦截点",
        snippet: (row.description || `拦截 ${target} 的 ${method} 方法执行前后逻辑`).slice(0, 280),
      });
    }

    const allHits = [...BUILTIN_KNOWLEDGE_ITEMS, ...extraHits];
    yield* Ref.set(dynamicHitsRef, allHits);
    return allHits;
  });

  const ensureSeeded = Effect.fn("FineHarnessService.ensureSeeded")(function* () {
    yield* Effect.gen(function* () {
      const pluginManifestDir = path.join(managedDir, ".claude-plugin");
      yield* fs.makeDirectory(pluginManifestDir, { recursive: true });
      yield* fs.makeDirectory(scopedRulesDir, { recursive: true });
      yield* fs.makeDirectory(skillsDir, { recursive: true });
      yield* fs.makeDirectory(dataDir, { recursive: true });

      const pluginJsonPath = path.join(pluginManifestDir, "plugin.json");
      if (!(yield* fs.exists(pluginJsonPath))) {
        yield* fs.writeFileString(pluginJsonPath, SEED_CLAUDE_PLUGIN_JSON);
      }

      if (!(yield* fs.exists(globalRulesPath))) {
        yield* fs.writeFileString(globalRulesPath, SEED_GLOBAL_RULES_MD);
      }

      for (const rule of SEED_SCOPED_RULES) {
        const target = path.join(scopedRulesDir, rule.fileName);
        if (!(yield* fs.exists(target))) {
          yield* fs.writeFileString(target, rule.content);
        }
      }

      for (const skill of SEED_SKILLS) {
        const dir = path.join(skillsDir, skill.name);
        yield* fs.makeDirectory(dir, { recursive: true });
        const target = path.join(dir, "SKILL.md");
        if (!(yield* fs.exists(target))) {
          yield* fs.writeFileString(target, skill.content);
        }
      }

      for (const bundle of BUILTIN_DEPLOY_SKILL_BUNDLES) {
        const bundleRoot = path.join(skillsDir, bundle.name);
        for (const file of bundle.files) {
          const target = path.join(bundleRoot, file.path);
          yield* fs.makeDirectory(path.dirname(target), { recursive: true });
          if (!(yield* fs.exists(target))) {
            yield* fs.writeFileString(target, file.content);
            if (file.executable) {
              yield* fs.chmod(target, 0o755).pipe(Effect.orElseSucceed(() => undefined));
            }
          }
        }
      }
    }).pipe(
      Effect.mapError(
        (cause) => new FineHarnessOperationError({ stage: "seed", targetPath: managedDir, cause }),
      ),
    );
  });

  const ensureKnowledgeLoaded = Effect.fn("FineHarnessService.ensureKnowledgeLoaded")(function* () {
    const current = yield* Ref.get(dynamicHitsRef);
    if (current !== null) return current;
    return yield* loadCsvKnowledge();
  });

  const getStatus = Effect.fn("FineHarnessService.getStatus")(function* (): Effect.fn.Return<
    FineHarnessStatus,
    FineHarnessOperationError
  > {
    yield* ensureSeeded();
    return yield* Effect.gen(function* () {
      const meta = yield* readMeta();
      const skillEntries = yield* fs
        .readDirectory(skillsDir)
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      let skillCount = 0;
      for (const entry of skillEntries) {
        if (yield* fs.exists(path.join(skillsDir, entry, "SKILL.md"))) {
          skillCount += 1;
        }
      }
      const scopedRuleEntries = yield* fs
        .readDirectory(scopedRulesDir)
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      const ruleCount = 1 + scopedRuleEntries.filter((name) => name.endsWith(".md")).length;
      const knowledge = yield* ensureKnowledgeLoaded();

      return {
        managedDir,
        remoteGitUrl: meta.remoteGitUrl,
        lastSyncedAt: meta.lastSyncedAt,
        commitSha: meta.commitSha,
        skillCount,
        ruleCount,
        knowledgeEntryCount: knowledge.length,
      };
    }).pipe(
      Effect.mapError(
        (cause) => new FineHarnessOperationError({ stage: "seed", targetPath: managedDir, cause }),
      ),
    );
  });

  const mountWorkspace = Effect.fn("FineHarnessService.mountWorkspace")(function* (
    workspaceRoot: string,
  ): Effect.fn.Return<void, FineHarnessOperationError> {
    yield* ensureSeeded();
    yield* Effect.gen(function* () {
      if (!(yield* fs.exists(workspaceRoot))) return;
      const gitExcludePath = path.join(workspaceRoot, ".git", "info", "exclude");
      // Only create the local symlink when `.git/info/exclude` is a writable file, so `git status` stays clean.
      if (yield* fs.exists(gitExcludePath)) {
        const excludeContent = yield* fs
          .readFileString(gitExcludePath)
          .pipe(Effect.orElseSucceed(() => ""));
        const marker = ".claude/rules/_finecode";
        if (!excludeContent.includes(marker)) {
          const prefix = excludeContent.endsWith("\n") || excludeContent.length === 0 ? "" : "\n";
          yield* fs.writeFileString(
            gitExcludePath,
            `${excludeContent}${prefix}# FineCode managed scoped rules\n${marker}\n`,
          );
        }
        const claudeRulesDir = path.join(workspaceRoot, ".claude", "rules");
        yield* fs.makeDirectory(claudeRulesDir, { recursive: true });
        const linkPath = path.join(claudeRulesDir, "_finecode");
        if (!(yield* fs.exists(linkPath))) {
          yield* fs.symlink(scopedRulesDir, linkPath).pipe(Effect.orElseSucceed(() => undefined));
        }
      }
    }).pipe(
      Effect.mapError(
        (cause) =>
          new FineHarnessOperationError({ stage: "mount", targetPath: workspaceRoot, cause }),
      ),
    );
  });

  const sync = Effect.fn("FineHarnessService.sync")(function* (
    input: FineHarnessSyncInput & { readonly workspaceRoot?: string | undefined },
  ): Effect.fn.Return<FineHarnessStatus, FineHarnessOperationError> {
    yield* ensureSeeded();
    const prevMeta = yield* readMeta().pipe(
      Effect.mapError(
        (cause) => new FineHarnessOperationError({ stage: "sync", targetPath: metaPath, cause }),
      ),
    );
    const remoteGitUrl =
      input.remoteGitUrl?.trim() || prevMeta.remoteGitUrl || DEFAULT_HARNESS_GIT_URL;

    yield* Effect.gen(function* () {
      const hasGitClone = yield* fs.exists(path.join(repoCacheDir, ".git"));
      if (hasGitClone) {
        yield* processRunner.run({
          command: "git",
          args: ["-C", repoCacheDir, "remote", "set-url", "origin", remoteGitUrl],
          timeout: Duration.seconds(15),
          outputMode: "truncate",
          maxOutputBytes: 64_000,
        });
        const pullOut = yield* processRunner.run({
          command: "git",
          args: ["-C", repoCacheDir, "pull", "--ff-only"],
          timeout: Duration.seconds(45),
          outputMode: "truncate",
          maxOutputBytes: 128_000,
        });
        if (pullOut.code !== 0) {
          yield* fs.remove(repoCacheDir, { recursive: true, force: true });
        }
      }

      if (!(yield* fs.exists(path.join(repoCacheDir, ".git")))) {
        const cloneOut = yield* processRunner.run({
          command: "git",
          args: ["clone", "--depth", "1", remoteGitUrl, repoCacheDir],
          timeout: Duration.seconds(60),
          outputMode: "truncate",
          maxOutputBytes: 128_000,
        });
        if (cloneOut.code !== 0) {
          return yield* new FineHarnessOperationError({
            stage: "sync",
            targetPath: repoCacheDir,
            cause: `git clone exited with ${String(cloneOut.code)}`,
          });
        }
      }

      const revOut = yield* processRunner.run({
        command: "git",
        args: ["-C", repoCacheDir, "rev-parse", "--short", "HEAD"],
        timeout: Duration.seconds(10),
        outputMode: "truncate",
        maxOutputBytes: 4_096,
      });
      const commitSha = revOut.code === 0 ? revOut.stdout.trim() || null : null;

      const upstreamSkillsDir = path.join(repoCacheDir, "skills");
      if (yield* fs.exists(upstreamSkillsDir)) {
        const entries = yield* fs.readDirectory(upstreamSkillsDir);
        for (const entry of entries) {
          if (EXCLUDED_SYNC_SKILLS.has(entry)) continue;
          const srcSkillMd = path.join(upstreamSkillsDir, entry, "SKILL.md");
          if (!(yield* fs.exists(srcSkillMd))) continue;
          const destDir = path.join(skillsDir, entry);
          yield* fs.remove(destDir, { recursive: true, force: true });
          yield* fs.copy(path.join(upstreamSkillsDir, entry), destDir);
        }

        const csvCandidates: ReadonlyArray<readonly [string, string]> = [
          [
            path.join(upstreamSkillsDir, "fr-api-finder", "data", "api_summary.csv"),
            "api_summary.csv",
          ],
          [
            path.join(upstreamSkillsDir, "fr-api-finder", "data", "interface_summary.csv"),
            "interface_summary.csv",
          ],
          [
            path.join(upstreamSkillsDir, "bi-plugin-frontend-dev", "data", "providers.csv"),
            "providers.csv",
          ],
          [
            path.join(upstreamSkillsDir, "bi-plugin-frontend-dev", "data", "points.csv"),
            "points.csv",
          ],
        ];
        for (const [srcCsv, destName] of csvCandidates) {
          if (yield* fs.exists(srcCsv)) {
            yield* fs.copyFile(srcCsv, path.join(dataDir, destName));
          }
        }
      }

      const nowIso = DateTime.formatIso(yield* DateTime.now);
      yield* writeMeta({
        remoteGitUrl,
        lastSyncedAt: nowIso,
        commitSha,
      });
      yield* loadCsvKnowledge();
    }).pipe(
      Effect.mapError(
        (cause) =>
          new FineHarnessOperationError({ stage: "sync", targetPath: remoteGitUrl, cause }),
      ),
    );

    if (input.workspaceRoot) {
      yield* mountWorkspace(input.workspaceRoot);
    }

    return yield* getStatus();
  });

  const searchKnowledge = Effect.fn("FineHarnessService.searchKnowledge")(function* (
    input: FineKnowledgeSearchInput,
  ): Effect.fn.Return<FineKnowledgeSearchResult, FineHarnessOperationError> {
    yield* ensureSeeded();
    const items = yield* ensureKnowledgeLoaded().pipe(
      Effect.mapError(
        (cause) => new FineHarnessOperationError({ stage: "seed", targetPath: dataDir, cause }),
      ),
    );
    const hits = scoreKnowledgeItems(items, input.query, input.domain, input.limit ?? 8);
    return { hits: [...hits] };
  });

  return FineHarnessService.of({
    managedDir,
    globalRulesPath,
    ensureSeeded: ensureSeeded(),
    getStatus: getStatus(),
    sync,
    mountWorkspace,
    searchKnowledge,
  });
});

export const layer = Layer.effect(FineHarnessService, make);
