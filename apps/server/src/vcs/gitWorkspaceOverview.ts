import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import {
  type VcsWorkspaceBranchEntry,
  type VcsWorkspaceOverviewResult,
  type VcsWorkspaceWorktreeEntry,
} from "@t3tools/contracts";
import { isTemporaryWorktreeBranch, WORKTREE_BRANCH_PREFIX } from "@t3tools/shared/git";
import type * as GitVcsDriver from "./GitVcsDriver.ts";

interface ParsedWorktreeRecord {
  readonly path: string;
  readonly fullHeadSha: string | null;
  readonly headSha: string | null;
  readonly branch: string | null;
  readonly detached: boolean;
  readonly locked: boolean;
  readonly prunable: boolean;
  readonly prunableReason: string | null;
}

interface RawBranchRecord {
  readonly name: string;
  readonly fullHeadSha: string | null;
  readonly headSha: string | null;
  readonly current: boolean;
  readonly upstreamRef: string | null;
  readonly upstreamTrack: string;
  readonly committerDateIso: string | null;
  readonly subject: string | null;
}

interface ParentLineage {
  readonly parentBranch: string | null;
  readonly commitsAheadOfParent: number | null;
}

const BRANCH_FIELD_SEPARATOR = "\x1f";
const BRANCH_RECORD_SEPARATOR = "\x1e";
const MAX_LINEAGE_COMMITS = 3000;
const MAX_FIRST_PARENT_DEPTH = 500;

const EPHEMERAL_BRANCH_PREFIXES = [
  `${WORKTREE_BRANCH_PREFIX}/`,
  "t3code/",
  "codex/",
  "claude/",
  "temp/",
  "tmp/",
  "wip/",
  "exp/",
] as const;

function parsePorcelainWorktreeRecords(
  stdout: string,
  nulSeparated: boolean,
): ParsedWorktreeRecord[] {
  const entries: ParsedWorktreeRecord[] = [];
  let worktreePath: string | null = null;
  let fullHeadSha: string | null = null;
  let headSha: string | null = null;
  let branch: string | null = null;
  let detached = false;
  let locked = false;
  let prunable = false;
  let prunableReason: string | null = null;

  const flush = () => {
    if (worktreePath !== null) {
      entries.push({
        path: worktreePath,
        fullHeadSha,
        headSha,
        branch,
        detached,
        locked,
        prunable,
        prunableReason,
      });
    }
    worktreePath = null;
    fullHeadSha = null;
    headSha = null;
    branch = null;
    detached = false;
    locked = false;
    prunable = false;
    prunableReason = null;
  };

  const lines = nulSeparated ? stdout.split("\0") : stdout.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = nulSeparated ? rawLine : rawLine.trimEnd();
    if (line.length === 0) {
      flush();
      continue;
    }
    if (line.startsWith("worktree ")) {
      flush();
      worktreePath = line.slice("worktree ".length);
    } else if (line.startsWith("HEAD ")) {
      const full = line.slice("HEAD ".length).trim();
      fullHeadSha = full.length > 0 ? full : null;
      headSha = full.length > 0 ? full.slice(0, 8) : null;
    } else if (line.startsWith("branch ")) {
      const fullRef = line.slice("branch ".length).trim();
      branch = fullRef.startsWith("refs/heads/")
        ? fullRef.slice("refs/heads/".length)
        : fullRef.length > 0
          ? fullRef
          : null;
    } else if (line === "detached") {
      detached = true;
    } else if (line === "locked" || line.startsWith("locked ")) {
      locked = true;
    } else if (line === "prunable" || line.startsWith("prunable ")) {
      prunable = true;
      const reason = line.slice("prunable".length).trim();
      prunableReason = reason.length > 0 ? reason : null;
    }
  }
  flush();
  return entries;
}

function parseUpstreamTrack(track: string): {
  readonly upstreamGone: boolean;
  readonly aheadCount: number | null;
  readonly behindCount: number | null;
} {
  const trimmed = track.trim();
  if (trimmed.length === 0) {
    return { upstreamGone: false, aheadCount: null, behindCount: null };
  }
  const upstreamGone = /\bgone\b/i.test(trimmed);
  const aheadMatch = /\bahead\s+(\d+)\b/i.exec(trimmed);
  const behindMatch = /\bbehind\s+(\d+)\b/i.exec(trimmed);
  return {
    upstreamGone,
    aheadCount: aheadMatch?.[1] !== undefined ? Number(aheadMatch[1]) : null,
    behindCount: behindMatch?.[1] !== undefined ? Number(behindMatch[1]) : null,
  };
}

function branchBaseTier(
  name: string,
  defaultBranch: string | null,
  mainWorktreeBranch: string | null,
): number {
  if (defaultBranch !== null && name === defaultBranch) return 0;
  if (mainWorktreeBranch !== null && name === mainWorktreeBranch) return 1;
  if (
    isTemporaryWorktreeBranch(name) ||
    EPHEMERAL_BRANCH_PREFIXES.some((prefix) => name.startsWith(prefix))
  ) {
    return 4;
  }
  if (!name.includes("/") || name.startsWith("release/")) {
    return 2;
  }
  return 3;
}

function parseFirstParentGraph(stdout: string): Map<string, string | null> {
  const firstParentOf = new Map<string, string | null>();
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0) continue;
    const parts = line.split(" ");
    const sha = parts[0];
    if (!sha) continue;
    firstParentOf.set(sha, parts[1] ?? null);
  }
  return firstParentOf;
}

function walkFirstParentChain(
  startSha: string | null,
  firstParentOf: ReadonlyMap<string, string | null>,
): string[] {
  if (startSha === null) return [];
  const chain: string[] = [];
  const seen = new Set<string>();
  let current: string | null = startSha;
  while (current !== null && !seen.has(current) && chain.length < MAX_FIRST_PARENT_DEPTH) {
    seen.add(current);
    chain.push(current);
    current = firstParentOf.get(current) ?? null;
  }
  return chain;
}

function compareParentCandidates(
  left: { readonly branch: string; readonly distOnParent: number; readonly tier: number },
  right: { readonly branch: string; readonly distOnParent: number; readonly tier: number },
): number {
  // Prefer a parent whose current tip is the exact fork point.
  const leftAtTip = left.distOnParent === 0 ? 0 : 1;
  const rightAtTip = right.distOnParent === 0 ? 0 : 1;
  if (leftAtTip !== rightAtTip) return leftAtTip - rightAtTip;
  if (left.tier !== right.tier) return left.tier - right.tier;
  if (left.distOnParent !== right.distOnParent) return left.distOnParent - right.distOnParent;
  if (left.branch.length !== right.branch.length) return left.branch.length - right.branch.length;
  return left.branch.localeCompare(right.branch);
}

function inferBranchAndWorktreeLineage(input: {
  readonly branches: ReadonlyArray<RawBranchRecord>;
  readonly worktrees: ReadonlyArray<ParsedWorktreeRecord>;
  readonly defaultBranch: string | null;
  readonly mainWorktreeBranch: string | null;
  readonly firstParentOf: ReadonlyMap<string, string | null>;
}): {
  readonly branchLineage: ReadonlyMap<string, ParentLineage>;
  readonly worktreeLineage: ReadonlyMap<string, ParentLineage>;
} {
  const { branches, worktrees, defaultBranch, mainWorktreeBranch, firstParentOf } = input;
  const tierByBranch = new Map<string, number>();
  const chainByBranch = new Map<string, string[]>();
  const branchesAtCommit = new Map<string, Array<{ branch: string; distOnParent: number }>>();
  const localBranchNames = new Set<string>();

  for (const branch of branches) {
    localBranchNames.add(branch.name);
    tierByBranch.set(branch.name, branchBaseTier(branch.name, defaultBranch, mainWorktreeBranch));
    const chain = walkFirstParentChain(branch.fullHeadSha, firstParentOf);
    chainByBranch.set(branch.name, chain);
    for (let dist = 0; dist < chain.length; dist++) {
      const sha = chain[dist]!;
      const list = branchesAtCommit.get(sha);
      if (list) {
        list.push({ branch: branch.name, distOnParent: dist });
      } else {
        branchesAtCommit.set(sha, [{ branch: branch.name, distOnParent: dist }]);
      }
    }
  }

  const branchLineage = new Map<string, ParentLineage>();

  for (const branch of branches) {
    if (defaultBranch !== null && branch.name === defaultBranch) {
      branchLineage.set(branch.name, { parentBranch: null, commitsAheadOfParent: null });
      continue;
    }

    const ownTier = tierByBranch.get(branch.name) ?? 3;
    const chain = chainByBranch.get(branch.name) ?? [];
    let bestParent: string | null = null;
    let bestAhead: number | null = null;

    if (
      branch.upstreamRef !== null &&
      branch.upstreamRef !== branch.name &&
      localBranchNames.has(branch.upstreamRef)
    ) {
      const parentChain = new Set(chainByBranch.get(branch.upstreamRef) ?? []);
      const forkIdx = chain.findIndex((sha) => parentChain.has(sha));
      bestParent = branch.upstreamRef;
      bestAhead = forkIdx >= 0 ? forkIdx : null;
    } else {
      for (let d = 0; d < chain.length; d++) {
        const sha = chain[d]!;
        const hits = branchesAtCommit.get(sha);
        if (!hits || hits.length === 0) continue;

        const candidates: Array<{ branch: string; distOnParent: number; tier: number }> = [];
        for (const hit of hits) {
          if (hit.branch === branch.name) continue;
          const parentTier = tierByBranch.get(hit.branch) ?? 3;
          const dP = hit.distOnParent;

          let allowed = false;
          if (d === 0 && dP === 0) {
            allowed =
              parentTier < ownTier ||
              (parentTier === ownTier && hit.branch.length < branch.name.length) ||
              (parentTier === ownTier &&
                hit.branch.length === branch.name.length &&
                hit.branch < branch.name);
          } else if (d > 0 && dP === 0) {
            allowed = true;
          } else if (d === 0 && dP > 0) {
            allowed = parentTier <= ownTier;
          } else {
            allowed =
              parentTier < ownTier || (defaultBranch !== null && hit.branch === defaultBranch);
          }

          if (allowed) {
            candidates.push({ branch: hit.branch, distOnParent: dP, tier: parentTier });
          }
        }

        if (candidates.length > 0) {
          candidates.sort(compareParentCandidates);
          bestParent = candidates[0]!.branch;
          bestAhead = d;
          break;
        }
      }
    }

    if (bestParent === null && defaultBranch !== null && branch.name !== defaultBranch) {
      bestParent = defaultBranch;
    }

    branchLineage.set(branch.name, {
      parentBranch: bestParent,
      commitsAheadOfParent: bestAhead,
    });
  }

  // Guarantee a strict forest by breaking any residual cycle back to defaultBranch or root.
  for (const branch of branches) {
    const visited = new Set<string>([branch.name]);
    let cursor = branchLineage.get(branch.name)?.parentBranch ?? null;
    while (cursor !== null) {
      if (visited.has(cursor)) {
        const fallback =
          defaultBranch !== null && branch.name !== defaultBranch ? defaultBranch : null;
        branchLineage.set(branch.name, { parentBranch: fallback, commitsAheadOfParent: null });
        break;
      }
      visited.add(cursor);
      cursor = branchLineage.get(cursor)?.parentBranch ?? null;
    }
  }

  const worktreeLineage = new Map<string, ParentLineage>();
  for (const wt of worktrees) {
    if (wt.branch !== null) {
      worktreeLineage.set(
        wt.path,
        branchLineage.get(wt.branch) ?? { parentBranch: null, commitsAheadOfParent: null },
      );
      continue;
    }

    const chain = walkFirstParentChain(wt.fullHeadSha, firstParentOf);
    let bestParent: string | null = null;
    let bestAhead: number | null = null;
    for (let d = 0; d < chain.length; d++) {
      const sha = chain[d]!;
      const hits = branchesAtCommit.get(sha);
      if (!hits || hits.length === 0) continue;
      const candidates = hits.map((hit) => ({
        branch: hit.branch,
        distOnParent: hit.distOnParent,
        tier: tierByBranch.get(hit.branch) ?? 3,
      }));
      candidates.sort(compareParentCandidates);
      bestParent = candidates[0]!.branch;
      bestAhead = d;
      break;
    }

    worktreeLineage.set(wt.path, {
      parentBranch: bestParent ?? defaultBranch,
      commitsAheadOfParent: bestAhead,
    });
  }

  return { branchLineage, worktreeLineage };
}

export const readGitWorkspaceOverview = Effect.fn("GitWorkspaceOverview.read")(function* (
  git: GitVcsDriver.GitVcsDriver["Service"],
  cwd: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const canonicalPath = (targetPath: string) =>
    fileSystem.realPath(targetPath).pipe(Effect.orElseSucceed(() => path.resolve(targetPath)));

  const listWorktreesNul = yield* git.execute({
    operation: "GitWorkspaceOverview.listWorktrees",
    cwd,
    args: ["worktree", "list", "--porcelain", "-z"],
    allowNonZeroExit: true,
    timeoutMs: 10_000,
  });
  const parsedWorktrees =
    listWorktreesNul.exitCode === 0
      ? parsePorcelainWorktreeRecords(listWorktreesNul.stdout, true)
      : yield* git
          .execute({
            operation: "GitWorkspaceOverview.listWorktreesFallback",
            cwd,
            args: ["worktree", "list", "--porcelain"],
            timeoutMs: 10_000,
          })
          .pipe(Effect.map((result) => parsePorcelainWorktreeRecords(result.stdout, false)));

  const currentRootResult = yield* git.execute({
    operation: "GitWorkspaceOverview.currentTopLevel",
    cwd,
    args: ["rev-parse", "--show-toplevel"],
    allowNonZeroExit: true,
    timeoutMs: 5_000,
  });
  const currentRoot =
    currentRootResult.exitCode === 0 && currentRootResult.stdout.trim().length > 0
      ? currentRootResult.stdout.trim()
      : cwd;
  const canonicalCurrentRoot = yield* canonicalPath(currentRoot);

  const primaryRemote = yield* git
    .resolvePrimaryRemoteName(cwd)
    .pipe(Effect.orElseSucceed(() => null));
  let defaultBranch: string | null = null;
  let defaultRefForMergeCheck: string | null = null;

  if (primaryRemote !== null) {
    const resolvedDefault = yield* git
      .resolveDefaultBranchName(cwd, primaryRemote)
      .pipe(Effect.orElseSucceed(() => null));
    if (resolvedDefault !== null) {
      defaultBranch = resolvedDefault;
      const remoteCandidate = `refs/remotes/${primaryRemote}/${resolvedDefault}`;
      const hasRemoteDefault = yield* git
        .execute({
          operation: "GitWorkspaceOverview.verifyRemoteDefault",
          cwd,
          args: ["rev-parse", "--verify", "--quiet", `${remoteCandidate}^{commit}`],
          allowNonZeroExit: true,
          timeoutMs: 5_000,
        })
        .pipe(Effect.map((r) => r.exitCode === 0));
      if (hasRemoteDefault) {
        defaultRefForMergeCheck = remoteCandidate;
      }
    }
  }

  const branchFormat = [
    "%(refname:short)",
    "%(objectname)",
    "%(objectname:short)",
    "%(HEAD)",
    "%(upstream:short)",
    "%(upstream:track)",
    "%(committerdate:iso-strict)",
    "%(contents:subject)",
  ].join("%1f");
  const forEachRefResult = yield* git.execute({
    operation: "GitWorkspaceOverview.listBranches",
    cwd,
    args: ["for-each-ref", "--sort=-committerdate", `--format=${branchFormat}%1e`, "refs/heads"],
    timeoutMs: 10_000,
  });

  const rawBranches: RawBranchRecord[] = forEachRefResult.stdout
    .split(BRANCH_RECORD_SEPARATOR)
    .map((record) => record.replace(/^\r?\n/, ""))
    .filter((record) => record.length > 0)
    .map((record) => {
      const [
        name = "",
        fullHeadSha = "",
        headSha = "",
        headMarker = "",
        upstreamRef = "",
        upstreamTrack = "",
        committerDateIso = "",
        subject = "",
      ] = record.split(BRANCH_FIELD_SEPARATOR);
      return {
        name: name.trim(),
        fullHeadSha: fullHeadSha.trim() || null,
        headSha: headSha.trim() || null,
        current: headMarker.trim() === "*",
        upstreamRef: upstreamRef.trim() || null,
        upstreamTrack,
        committerDateIso: committerDateIso.trim() || null,
        subject: subject.trim() || null,
      };
    })
    .filter((entry) => entry.name.length > 0);

  if (defaultBranch === null) {
    const localNames = new Set(rawBranches.map((branch) => branch.name));
    if (localNames.has("main")) {
      defaultBranch = "main";
    } else if (localNames.has("master")) {
      defaultBranch = "master";
    }
  }
  if (defaultRefForMergeCheck === null && defaultBranch !== null) {
    const localCandidate = `refs/heads/${defaultBranch}`;
    const hasLocalDefault = yield* git
      .execute({
        operation: "GitWorkspaceOverview.verifyLocalDefault",
        cwd,
        args: ["rev-parse", "--verify", "--quiet", `${localCandidate}^{commit}`],
        allowNonZeroExit: true,
        timeoutMs: 5_000,
      })
      .pipe(Effect.map((r) => r.exitCode === 0));
    if (hasLocalDefault) {
      defaultRefForMergeCheck = localCandidate;
    }
  }

  let mergedBranchNames: ReadonlySet<string> | null = null;
  if (defaultRefForMergeCheck !== null) {
    const mergedResult = yield* git.execute({
      operation: "GitWorkspaceOverview.listMergedBranches",
      cwd,
      args: ["branch", "--merged", defaultRefForMergeCheck, "--format=%(refname:short)"],
      allowNonZeroExit: true,
      timeoutMs: 10_000,
    });
    if (mergedResult.exitCode === 0) {
      mergedBranchNames = new Set(
        mergedResult.stdout
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line.length > 0),
      );
    }
  }

  const detachedShas = [
    ...new Set(
      parsedWorktrees
        .filter((wt) => wt.branch === null && wt.fullHeadSha !== null)
        .map((wt) => wt.fullHeadSha!),
    ),
  ];
  const revListResult = yield* git
    .execute({
      operation: "GitWorkspaceOverview.commitGraph",
      cwd,
      args: [
        "rev-list",
        "--parents",
        `--max-count=${MAX_LINEAGE_COMMITS}`,
        "--branches",
        ...detachedShas,
      ],
      allowNonZeroExit: true,
      timeoutMs: 10_000,
      maxOutputBytes: 4 * 1024 * 1024,
    })
    .pipe(Effect.orElseSucceed(() => null));
  const firstParentOf =
    revListResult !== null && revListResult.exitCode === 0
      ? parseFirstParentGraph(revListResult.stdout)
      : new Map<string, string | null>();

  const mainWorktreeBranch = parsedWorktrees[0]?.branch ?? null;
  const { branchLineage, worktreeLineage } = inferBranchAndWorktreeLineage({
    branches: rawBranches,
    worktrees: parsedWorktrees,
    defaultBranch,
    mainWorktreeBranch,
    firstParentOf,
  });

  const branchWorktreeMap = new Map<string, string>();
  for (const wt of parsedWorktrees) {
    if (!wt.prunable && wt.branch !== null && !branchWorktreeMap.has(wt.branch)) {
      branchWorktreeMap.set(wt.branch, wt.path);
    }
  }

  const worktrees = yield* Effect.forEach(
    parsedWorktrees,
    (wt, index) =>
      Effect.gen(function* () {
        const canonicalWt = yield* canonicalPath(wt.path);
        const isCurrent = canonicalWt === canonicalCurrentRoot;
        let dirtyCount: number | null = null;
        if (!wt.prunable) {
          const exists = yield* fileSystem.exists(wt.path).pipe(Effect.orElseSucceed(() => false));
          if (exists) {
            const statusResult = yield* git
              .execute({
                operation: "GitWorkspaceOverview.worktreeDirtyCount",
                cwd: wt.path,
                args: ["-c", "core.quotePath=false", "status", "--porcelain=v1"],
                allowNonZeroExit: true,
                timeoutMs: 5_000,
              })
              .pipe(Effect.orElseSucceed(() => null));
            if (statusResult !== null && statusResult.exitCode === 0) {
              dirtyCount = statusResult.stdout
                .split(/\r?\n/)
                .filter((line) => line.length > 0).length;
            }
          }
        }

        let mergedIntoDefault: boolean | null = null;
        if (wt.branch !== null) {
          if (defaultBranch !== null && wt.branch === defaultBranch) {
            mergedIntoDefault = null;
          } else if (mergedBranchNames !== null) {
            mergedIntoDefault = mergedBranchNames.has(wt.branch);
          }
        } else if (wt.detached && wt.fullHeadSha !== null && defaultRefForMergeCheck !== null) {
          const ancestorResult = yield* git
            .execute({
              operation: "GitWorkspaceOverview.detachedMergedCheck",
              cwd,
              args: ["merge-base", "--is-ancestor", wt.fullHeadSha, defaultRefForMergeCheck],
              allowNonZeroExit: true,
              timeoutMs: 5_000,
            })
            .pipe(Effect.orElseSucceed(() => null));
          if (ancestorResult !== null) {
            mergedIntoDefault = ancestorResult.exitCode === 0;
          }
        }

        const lineage = worktreeLineage.get(wt.path) ?? {
          parentBranch: null,
          commitsAheadOfParent: null,
        };
        const entry: VcsWorkspaceWorktreeEntry = {
          path: wt.path,
          branch: wt.branch,
          headSha: wt.headSha,
          isMain: index === 0,
          isCurrent,
          detached: wt.detached,
          locked: wt.locked,
          prunable: wt.prunable,
          prunableReason: wt.prunableReason,
          dirtyCount,
          mergedIntoDefault,
          parentBranch: lineage.parentBranch,
          commitsAheadOfParent: lineage.commitsAheadOfParent,
        };
        return entry;
      }),
    { concurrency: 4 },
  );

  const branches: VcsWorkspaceBranchEntry[] = rawBranches.map((branch) => {
    const track = parseUpstreamTrack(branch.upstreamTrack);
    const isDefault = defaultBranch !== null && branch.name === defaultBranch;
    const lineage = branchLineage.get(branch.name) ?? {
      parentBranch: null,
      commitsAheadOfParent: null,
    };
    return {
      name: branch.name,
      headSha: branch.headSha,
      current: branch.current,
      isDefault,
      worktreePath: branchWorktreeMap.get(branch.name) ?? null,
      upstreamRef: branch.upstreamRef,
      upstreamGone: track.upstreamGone,
      aheadCount: track.aheadCount,
      behindCount: track.behindCount,
      mergedIntoDefault:
        isDefault || mergedBranchNames === null ? null : mergedBranchNames.has(branch.name),
      isT3Managed:
        branch.name.startsWith(`${WORKTREE_BRANCH_PREFIX}/`) ||
        isTemporaryWorktreeBranch(branch.name),
      committerDateIso: branch.committerDateIso,
      subject: branch.subject,
      parentBranch: lineage.parentBranch,
      commitsAheadOfParent: lineage.commitsAheadOfParent,
    };
  });

  const currentBranch =
    worktrees.find((wt) => wt.isCurrent)?.branch ??
    branches.find((branch) => branch.current)?.name ??
    null;

  return {
    isRepo: true,
    repositoryRoot: worktrees[0]?.path ?? currentRoot,
    defaultBranch,
    currentBranch,
    worktrees,
    branches,
  } satisfies VcsWorkspaceOverviewResult;
});
