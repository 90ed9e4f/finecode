import type { FineBitbucketAuthType } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const DEFAULT_TIMEOUT_MS = 25_000;
const JsonUnknownSchema = Schema.fromJsonString(Schema.Unknown);
const decodeJsonUnknown = Schema.decodeUnknownEffect(JsonUnknownSchema);
const encodeJsonUnknown = Schema.encodeUnknownEffect(JsonUnknownSchema);

export interface FineBitbucketConnectionAuth {
  readonly baseUrl: string;
  readonly authType: FineBitbucketAuthType;
  readonly username: string;
  readonly secret: string;
}

export interface FineBitbucketPullRequest {
  readonly id: number;
  readonly version: number;
  readonly title: string;
  readonly description: string;
  readonly state: string;
  readonly sourceBranch: string;
  readonly targetBranch: string;
  readonly headSha: string | null;
  readonly sourceProjectKey: string | null;
  readonly sourceRepoSlug: string | null;
  readonly targetProjectKey: string;
  readonly targetRepoSlug: string;
  readonly author: string | null;
  readonly updatedAt: string;
  readonly url: string;
}

export interface FineBitbucketCommentNode {
  readonly id: string;
  readonly version: number;
  readonly text: string;
  readonly author: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly createdDateMs: number;
  readonly updatedDateMs: number;
  readonly parentId: string | null;
  readonly replies: ReadonlyArray<FineBitbucketCommentNode>;
}

export class FineBitbucketClientError extends Schema.TaggedError<FineBitbucketClientError>()(
  "FineBitbucketClientError",
  {
    operation: Schema.String,
    reason: Schema.Literals([
      "auth_expired",
      "forbidden",
      "not_found",
      "bad_request",
      "rate_limited",
      "network",
      "invalid_response",
    ]),
    detail: Schema.String,
    statusCode: Schema.optional(Schema.Number),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.detail;
  }
}

export function normalizeBitbucketBaseUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (!parsed.hostname) return null;
    const cleanPath = parsed.pathname
      .replace(/\/(?:projects|users|rest|scm)\b.*$/i, "")
      .replace(/\/+$/u, "");
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return null;
  }
}

export function parseBitbucketDcPullRequestUrl(input: string): {
  readonly baseUrl: string;
  readonly host: string;
  readonly projectKey: string;
  readonly repoSlug: string;
  readonly prNumber: number;
} | null {
  let parsed: URL;
  try {
    parsed = new URL(input.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  const projectMatch = /^\/projects\/([^/]+)\/repos\/([^/]+)\/pull-requests\/(\d+)(?:\/|$)/u.exec(
    parsed.pathname,
  );
  if (projectMatch?.[1] && projectMatch[2] && projectMatch[3]) {
    const prNumber = Number(projectMatch[3]);
    if (!Number.isSafeInteger(prNumber) || prNumber <= 0) return null;
    return {
      baseUrl: parsed.origin,
      host: parsed.hostname.toLowerCase(),
      projectKey: projectMatch[1],
      repoSlug: projectMatch[2],
      prNumber,
    };
  }
  const userMatch = /^\/users\/([^/]+)\/repos\/([^/]+)\/pull-requests\/(\d+)(?:\/|$)/u.exec(
    parsed.pathname,
  );
  if (userMatch?.[1] && userMatch[2] && userMatch[3]) {
    const prNumber = Number(userMatch[3]);
    if (!Number.isSafeInteger(prNumber) || prNumber <= 0) return null;
    return {
      baseUrl: parsed.origin,
      host: parsed.hostname.toLowerCase(),
      projectKey: `~${userMatch[1]}`,
      repoSlug: userMatch[2],
      prNumber,
    };
  }
  return null;
}

function normalizeProjectKeyForApi(projectKey: string): string {
  const trimmed = projectKey.trim();
  return trimmed.startsWith("~") ? `~${trimmed.slice(1)}` : trimmed.toUpperCase();
}

function repoApiPrefix(projectKey: string, repoSlug: string): string {
  return `/rest/api/1.0/projects/${encodeURIComponent(normalizeProjectKeyForApi(projectKey))}/repos/${encodeURIComponent(repoSlug.trim())}`;
}

export function buildBitbucketDcPrUrl(
  baseUrl: string,
  projectKey: string,
  repoSlug: string,
  prNumber: number,
): string {
  const cleanBase = baseUrl.replace(/\/+$/u, "");
  if (projectKey.startsWith("~")) {
    return `${cleanBase}/users/${encodeURIComponent(projectKey.slice(1))}/repos/${encodeURIComponent(repoSlug)}/pull-requests/${prNumber}`;
  }
  return `${cleanBase}/projects/${encodeURIComponent(projectKey.toUpperCase())}/repos/${encodeURIComponent(repoSlug)}/pull-requests/${prNumber}`;
}

function buildAuthHeaders(auth: FineBitbucketConnectionAuth): Record<string, string> {
  const secret = auth.secret.trim();
  if (!secret) return {};
  if (auth.authType === "bearer") {
    return { Authorization: `Bearer ${secret}` };
  }
  if (auth.authType === "basic") {
    const encoded = Buffer.from(`${auth.username.trim()}:${secret}`, "utf8").toString("base64");
    return { Authorization: `Basic ${encoded}` };
  }
  return { Cookie: secret };
}

function toIsoMs(ms: unknown): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) {
    return "1970-01-01T00:00:00.000Z";
  }
  return DateTime.formatIso(DateTime.makeUnsafe(ms));
}

function extractUserSlug(user: unknown): string | null {
  if (!user || typeof user !== "object") return null;
  const record = user as Record<string, unknown>;
  const slug = typeof record.slug === "string" ? record.slug.trim() : "";
  if (slug) return slug;
  const name = typeof record.name === "string" ? record.name.trim() : "";
  if (name) return name;
  const displayName = typeof record.displayName === "string" ? record.displayName.trim() : "";
  return displayName || null;
}

function normalizeCommentNode(
  raw: unknown,
  parentId: string | null,
): FineBitbucketCommentNode | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.id !== "number" && typeof record.id !== "string") return null;
  const id = String(record.id);
  const version =
    typeof record.version === "number" && Number.isFinite(record.version) ? record.version : 0;
  const text = typeof record.text === "string" ? record.text : "";
  const createdDateMs = typeof record.createdDate === "number" ? record.createdDate : 0;
  const updatedDateMs = typeof record.updatedDate === "number" ? record.updatedDate : createdDateMs;
  const rawReplies = Array.isArray(record.comments) ? record.comments : [];
  const replies: Array<FineBitbucketCommentNode> = [];
  for (const child of rawReplies) {
    const mapped = normalizeCommentNode(child, id);
    if (mapped) replies.push(mapped);
  }
  return {
    id,
    version,
    text,
    author: extractUserSlug(record.author),
    createdAt: toIsoMs(createdDateMs),
    updatedAt: toIsoMs(updatedDateMs),
    createdDateMs,
    updatedDateMs,
    parentId,
    replies,
  };
}

function normalizePullRequest(
  raw: unknown,
  baseUrl: string,
  fallbackProjectKey: string,
  fallbackRepoSlug: string,
): FineBitbucketPullRequest | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.id !== "number") return null;
  const fromRef = (record.fromRef ?? {}) as Record<string, unknown>;
  const toRef = (record.toRef ?? {}) as Record<string, unknown>;
  const fromRepo = (fromRef.repository ?? {}) as Record<string, unknown>;
  const fromProject = (fromRepo.project ?? {}) as Record<string, unknown>;
  const toRepo = (toRef.repository ?? {}) as Record<string, unknown>;
  const toProject = (toRepo.project ?? {}) as Record<string, unknown>;
  const authorObj = (record.author ?? {}) as Record<string, unknown>;
  const links = (record.links ?? {}) as Record<string, unknown>;
  const selfLinks = Array.isArray(links.self)
    ? (links.self as ReadonlyArray<Record<string, unknown>>)
    : [];
  const targetProjectKey =
    typeof toProject.key === "string" && toProject.key.trim().length > 0
      ? toProject.key.trim()
      : fallbackProjectKey;
  const targetRepoSlug =
    typeof toRepo.slug === "string" && toRepo.slug.trim().length > 0
      ? toRepo.slug.trim()
      : fallbackRepoSlug;
  const selfHref = typeof selfLinks[0]?.href === "string" ? selfLinks[0].href.trim() : "";

  return {
    id: record.id,
    version: typeof record.version === "number" ? record.version : 0,
    title: typeof record.title === "string" ? record.title : `PR #${record.id}`,
    description: typeof record.description === "string" ? record.description : "",
    state: typeof record.state === "string" ? record.state : "OPEN",
    sourceBranch: typeof fromRef.displayId === "string" ? fromRef.displayId : "",
    targetBranch: typeof toRef.displayId === "string" ? toRef.displayId : "",
    headSha:
      typeof fromRef.latestCommit === "string" && fromRef.latestCommit.trim().length > 0
        ? fromRef.latestCommit.trim()
        : null,
    sourceProjectKey: typeof fromProject.key === "string" ? fromProject.key.trim() : null,
    sourceRepoSlug: typeof fromRepo.slug === "string" ? fromRepo.slug.trim() : null,
    targetProjectKey,
    targetRepoSlug,
    author: extractUserSlug(authorObj.user),
    updatedAt: toIsoMs(record.updatedDate ?? record.createdDate),
    url: selfHref || buildBitbucketDcPrUrl(baseUrl, targetProjectKey, targetRepoSlug, record.id),
  };
}

export interface FineBitbucketClient {
  readonly getAuthHeaders: () => Readonly<Record<string, string>>;
  readonly probeViewer: () => Effect.Effect<string | null, FineBitbucketClientError>;
  readonly listOpenPullRequests: (input: {
    readonly projectKey: string;
    readonly repoSlug: string;
    readonly targetBranch?: string;
    readonly limit?: number;
  }) => Effect.Effect<ReadonlyArray<FineBitbucketPullRequest>, FineBitbucketClientError>;
  readonly getPullRequest: (input: {
    readonly projectKey: string;
    readonly repoSlug: string;
    readonly prNumber: number;
  }) => Effect.Effect<FineBitbucketPullRequest, FineBitbucketClientError>;
  readonly listPullRequestCommentTrees: (input: {
    readonly projectKey: string;
    readonly repoSlug: string;
    readonly prNumber: number;
  }) => Effect.Effect<ReadonlyArray<FineBitbucketCommentNode>, FineBitbucketClientError>;
  readonly postPullRequestComment: (input: {
    readonly projectKey: string;
    readonly repoSlug: string;
    readonly prNumber: number;
    readonly text: string;
    readonly parentCommentId?: string;
  }) => Effect.Effect<FineBitbucketCommentNode, FineBitbucketClientError>;
}

export function createFineBitbucketClient(
  auth: FineBitbucketConnectionAuth,
  fetchFn: typeof fetch = fetch,
): FineBitbucketClient {
  const baseUrl = (normalizeBitbucketBaseUrl(auth.baseUrl) ?? auth.baseUrl).replace(/\/+$/u, "");

  const requestRaw = Effect.fn("FineBitbucketClient.requestRaw")(function* (
    operation: string,
    path: string,
    init: { readonly method?: "GET" | "POST" | "PUT"; readonly body?: unknown } = {},
  ): Effect.fn.Return<
    { readonly status: number; readonly headers: Headers; readonly text: string },
    FineBitbucketClientError
  > {
    const encodedBody =
      init.body !== undefined
        ? yield* encodeJsonUnknown(init.body).pipe(
            Effect.mapError(
              (cause) =>
                new FineBitbucketClientError({
                  operation,
                  reason: "bad_request",
                  detail: `Failed to serialize Bitbucket Data Center request body (${operation}).`,
                  cause,
                }),
            ),
          )
        : undefined;
    const res = yield* Effect.tryPromise({
      try: async () => {
        const headers: Record<string, string> = {
          Accept: "application/json, text/plain;q=0.5",
          ...buildAuthHeaders(auth),
          ...(encodedBody !== undefined ? { "Content-Type": "application/json" } : {}),
        };
        const response = await fetchFn(`${baseUrl}${path}`, {
          method: init.method ?? "GET",
          headers,
          ...(encodedBody !== undefined ? { body: encodedBody } : {}),
          redirect: "manual",
          signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
        });
        const text = await response.text();
        return { status: response.status, headers: response.headers, text };
      },
      catch: (error) =>
        new FineBitbucketClientError({
          operation,
          reason: "network",
          detail: `Bitbucket Data Center request failed (${operation}): ${error instanceof Error ? error.message : String(error)}`,
        }),
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location") ?? "";
      if (/login|sso|auth/i.test(location)) {
        return yield* new FineBitbucketClientError({
          operation,
          reason: "auth_expired",
          statusCode: res.status,
          detail:
            "Bitbucket Data Center redirected to login; credentials or session cookie expired. Update credentials and retry.",
        });
      }
    }
    if (res.status === 401) {
      return yield* new FineBitbucketClientError({
        operation,
        reason: "auth_expired",
        statusCode: 401,
        detail:
          "Bitbucket Data Center returned HTTP 401 Unauthorized. Check or renew the HTTP access token / credentials.",
      });
    }
    if (res.status === 403) {
      return yield* new FineBitbucketClientError({
        operation,
        reason: "forbidden",
        statusCode: 403,
        detail:
          "Bitbucket Data Center returned HTTP 403 Forbidden. Ensure this account has repository and pull-request comment permissions.",
      });
    }
    if (res.status === 404) {
      return yield* new FineBitbucketClientError({
        operation,
        reason: "not_found",
        statusCode: 404,
        detail: `Bitbucket Data Center resource not found (${operation}).`,
      });
    }
    if (res.status === 429) {
      return yield* new FineBitbucketClientError({
        operation,
        reason: "rate_limited",
        statusCode: 429,
        detail: "Bitbucket Data Center rate limit exceeded (HTTP 429).",
      });
    }
    if (res.status >= 400) {
      return yield* new FineBitbucketClientError({
        operation,
        reason: "bad_request",
        statusCode: res.status,
        detail: `Bitbucket Data Center returned HTTP ${res.status} (${operation}).`,
      });
    }
    return res;
  });

  const requestJson = (
    operation: string,
    path: string,
    init: { readonly method?: "GET" | "POST" | "PUT"; readonly body?: unknown } = {},
  ): Effect.Effect<unknown, FineBitbucketClientError> =>
    requestRaw(operation, path, init).pipe(
      Effect.flatMap((res) =>
        decodeJsonUnknown(res.text).pipe(
          Effect.mapError(
            (cause) =>
              new FineBitbucketClientError({
                operation,
                reason: "invalid_response",
                statusCode: res.status,
                detail: `Bitbucket Data Center returned non-JSON response for ${operation}.`,
                cause,
              }),
          ),
        ),
      ),
    );

  return {
    getAuthHeaders: () => buildAuthHeaders(auth),

    probeViewer: () =>
      requestRaw("probeViewer", "/plugins/servlet/applinks/whoami").pipe(
        Effect.map((res) => {
          const fromHeader = res.headers.get("x-ausername")?.trim() ?? "";
          const fromBody = res.text.trim();
          const candidate = fromBody && !fromBody.startsWith("<") ? fromBody : fromHeader || null;
          return candidate;
        }),
      ),

    listOpenPullRequests: Effect.fn("FineBitbucketClient.listOpenPullRequests")(function* (input) {
      const prefix = repoApiPrefix(input.projectKey, input.repoSlug);
      const results: Array<FineBitbucketPullRequest> = [];
      const maxItems = Math.max(1, Math.min(input.limit ?? 100, 200));
      let start = 0;
      for (let page = 0; page < 5; page += 1) {
        const params = new URLSearchParams({
          state: "OPEN",
          direction: "INCOMING",
          limit: String(Math.min(100, maxItems)),
          start: String(start),
        });
        if (input.targetBranch?.trim()) {
          const cleanTarget = input.targetBranch.trim().replace(/^refs\/heads\//u, "");
          params.set("at", `refs/heads/${cleanTarget}`);
        }
        const payload = yield* requestJson(
          "listOpenPullRequests",
          `${prefix}/pull-requests?${params.toString()}`,
        );
        if (!payload || typeof payload !== "object") {
          return yield* new FineBitbucketClientError({
            operation: "listOpenPullRequests",
            reason: "invalid_response",
            detail: "Invalid pull-request list payload from Bitbucket Data Center.",
          });
        }
        const pageObj = payload as Record<string, unknown>;
        const values = Array.isArray(pageObj.values) ? pageObj.values : [];
        for (const entry of values) {
          const pr = normalizePullRequest(entry, baseUrl, input.projectKey, input.repoSlug);
          if (pr) results.push(pr);
        }
        if (
          pageObj.isLastPage !== false ||
          typeof pageObj.nextPageStart !== "number" ||
          results.length >= maxItems
        ) {
          break;
        }
        start = pageObj.nextPageStart;
      }
      return results.slice(0, maxItems);
    }),

    getPullRequest: (input) =>
      requestJson(
        "getPullRequest",
        `${repoApiPrefix(input.projectKey, input.repoSlug)}/pull-requests/${input.prNumber}`,
      ).pipe(
        Effect.flatMap((payload) => {
          const pr = normalizePullRequest(payload, baseUrl, input.projectKey, input.repoSlug);
          return pr
            ? Effect.succeed(pr)
            : Effect.fail(
                new FineBitbucketClientError({
                  operation: "getPullRequest",
                  reason: "invalid_response",
                  detail: `Bitbucket Data Center returned invalid PR #${input.prNumber} payload.`,
                }),
              );
        }),
      ),

    listPullRequestCommentTrees: Effect.fn("FineBitbucketClient.listPullRequestCommentTrees")(
      function* (input) {
        const prefix = repoApiPrefix(input.projectKey, input.repoSlug);
        const trees: Array<FineBitbucketCommentNode> = [];
        const seenIds = new Set<string>();
        let start = 0;
        for (let page = 0; page < 10; page += 1) {
          const payload = yield* requestJson(
            "listPullRequestActivities",
            `${prefix}/pull-requests/${input.prNumber}/activities?limit=100&start=${start}`,
          );
          if (!payload || typeof payload !== "object") {
            return yield* new FineBitbucketClientError({
              operation: "listPullRequestActivities",
              reason: "invalid_response",
              detail: "Invalid activities payload from Bitbucket Data Center.",
            });
          }
          const pageObj = payload as Record<string, unknown>;
          const values = Array.isArray(pageObj.values) ? pageObj.values : [];
          for (const entry of values) {
            if (!entry || typeof entry !== "object") continue;
            const activity = entry as Record<string, unknown>;
            if (activity.action !== "COMMENTED") continue;
            const mapped = normalizeCommentNode(activity.comment, null);
            if (mapped && !seenIds.has(mapped.id)) {
              seenIds.add(mapped.id);
              trees.push(mapped);
            }
          }
          if (pageObj.isLastPage !== false || typeof pageObj.nextPageStart !== "number") {
            break;
          }
          start = pageObj.nextPageStart;
        }
        return trees;
      },
    ),

    postPullRequestComment: (input) =>
      requestJson(
        "postPullRequestComment",
        `${repoApiPrefix(input.projectKey, input.repoSlug)}/pull-requests/${input.prNumber}/comments`,
        {
          method: "POST",
          body:
            input.parentCommentId !== undefined
              ? { text: input.text, parent: { id: Number(input.parentCommentId) } }
              : { text: input.text },
        },
      ).pipe(
        Effect.flatMap((payload) => {
          const created = normalizeCommentNode(payload, input.parentCommentId ?? null);
          return created
            ? Effect.succeed(created)
            : Effect.fail(
                new FineBitbucketClientError({
                  operation: "postPullRequestComment",
                  reason: "invalid_response",
                  detail: "Bitbucket Data Center returned invalid comment creation payload.",
                }),
              );
        }),
      ),
  };
}
