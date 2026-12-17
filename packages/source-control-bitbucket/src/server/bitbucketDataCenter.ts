import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type {
  PullRequestActor,
  PullRequestCheck,
  PullRequestCheckStatus,
  PullRequestComment,
  PullRequestCommit,
  PullRequestMergeability,
  PullRequestReviewThread,
  PullRequestState,
} from "@t3tools/contracts";
import { decodeJsonResult } from "@t3tools/shared/schemaJson";

import type { BitbucketPullRequest } from "./bitbucketPullRequestJson.ts";
import type { NormalizedBitbucketPullRequestRecord } from "./bitbucketPullRequests.ts";

export interface BitbucketDataCenterRepo {
  readonly projectKey: string;
  readonly repoSlug: string;
}

const RawDcUserSchema = Schema.Struct({
  name: Schema.optional(Schema.NullOr(Schema.String)),
  slug: Schema.optional(Schema.NullOr(Schema.String)),
  displayName: Schema.optional(Schema.NullOr(Schema.String)),
  emailAddress: Schema.optional(Schema.NullOr(Schema.String)),
  id: Schema.optional(Schema.NullOr(Schema.Number)),
});

const RawDcProjectSchema = Schema.Struct({
  key: Schema.String,
  name: Schema.optional(Schema.NullOr(Schema.String)),
});

const RawDcRepositorySchema = Schema.Struct({
  slug: Schema.String,
  name: Schema.optional(Schema.NullOr(Schema.String)),
  project: RawDcProjectSchema,
  links: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        self: Schema.optional(Schema.NullOr(Schema.Array(Schema.Struct({ href: Schema.String })))),
        clone: Schema.optional(
          Schema.NullOr(Schema.Array(Schema.Struct({ name: Schema.String, href: Schema.String }))),
        ),
      }),
    ),
  ),
});

const RawDcRefSchema = Schema.Struct({
  id: Schema.optional(Schema.NullOr(Schema.String)),
  displayId: Schema.String,
  latestCommit: Schema.optional(Schema.NullOr(Schema.String)),
  repository: Schema.optional(Schema.NullOr(RawDcRepositorySchema)),
});

const RawDcParticipantSchema = Schema.Struct({
  user: Schema.optional(Schema.NullOr(RawDcUserSchema)),
  role: Schema.optional(Schema.NullOr(Schema.String)),
  approved: Schema.optional(Schema.Boolean),
  status: Schema.optional(Schema.NullOr(Schema.String)),
});

const RawDcPullRequestSchema = Schema.Struct({
  id: Schema.Int,
  version: Schema.optional(Schema.Int),
  title: Schema.String,
  description: Schema.optional(Schema.NullOr(Schema.String)),
  state: Schema.optional(Schema.NullOr(Schema.String)),
  open: Schema.optional(Schema.Boolean),
  closed: Schema.optional(Schema.Boolean),
  draft: Schema.optional(Schema.Boolean),
  createdDate: Schema.optional(Schema.Number),
  updatedDate: Schema.optional(Schema.Number),
  closedDate: Schema.optional(Schema.Number),
  fromRef: RawDcRefSchema,
  toRef: RawDcRefSchema,
  author: Schema.optional(Schema.NullOr(RawDcParticipantSchema)),
  reviewers: Schema.optional(Schema.NullOr(Schema.Array(RawDcParticipantSchema))),
  links: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        self: Schema.optional(Schema.NullOr(Schema.Array(Schema.Struct({ href: Schema.String })))),
      }),
    ),
  ),
});

const RawDcPullRequestPageSchema = Schema.Struct({
  values: Schema.Array(RawDcPullRequestSchema),
  isLastPage: Schema.optional(Schema.Boolean),
  nextPageStart: Schema.optional(Schema.NullOr(Schema.Int)),
});

const RawDcCommitSchema = Schema.Struct({
  id: Schema.String,
  displayId: Schema.optional(Schema.NullOr(Schema.String)),
  message: Schema.optional(Schema.NullOr(Schema.String)),
  authorTimestamp: Schema.optional(Schema.Number),
  author: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        name: Schema.optional(Schema.NullOr(Schema.String)),
        displayName: Schema.optional(Schema.NullOr(Schema.String)),
      }),
    ),
  ),
});

const RawDcCommitsPageSchema = Schema.Struct({
  values: Schema.Array(RawDcCommitSchema),
  isLastPage: Schema.optional(Schema.Boolean),
  nextPageStart: Schema.optional(Schema.NullOr(Schema.Int)),
});

const RawDcBuildStatusSchema = Schema.Struct({
  state: Schema.String,
  key: Schema.String,
  name: Schema.optional(Schema.NullOr(Schema.String)),
  url: Schema.optional(Schema.NullOr(Schema.String)),
  description: Schema.optional(Schema.NullOr(Schema.String)),
});

const RawDcBuildStatusPageSchema = Schema.Struct({
  values: Schema.Array(RawDcBuildStatusSchema),
  isLastPage: Schema.optional(Schema.Boolean),
  nextPageStart: Schema.optional(Schema.NullOr(Schema.Int)),
});

const RawDcMergeabilitySchema = Schema.Struct({
  canMerge: Schema.optional(Schema.Boolean),
  conflicted: Schema.optional(Schema.Boolean),
  outcome: Schema.optional(Schema.NullOr(Schema.String)),
});

const RawDcBranchSchema = Schema.Struct({
  displayId: Schema.String,
});

const RawDcDiffStatSchema = Schema.Struct({
  values: Schema.optional(
    Schema.Array(
      Schema.Struct({
        path: Schema.optional(
          Schema.NullOr(Schema.Struct({ toString: Schema.optional(Schema.String) })),
        ),
      }),
    ),
  ),
});

interface RawDcCommentNode {
  readonly id: number;
  readonly version?: number | undefined;
  readonly text?: string | null | undefined;
  readonly author?: typeof RawDcUserSchema.Type | null | undefined;
  readonly createdDate?: number | undefined;
  readonly updatedDate?: number | undefined;
  readonly comments?: ReadonlyArray<RawDcCommentNode> | undefined;
  readonly state?: string | null | undefined;
  readonly anchor?:
    | {
        readonly path?: string | null | undefined;
        readonly line?: number | null | undefined;
        readonly lineType?: string | null | undefined;
        readonly orphaned?: boolean | undefined;
      }
    | null
    | undefined;
}

interface RawDcActivity {
  readonly id?: number | undefined;
  readonly action?: string | undefined;
  readonly createdDate?: number | undefined;
  readonly commentAction?: string | undefined;
  readonly comment?: RawDcCommentNode | null | undefined;
  readonly commentAnchor?:
    | {
        readonly path?: string | null | undefined;
        readonly line?: number | null | undefined;
        readonly lineType?: string | null | undefined;
        readonly orphaned?: boolean | undefined;
      }
    | null
    | undefined;
}

export interface DecodedDcActivities {
  readonly comments: ReadonlyArray<PullRequestComment>;
  readonly threads: ReadonlyArray<PullRequestReviewThread>;
  readonly commentVersions: ReadonlyArray<string>;
  readonly isLastPage: boolean;
  readonly nextPageStart: number | null;
}

export function normalizeDcBaseUrl(value: string | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (!parsed.hostname) return null;
    const cleanPath = parsed.pathname.replace(/\/rest\/api\/1\.0.*$/i, "").replace(/\/+$/u, "");
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return null;
  }
}

export function normalizeDcProjectKey(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("~")) return `~${trimmed.slice(1)}`;
  return trimmed.toUpperCase();
}

export function dcRepoApiPath(repo: BitbucketDataCenterRepo): string {
  const projectKey = normalizeDcProjectKey(repo.projectKey);
  return `/rest/api/1.0/projects/${encodeURIComponent(projectKey)}/repos/${encodeURIComponent(repo.repoSlug)}`;
}

export function dcPullRequestWebUrl(
  baseUrl: string,
  repo: BitbucketDataCenterRepo,
  number: number,
): string {
  const cleanBase = baseUrl.replace(/\/+$/u, "");
  if (repo.projectKey.startsWith("~")) {
    return `${cleanBase}/users/${encodeURIComponent(repo.projectKey.slice(1))}/repos/${encodeURIComponent(repo.repoSlug)}/pull-requests/${number}`;
  }
  return `${cleanBase}/projects/${encodeURIComponent(repo.projectKey.toUpperCase())}/repos/${encodeURIComponent(repo.repoSlug)}/pull-requests/${number}`;
}

function toIsoFromEpochMs(value: number | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return "1970-01-01T00:00:00.000Z";
  }
  return DateTime.formatIso(DateTime.makeUnsafe(value));
}

function dcActor(user: typeof RawDcUserSchema.Type | null | undefined): PullRequestActor | null {
  const login = user?.slug?.trim() || user?.name?.trim() || user?.displayName?.trim();
  if (!login) return null;
  return {
    login,
    name: user?.displayName?.trim() || null,
    avatarUrl: null,
  };
}

function dcPullRequestState(state: string | null | undefined): PullRequestState {
  switch (state?.toUpperCase()) {
    case "MERGED":
      return "merged";
    case "DECLINED":
    case "SUPERSEDED":
      return "closed";
    default:
      return "open";
  }
}

function dcRepoFullName(repo: typeof RawDcRepositorySchema.Type | null | undefined): string | null {
  if (!repo) return null;
  return `${repo.project.key}/${repo.slug}`;
}

function toBitbucketPullRequestFromDc(
  raw: typeof RawDcPullRequestSchema.Type,
  fallbackBaseUrl: string,
): BitbucketPullRequest {
  const targetRepo = raw.toRef.repository
    ? { projectKey: raw.toRef.repository.project.key, repoSlug: raw.toRef.repository.slug }
    : { projectKey: "UNKNOWN", repoSlug: "unknown" };
  const url =
    raw.links?.self?.[0]?.href ?? dcPullRequestWebUrl(fallbackBaseUrl, targetRepo, raw.id);
  const reviewers = (raw.reviewers ?? []).flatMap((participant) => {
    const actor = dcActor(participant.user);
    if (!actor) return [];
    const status = participant.status?.toUpperCase();
    const state =
      participant.approved || status === "APPROVED"
        ? ("approved" as const)
        : status === "NEEDS_WORK"
          ? ("changes-requested" as const)
          : ("pending" as const);
    return [{ ...actor, state }];
  });
  const headRepoName = dcRepoFullName(raw.fromRef.repository);
  const createdAt = toIsoFromEpochMs(raw.createdDate);
  const updatedAt = toIsoFromEpochMs(raw.updatedDate ?? raw.createdDate);
  return {
    number: raw.id,
    title: raw.title,
    body: raw.description ?? "",
    url,
    author: dcActor(raw.author?.user),
    headBranch: raw.fromRef.displayId,
    headSha: raw.fromRef.latestCommit ?? null,
    headRepositoryNameWithOwner: headRepoName,
    baseBranch: raw.toRef.displayId,
    baseSha: raw.toRef.latestCommit ?? null,
    state: dcPullRequestState(raw.state),
    isDraft: raw.draft === true,
    mergeability: "unknown",
    createdAt,
    updatedAt,
    closedAt: raw.closedDate ? toIsoFromEpochMs(raw.closedDate) : null,
    reviewers,
    reviewerIds: reviewers.map((reviewer) => reviewer.login),
    reviewRequestLogins: reviewers.map((reviewer) => reviewer.login),
    reviews: [],
  };
}

function toNormalizedPullRequestFromDc(
  raw: typeof RawDcPullRequestSchema.Type,
  fallbackBaseUrl: string,
): NormalizedBitbucketPullRequestRecord {
  const targetRepo = raw.toRef.repository
    ? { projectKey: raw.toRef.repository.project.key, repoSlug: raw.toRef.repository.slug }
    : { projectKey: "UNKNOWN", repoSlug: "unknown" };
  const url =
    raw.links?.self?.[0]?.href ?? dcPullRequestWebUrl(fallbackBaseUrl, targetRepo, raw.id);
  const headRepo = dcRepoFullName(raw.fromRef.repository);
  const baseRepo = dcRepoFullName(raw.toRef.repository);
  const isCrossRepository =
    headRepo !== null && baseRepo !== null && headRepo.toLowerCase() !== baseRepo.toLowerCase();
  const state = dcPullRequestState(raw.state);
  return {
    number: raw.id,
    title: raw.title,
    url,
    baseRefName: raw.toRef.displayId,
    headRefName: raw.fromRef.displayId,
    ...(raw.fromRef.latestCommit ? { headSha: raw.fromRef.latestCommit } : {}),
    state,
    ...(raw.draft === true ? { isDraft: true } : {}),
    updatedAt:
      raw.updatedDate !== undefined
        ? Option.some(DateTime.makeUnsafe(raw.updatedDate))
        : Option.none(),
    ...(isCrossRepository
      ? {
          isCrossRepository: true,
          ...(headRepo ? { headRepositoryNameWithOwner: headRepo } : {}),
          ...(raw.fromRef.repository?.project.key
            ? { headRepositoryOwnerLogin: raw.fromRef.repository.project.key }
            : {}),
        }
      : {}),
  };
}

const decodeRawDcPullRequest = decodeJsonResult(RawDcPullRequestSchema);
const decodeRawDcPullRequestPage = decodeJsonResult(RawDcPullRequestPageSchema);
const decodeRawDcCommitsPage = decodeJsonResult(RawDcCommitsPageSchema);
const decodeRawDcBuildStatusPage = decodeJsonResult(RawDcBuildStatusPageSchema);
const decodeRawDcMergeability = decodeJsonResult(RawDcMergeabilitySchema);
const decodeRawDcBranch = decodeJsonResult(RawDcBranchSchema);
const decodeRawDcRepository = decodeJsonResult(RawDcRepositorySchema);
const decodeRawDcDiffStat = decodeJsonResult(RawDcDiffStatSchema);

export function decodeDcPullRequestJson(
  body: string,
  fallbackBaseUrl: string,
): Result.Result<BitbucketPullRequest, unknown> {
  return Result.map(decodeRawDcPullRequest(body), (raw) =>
    toBitbucketPullRequestFromDc(raw, fallbackBaseUrl),
  );
}

export function decodeDcPullRequestRecordJson(
  body: string,
  fallbackBaseUrl: string,
): Result.Result<NormalizedBitbucketPullRequestRecord, unknown> {
  return Result.map(decodeRawDcPullRequest(body), (raw) =>
    toNormalizedPullRequestFromDc(raw, fallbackBaseUrl),
  );
}

export function decodeDcPullRequestPageJson(
  body: string,
  fallbackBaseUrl: string,
): Result.Result<
  {
    readonly items: ReadonlyArray<BitbucketPullRequest>;
    readonly records: ReadonlyArray<NormalizedBitbucketPullRequestRecord>;
    readonly isLastPage: boolean;
    readonly nextPageStart: number | null;
  },
  unknown
> {
  return Result.map(decodeRawDcPullRequestPage(body), (page) => ({
    items: page.values.map((raw) => toBitbucketPullRequestFromDc(raw, fallbackBaseUrl)),
    records: page.values.map((raw) => toNormalizedPullRequestFromDc(raw, fallbackBaseUrl)),
    isLastPage: page.isLastPage !== false,
    nextPageStart: page.nextPageStart ?? null,
  }));
}

export function decodeDcCommitsPageJson(body: string): Result.Result<
  {
    readonly items: ReadonlyArray<PullRequestCommit>;
    readonly isLastPage: boolean;
    readonly nextPageStart: number | null;
  },
  unknown
> {
  return Result.map(decodeRawDcCommitsPage(body), (page) => ({
    items: page.values.map((commit): PullRequestCommit => {
      const headline = (commit.message ?? "").split("\n", 1)[0]?.trim() || commit.id.slice(0, 7);
      const authorName = commit.author?.displayName?.trim() || commit.author?.name?.trim() || null;
      return {
        oid: commit.id,
        messageHeadline: headline,
        committedDate: toIsoFromEpochMs(commit.authorTimestamp),
        ...(authorName
          ? { authors: [{ login: authorName, name: authorName, avatarUrl: null }] }
          : {}),
      };
    }),
    isLastPage: page.isLastPage !== false,
    nextPageStart: page.nextPageStart ?? null,
  }));
}

function mapDcBuildState(state: string): PullRequestCheckStatus {
  switch (state.toUpperCase()) {
    case "SUCCESSFUL":
      return "success";
    case "FAILED":
      return "failure";
    case "INPROGRESS":
      return "pending";
    default:
      return "neutral";
  }
}

export function decodeDcBuildStatusesJson(body: string): Result.Result<
  {
    readonly items: ReadonlyArray<PullRequestCheck>;
    readonly isLastPage: boolean;
    readonly nextPageStart: number | null;
  },
  unknown
> {
  return Result.map(decodeRawDcBuildStatusPage(body), (page) => ({
    items: page.values.map((entry) => ({
      name: entry.name?.trim() || entry.key,
      status: mapDcBuildState(entry.state),
      description: entry.description?.trim() || null,
      url: entry.url?.trim() || null,
    })),
    isLastPage: page.isLastPage !== false,
    nextPageStart: page.nextPageStart ?? null,
  }));
}

export function decodeDcMergeabilityJson(
  body: string,
): Result.Result<PullRequestMergeability, unknown> {
  return Result.map(decodeRawDcMergeability(body), (raw) => {
    if (raw.conflicted === true || raw.outcome?.toUpperCase() === "CONFLICTED") {
      return "conflicting";
    }
    if (raw.canMerge === true) return "mergeable";
    return "unknown";
  });
}

export function decodeDcDefaultBranchJson(body: string): Result.Result<string, unknown> {
  return Result.map(decodeRawDcBranch(body), (raw) => raw.displayId);
}

export function decodeDcRepositoryCloneUrlsJson(
  body: string,
): Result.Result<
  { readonly nameWithOwner: string; readonly url: string; readonly sshUrl: string },
  unknown
> {
  return Result.map(decodeRawDcRepository(body), (raw) => {
    const nameWithOwner = `${raw.project.key}/${raw.slug}`;
    const httpClone =
      raw.links?.clone?.find((entry) => entry.name.toLowerCase().startsWith("http"))?.href ??
      raw.links?.self?.[0]?.href ??
      nameWithOwner;
    const sshClone =
      raw.links?.clone?.find((entry) => entry.name.toLowerCase() === "ssh")?.href ?? httpClone;
    return { nameWithOwner, url: httpClone, sshUrl: sshClone };
  });
}

export function decodeDcDiffStatJson(
  body: string,
): Result.Result<
  { readonly additions: number; readonly deletions: number; readonly changedFiles: number },
  unknown
> {
  return Result.map(decodeRawDcDiffStat(body), (raw) => ({
    additions: 0,
    deletions: 0,
    changedFiles: raw.values?.length ?? 0,
  }));
}

export function decodeDcActivitiesJson(
  body: string,
  prWebUrl: string,
): Result.Result<DecodedDcActivities, unknown> {
  try {
    const parsed = JSON.parse(body) as {
      readonly values?: ReadonlyArray<RawDcActivity>;
      readonly isLastPage?: boolean;
      readonly nextPageStart?: number | null;
    };
    if (!parsed || !Array.isArray(parsed.values)) {
      return Result.fail(new Error("Invalid Bitbucket Data Center activities payload."));
    }
    const comments: Array<PullRequestComment> = [];
    const threads: Array<PullRequestReviewThread> = [];
    const commentVersions: Array<string> = [];
    const seenIds = new Set<string>();

    const toComment = (
      node: RawDcCommentNode,
      anchorPath: string | null,
      kind: "issue-comment" | "review-comment",
    ): PullRequestComment => {
      const createdAt = toIsoFromEpochMs(node.createdDate);
      const updatedMs = node.updatedDate ?? node.createdDate ?? 0;
      const createdMs = node.createdDate ?? 0;
      const edited = updatedMs > createdMs || (node.version ?? 0) > 0;
      const editedAt = edited ? toIsoFromEpochMs(updatedMs || createdMs) : undefined;
      return {
        id: String(node.id),
        kind,
        author: dcActor(node.author),
        body: node.text ?? "",
        createdAt,
        ...(editedAt !== undefined ? { editedAt } : {}),
        url: `${prWebUrl.replace(/\/+$/u, "")}/overview?commentId=${node.id}`,
        path: anchorPath,
        reviewState: null,
      };
    };

    const collectNested = (
      node: RawDcCommentNode,
      anchorPath: string | null,
      kind: "issue-comment" | "review-comment",
      targetList: Array<PullRequestComment>,
    ) => {
      const id = String(node.id);
      if (!seenIds.has(id)) {
        seenIds.add(id);
        const mapped = toComment(node, anchorPath, kind);
        targetList.push(mapped);
        commentVersions.push(
          `${id}:${node.version ?? 0}:${node.updatedDate ?? node.createdDate ?? 0}`,
        );
      }
      for (const child of node.comments ?? []) {
        collectNested(child, anchorPath, kind, targetList);
      }
    };

    for (const activity of parsed.values) {
      if (activity.action !== "COMMENTED" || !activity.comment) continue;
      const anchor = activity.commentAnchor ?? activity.comment.anchor;
      const anchorPath = anchor?.path?.trim() || null;
      if (anchorPath !== null) {
        const threadComments: Array<PullRequestComment> = [];
        collectNested(activity.comment, anchorPath, "review-comment", threadComments);
        if (threadComments.length > 0) {
          threads.push({
            id: String(activity.comment.id),
            path: anchorPath,
            line: anchor?.line ?? null,
            side: anchor?.lineType?.toUpperCase() === "REMOVED" ? "left" : "right",
            isResolved: activity.comment.state?.toUpperCase() === "RESOLVED",
            isOutdated: anchor?.orphaned === true,
            comments: threadComments.map(
              ({ kind: _k, path: _p, reviewState: _r, ...rest }) => rest,
            ),
            commentCount: threadComments.length,
          });
          comments.push(...threadComments);
        }
      } else {
        collectNested(activity.comment, null, "issue-comment", comments);
      }
    }

    comments.sort((left, right) => left.createdAt.localeCompare(right.createdAt));
    return Result.succeed({
      comments,
      threads,
      commentVersions: commentVersions.toSorted(),
      isLastPage: parsed.isLastPage !== false,
      nextPageStart: parsed.nextPageStart ?? null,
    });
  } catch (error) {
    return Result.fail(error);
  }
}
