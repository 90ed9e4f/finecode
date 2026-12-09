import type { FineKmsChangeItem, FineKmsUserDigest, FineKmsWatchedUser } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const DEFAULT_TIMEOUT_MS = 25_000;
const VERSION_FETCH_CONCURRENCY = 5;
const MAX_CANDIDATE_PAGES = 200;
const MAX_CANDIDATE_COMMENTS = 100;
const localZone = DateTime.zoneMakeLocal();

export class FineKmsClientError extends Schema.TaggedError<FineKmsClientError>()(
  "FineKmsClientError",
  {
    operation: Schema.String,
    status: Schema.NullOr(Schema.Number),
    authExpired: Schema.Boolean,
    detail: Schema.String,
  },
) {}

const isFineKmsClientError = Schema.is(FineKmsClientError);

export interface FineKmsConnectionAuth {
  readonly baseUrl: string;
  readonly token: string;
}

export interface FineKmsProbeInfo {
  readonly username: string;
  readonly userKey: string | null;
  readonly displayName: string;
}

export interface FineKmsScanDayResult {
  readonly dateKey: string;
  readonly endDateKey: string | null;
  readonly totalChanges: number;
  readonly pageCreatedCount: number;
  readonly pageUpdatedCount: number;
  readonly commentCount: number;
  readonly users: ReadonlyArray<FineKmsUserDigest>;
}

export interface FineKmsClient {
  readonly probe: (
    auth: FineKmsConnectionAuth,
  ) => Effect.Effect<FineKmsProbeInfo, FineKmsClientError>;
  readonly searchUsers: (
    auth: FineKmsConnectionAuth,
    query: string,
  ) => Effect.Effect<ReadonlyArray<FineKmsWatchedUser>, FineKmsClientError>;
  readonly scanChangesForDate: (input: {
    readonly auth: FineKmsConnectionAuth;
    readonly watchedUsers: ReadonlyArray<FineKmsWatchedUser>;
    readonly dateKey: string;
    readonly endDateKey?: string | null;
    readonly upperBoundMs?: number | null;
    readonly includeComments: boolean;
  }) => Effect.Effect<FineKmsScanDayResult, FineKmsClientError>;
}

export function normalizeKmsBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return withScheme.replace(/\/+$/, "");
}

function toLocalParts(epochMs: number) {
  return DateTime.toParts(DateTime.setZone(DateTime.makeUnsafe(epochMs), localZone));
}

export function formatLocalDateKeyFromMillis(ms: number): string {
  const parts = toLocalParts(ms);
  const year = parts.year;
  const month = String(parts.month).padStart(2, "0");
  const day = String(parts.day).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function getYesterdayLocalDateKey(nowMs: number): string {
  const zoned = DateTime.setZone(DateTime.makeUnsafe(nowMs), localZone);
  const yesterday = DateTime.subtract(zoned, { days: 1 });
  return formatLocalDateKeyFromMillis(DateTime.toEpochMillis(yesterday));
}

export function parseLocalDateBounds(dateKey: string): {
  readonly startMs: number;
  readonly endMs: number;
  readonly cqlSinceDateKey: string;
} | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const startOpt = DateTime.makeZoned(
    { year, month, day, hour: 0, minute: 0, second: 0 },
    { timeZone: localZone, adjustForTimeZone: true },
  );
  if (Option.isNone(startOpt)) return null;
  const start = startOpt.value;
  const parts = DateTime.toParts(start);
  if (parts.year !== year || parts.month !== month || parts.day !== day) {
    return null;
  }
  const end = DateTime.add(start, { days: 1 });
  // Widen CQL query by 1 day to avoid server-vs-client timezone boundary misses;
  // exact filtering is performed on version timestamps in local time.
  const prev = DateTime.subtract(start, { days: 1 });
  return {
    startMs: DateTime.toEpochMillis(start),
    endMs: DateTime.toEpochMillis(end),
    cqlSinceDateKey: formatLocalDateKeyFromMillis(DateTime.toEpochMillis(prev)),
  };
}

export function isValidScanTime(scanTime: string): boolean {
  const match = /^(\d{2}):(\d{2})$/.exec(scanTime.trim());
  if (!match) return false;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59;
}

export function isScanDueAtMillis(nowMs: number, scanTime: string): boolean {
  if (!isValidScanTime(scanTime)) return false;
  const [hoursStr, minutesStr] = scanTime.trim().split(":");
  const targetMinutes = Number(hoursStr) * 60 + Number(minutesStr);
  const parts = toLocalParts(nowMs);
  const currentMinutes = parts.hour * 60 + parts.minute;
  return currentMinutes >= targetMinutes;
}

function escapeCqlString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function resolveConfluenceUrl(
  baseUrl: string,
  webui: string | null | undefined,
  pageId: string,
): string {
  const normalizedBase = normalizeKmsBaseUrl(baseUrl);
  const trimmedWebui = typeof webui === "string" ? webui.trim() : "";
  if (trimmedWebui) {
    if (/^https?:\/\//i.test(trimmedWebui)) {
      return trimmedWebui;
    }
    const cleanWebui = trimmedWebui.startsWith("/") ? trimmedWebui : `/${trimmedWebui}`;
    // Avoid duplicating context path if webui already includes it
    try {
      const parsed = new URL(normalizedBase);
      const basePath = parsed.pathname.replace(/\/+$/, "");
      if (basePath && cleanWebui.startsWith(`${basePath}/`)) {
        return `${parsed.origin}${cleanWebui}`;
      }
      return `${normalizedBase}${cleanWebui}`;
    } catch {
      return `${normalizedBase}${cleanWebui}`;
    }
  }
  return `${normalizedBase}/pages/viewpage.action?pageId=${encodeURIComponent(pageId)}`;
}

export function buildConfluenceDiffUrl(
  baseUrl: string,
  pageId: string,
  fromVersion: number,
  toVersion: number,
): string {
  const normalizedBase = normalizeKmsBaseUrl(baseUrl);
  return `${normalizedBase}/pages/diffpagesbyversion.action?pageId=${encodeURIComponent(pageId)}&selectedPageVersions=${fromVersion}&selectedPageVersions=${toVersion}`;
}

function stripHtmlToExcerpt(html: string | null | undefined, maxLen = 160): string | null {
  if (!html) return null;
  const plain = html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return null;
  return plain.length > maxLen ? `${plain.slice(0, maxLen - 1)}…` : plain;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

interface ActorIdentity {
  readonly username: string | null;
  readonly userKey: string | null;
  readonly displayName: string | null;
}

function extractActor(raw: unknown): ActorIdentity {
  const rec = asRecord(raw);
  if (!rec) return { username: null, userKey: null, displayName: null };
  return {
    username: asString(rec.username) ?? asString(rec.accountId),
    userKey: asString(rec.userKey),
    displayName: asString(rec.displayName) ?? asString(rec.publicName) ?? asString(rec.username),
  };
}

function matchWatchedUser(
  actor: ActorIdentity,
  watchedUsers: ReadonlyArray<FineKmsWatchedUser>,
): FineKmsWatchedUser | null {
  const actorUserLower = actor.username?.toLowerCase() ?? null;
  const actorKeyLower = actor.userKey?.toLowerCase() ?? null;
  for (const user of watchedUsers) {
    if (actorUserLower && user.username.toLowerCase() === actorUserLower) {
      return user;
    }
    if (actorKeyLower && user.userKey && user.userKey.toLowerCase() === actorKeyLower) {
      return user;
    }
  }
  return null;
}

async function fetchConfluenceJson(
  fetchImpl: typeof fetch,
  auth: FineKmsConnectionAuth,
  operation: string,
  pathAndQuery: string,
): Promise<unknown> {
  const baseUrl = normalizeKmsBaseUrl(auth.baseUrl);
  if (!baseUrl) {
    throw new FineKmsClientError({
      operation,
      status: null,
      authExpired: false,
      detail: "Confluence base URL is not configured.",
    });
  }
  const url = `${baseUrl}${pathAndQuery.startsWith("/") ? pathAndQuery : `/${pathAndQuery}`}`;
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${auth.token.trim()}`,
        Accept: "application/json",
        "X-Atlassian-Token": "no-check",
      },
      redirect: "manual",
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });

    if (
      response.status === 401 ||
      response.status === 403 ||
      (response.status >= 300 && response.status < 400)
    ) {
      throw new FineKmsClientError({
        operation,
        status: response.status,
        authExpired: true,
        detail:
          response.status >= 300 && response.status < 400
            ? `Confluence redirected (${response.status}); please verify the PAT token and base URL.`
            : `Confluence authentication failed (${response.status}); please check or regenerate your PAT token.`,
      });
    }

    const contentType = response.headers.get("content-type") ?? "";
    const bodyText = await response.text();

    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const parsed = JSON.parse(bodyText) as Record<string, unknown>;
        const msg = asString(parsed.message) ?? asString(asRecord(parsed.data)?.message);
        if (msg) detail = `${detail}: ${msg}`;
      } catch {
        const snippet = stripHtmlToExcerpt(bodyText, 120);
        if (snippet) detail = `${detail}: ${snippet}`;
      }
      throw new FineKmsClientError({
        operation,
        status: response.status,
        authExpired: false,
        detail,
      });
    }

    if (!contentType.includes("json") && bodyText.trim().startsWith("<")) {
      throw new FineKmsClientError({
        operation,
        status: response.status,
        authExpired: true,
        detail:
          "Confluence returned an HTML page instead of JSON (token may be invalid or SSO intercepted the request).",
      });
    }

    try {
      return JSON.parse(bodyText);
    } catch (cause) {
      throw new FineKmsClientError({
        operation,
        status: response.status,
        authExpired: false,
        detail: `Failed to parse Confluence JSON response: ${cause instanceof Error ? cause.message : String(cause)}`,
      });
    }
  } catch (err) {
    if (isFineKmsClientError(err)) throw err;
    throw new FineKmsClientError({
      operation,
      status: null,
      authExpired: false,
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

export function createFineKmsClient(fetchImpl: typeof fetch = fetch): FineKmsClient {
  const request = (auth: FineKmsConnectionAuth, operation: string, pathAndQuery: string) =>
    Effect.tryPromise({
      try: () => fetchConfluenceJson(fetchImpl, auth, operation, pathAndQuery),
      catch: (err) =>
        isFineKmsClientError(err)
          ? err
          : new FineKmsClientError({
              operation,
              status: null,
              authExpired: false,
              detail: err instanceof Error ? err.message : String(err),
            }),
    });

  const probe: FineKmsClient["probe"] = Effect.fn("FineKmsClient.probe")(function* (auth) {
    const raw = yield* request(auth, "probe", "/rest/api/user/current");
    const rec = asRecord(raw);
    const username = asString(rec?.username) ?? asString(rec?.accountId);
    const displayName = asString(rec?.displayName) ?? username;
    if (!username || !displayName) {
      return yield* new FineKmsClientError({
        operation: "probe",
        status: 401,
        authExpired: true,
        detail: "Confluence returned an anonymous user; PAT token may be invalid.",
      });
    }
    return {
      username,
      userKey: asString(rec?.userKey),
      displayName,
    };
  });

  const searchUsers: FineKmsClient["searchUsers"] = Effect.fn("FineKmsClient.searchUsers")(
    function* (auth, query) {
      const trimmed = query.trim();
      if (!trimmed) return [];
      const escaped = escapeCqlString(trimmed);
      const found: FineKmsWatchedUser[] = [];
      const seen = new Set<string>();

      const pushUser = (rawUser: unknown) => {
        const rec = asRecord(rawUser);
        const actor = extractActor(rawUser);
        if (!actor.username) return;
        const key = actor.username.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        found.push({
          username: actor.username,
          userKey: actor.userKey,
          displayName: actor.displayName ?? asString(rec?.title) ?? actor.username,
        });
      };

      // Confluence 7.19 Server/Data Center uses /rest/api/search?cql=type=user...
      const cql = `type=user AND user.fullname ~ "${escaped}"`;
      const searchRaw = yield* request(
        auth,
        "searchUsers",
        `/rest/api/search?cql=${encodeURIComponent(cql)}&limit=15`,
      ).pipe(Effect.orElseSucceed(() => null));

      const results = Array.isArray(asRecord(searchRaw)?.results)
        ? (asRecord(searchRaw)!.results as ReadonlyArray<unknown>)
        : [];
      for (const entry of results) {
        const rec = asRecord(entry);
        pushUser(rec?.user ?? rec);
      }

      // Fallback to Confluence 7.19 prototype user search (matches both username and displayName)
      if (found.length === 0) {
        const protoRaw = yield* request(
          auth,
          "searchUsersPrototype",
          `/rest/prototype/1/search/user.json?query=${encodeURIComponent(trimmed)}&max-results=15`,
        ).pipe(Effect.orElseSucceed(() => null));
        const protoResults = Array.isArray(asRecord(protoRaw)?.result)
          ? (asRecord(protoRaw)!.result as ReadonlyArray<unknown>)
          : [];
        for (const entry of protoResults) {
          pushUser(entry);
        }
      }

      if (found.length === 0) {
        const exactRaw = yield* request(
          auth,
          "getUserByUsername",
          `/rest/api/user?username=${encodeURIComponent(trimmed)}`,
        ).pipe(Effect.orElseSucceed(() => null));
        if (exactRaw) {
          pushUser(exactRaw);
        }
      }

      return found;
    },
  );

  const fetchPagedCql = Effect.fn("FineKmsClient.fetchPagedCql")(function* (input: {
    readonly auth: FineKmsConnectionAuth;
    readonly operation: string;
    readonly cql: string;
    readonly expand: string;
    readonly maxItems: number;
  }) {
    const items: Record<string, unknown>[] = [];
    let start = 0;
    const pageSize = 50;

    while (items.length < input.maxItems) {
      const limit = Math.min(pageSize, input.maxItems - items.length);
      const raw = yield* request(
        input.auth,
        input.operation,
        `/rest/api/content/search?cql=${encodeURIComponent(input.cql)}&expand=${encodeURIComponent(input.expand)}&limit=${limit}&start=${start}`,
      );
      const rec = asRecord(raw);
      const results = Array.isArray(rec?.results) ? rec.results : [];
      for (const entry of results) {
        const itemRec = asRecord(entry);
        if (itemRec) items.push(itemRec);
      }
      const size = asNumber(rec?.size) ?? results.length;
      if (size < limit || results.length === 0) break;
      start += size;
    }

    return items;
  });

  const scanChangesForDate: FineKmsClient["scanChangesForDate"] = Effect.fn(
    "FineKmsClient.scanChangesForDate",
  )(function* ({ auth, watchedUsers, dateKey, endDateKey, upperBoundMs, includeComments }) {
    const startBounds = parseLocalDateBounds(dateKey);
    if (!startBounds) {
      return yield* new FineKmsClientError({
        operation: "scanChangesForDate",
        status: null,
        authExpired: false,
        detail: `Invalid dateKey '${dateKey}'. Expected YYYY-MM-DD.`,
      });
    }

    const normalizedEndDateKey =
      typeof endDateKey === "string" && endDateKey.trim().length > 0 ? endDateKey.trim() : null;
    let endMs = startBounds.endMs;
    if (normalizedEndDateKey) {
      const endBounds = parseLocalDateBounds(normalizedEndDateKey);
      if (!endBounds) {
        return yield* new FineKmsClientError({
          operation: "scanChangesForDate",
          status: null,
          authExpired: false,
          detail: `Invalid endDateKey '${normalizedEndDateKey}'. Expected YYYY-MM-DD.`,
        });
      }
      endMs = endBounds.endMs;
    }
    if (typeof upperBoundMs === "number" && Number.isFinite(upperBoundMs)) {
      endMs = Math.max(startBounds.startMs, upperBoundMs + 1);
    }
    if (endMs < startBounds.startMs) {
      return yield* new FineKmsClientError({
        operation: "scanChangesForDate",
        status: null,
        authExpired: false,
        detail: `End date '${normalizedEndDateKey ?? ""}' cannot be earlier than start date '${dateKey}'.`,
      });
    }

    const bounds = {
      startMs: startBounds.startMs,
      endMs,
      cqlSinceDateKey: startBounds.cqlSinceDateKey,
    };

    const baseUrl = normalizeKmsBaseUrl(auth.baseUrl);
    if (watchedUsers.length === 0) {
      return {
        dateKey,
        endDateKey: normalizedEndDateKey,
        totalChanges: 0,
        pageCreatedCount: 0,
        pageUpdatedCount: 0,
        commentCount: 0,
        users: [],
      };
    }

    // Resolve manually entered display names (e.g. "sevn-缪荣") to their real Confluence username/userKey.
    const resolvedWatchedUsers = yield* Effect.forEach(
      watchedUsers,
      (user) =>
        Effect.gen(function* () {
          if (user.userKey) return user;
          const candidates = yield* searchUsers(auth, user.username).pipe(
            Effect.orElseSucceed(() => [] as ReadonlyArray<FineKmsWatchedUser>),
          );
          const lower = user.username.toLowerCase();
          const exact = candidates.find(
            (c) => c.username.toLowerCase() === lower || c.displayName.toLowerCase() === lower,
          );
          if (exact) return exact;
          if (candidates.length === 1) return candidates[0]!;
          return user;
        }),
      { concurrency: VERSION_FETCH_CONCURRENCY },
    );

    const changesByUser = new Map<string, FineKmsChangeItem[]>();
    for (const user of resolvedWatchedUsers) {
      changesByUser.set(user.username.toLowerCase(), []);
    }

    const userListCql = resolvedWatchedUsers
      .map((user) => `"${escapeCqlString(user.username)}"`)
      .join(", ");

    // 1. Fetch candidate pages & blogposts modified since cqlSinceDateKey where any watched user contributed.
    const pageCql = `type in (page, blogpost) AND contributor in (${userListCql}) AND lastModified >= "${bounds.cqlSinceDateKey}" order by lastModified desc`;
    const candidatePages = yield* fetchPagedCql({
      auth,
      operation: "searchCandidatePages",
      cql: pageCql,
      expand: "space,version,history.lastUpdated",
      maxItems: MAX_CANDIDATE_PAGES,
    });

    // 2. For each candidate page, fetch version history and strictly filter versions by watched user + local date window.
    const pageVersionEntries = yield* Effect.forEach(
      candidatePages,
      (page) =>
        Effect.gen(function* () {
          const pageId = asString(page.id);
          if (!pageId) return { page, versions: [] as ReadonlyArray<Record<string, unknown>> };

          // Confluence 7.19 Server/Data Center exposes page version history under /rest/experimental/content/{id}/version;
          // fall back to /rest/api/content/{id}/version (Confluence 8+/9+) and finally the expanded latest version.
          const rawVersions = yield* request(
            auth,
            "getPageVersions",
            `/rest/experimental/content/${encodeURIComponent(pageId)}/version?limit=50&start=0`,
          ).pipe(
            Effect.catchIf(
              (err) => !err.authExpired,
              () =>
                request(
                  auth,
                  "getPageVersionsFallback",
                  `/rest/api/content/${encodeURIComponent(pageId)}/version?limit=50&start=0`,
                ).pipe(
                  Effect.catchIf(
                    (err) => !err.authExpired,
                    () => {
                      const latest = asRecord(page.version);
                      return Effect.succeed(latest ? { results: [latest] } : { results: [] });
                    },
                  ),
                ),
            ),
          );

          const list = Array.isArray(asRecord(rawVersions)?.results)
            ? (asRecord(rawVersions)!.results as ReadonlyArray<unknown>)
                .map(asRecord)
                .filter((entry): entry is Record<string, unknown> => entry !== null)
            : [];
          return { page, versions: list };
        }),
      { concurrency: VERSION_FETCH_CONCURRENCY },
    );

    let pageCreatedCount = 0;
    let pageUpdatedCount = 0;
    let commentCount = 0;

    for (const { page, versions } of pageVersionEntries) {
      const pageId = asString(page.id);
      if (!pageId) continue;
      const title = asString(page.title) ?? `Page ${pageId}`;
      const spaceRec = asRecord(page.space);
      const spaceKey = asString(spaceRec?.key) ?? "";
      const spaceName = asString(spaceRec?.name) ?? spaceKey;
      const webui = asString(asRecord(page._links)?.webui);
      const pageUrl = resolveConfluenceUrl(baseUrl, webui, pageId);

      // Group this page's matching versions by watched user
      const matchedByUser = new Map<
        string,
        Array<{
          readonly number: number;
          readonly whenMs: number;
          readonly whenIso: string;
          readonly message: string | null;
        }>
      >();

      for (const ver of versions) {
        const actor = extractActor(ver.by);
        const watched = matchWatchedUser(actor, resolvedWatchedUsers);
        if (!watched) continue;

        const whenRaw = asString(ver.when);
        if (!whenRaw) continue;
        const whenMs = Date.parse(whenRaw);
        if (!Number.isFinite(whenMs) || whenMs < bounds.startMs || whenMs >= bounds.endMs) {
          continue;
        }
        const verNum = asNumber(ver.number);
        if (verNum === null || verNum < 1) continue;

        const userKey = watched.username.toLowerCase();
        const bucket = matchedByUser.get(userKey) ?? [];
        bucket.push({
          number: verNum,
          whenMs,
          whenIso: DateTime.formatIso(DateTime.makeUnsafe(whenMs)),
          message: asString(ver.message),
        });
        matchedByUser.set(userKey, bucket);
      }

      for (const [userKey, edits] of matchedByUser.entries()) {
        if (edits.length === 0) continue;
        edits.sort((a, b) => a.number - b.number);
        const minVer = edits[0]!.number;
        const maxVer = edits[edits.length - 1]!.number;
        const latestEdit = edits.reduce(
          (best, cur) => (cur.whenMs > best.whenMs ? cur : best),
          edits[0]!,
        );
        const kind = minVer === 1 ? "created" : "updated";
        const fromVersion = kind === "updated" ? Math.max(1, minVer - 1) : null;
        const messages: string[] = [];
        for (const edit of edits) {
          if (edit.message && !messages.includes(edit.message)) {
            messages.push(edit.message);
          }
        }

        if (kind === "created") pageCreatedCount += 1;
        else pageUpdatedCount += 1;

        changesByUser.get(userKey)?.push({
          id: `${pageId}:${kind}:${maxVer}`,
          kind,
          title,
          spaceKey,
          spaceName,
          fromVersion,
          toVersion: maxVer,
          editCount: edits.length,
          versionMessages: messages,
          commentExcerpt: null,
          lastEditedAt: latestEdit.whenIso,
          pageUrl,
          diffUrl:
            kind === "updated" && fromVersion !== null
              ? buildConfluenceDiffUrl(baseUrl, pageId, fromVersion, maxVer)
              : null,
        });
      }
    }

    // 3. Optionally fetch comments authored by watched users on target date.
    if (includeComments) {
      const commentCql = `type = comment AND creator in (${userListCql}) AND created >= "${bounds.cqlSinceDateKey}" order by created desc`;
      const candidateComments = yield* fetchPagedCql({
        auth,
        operation: "searchCandidateComments",
        cql: commentCql,
        expand: "container,space,history,version,body.view",
        maxItems: MAX_CANDIDATE_COMMENTS,
      }).pipe(
        Effect.catchIf(
          (err) => !err.authExpired,
          () => Effect.succeed([]),
        ),
      );

      for (const comment of candidateComments) {
        const commentId = asString(comment.id);
        if (!commentId) continue;
        const historyRec = asRecord(comment.history);
        const versionRec = asRecord(comment.version);
        const actor = extractActor(historyRec?.createdBy ?? versionRec?.by);
        const watched = matchWatchedUser(actor, resolvedWatchedUsers);
        if (!watched) continue;

        const whenRaw = asString(historyRec?.createdDate) ?? asString(versionRec?.when);
        if (!whenRaw) continue;
        const whenMs = Date.parse(whenRaw);
        if (!Number.isFinite(whenMs) || whenMs < bounds.startMs || whenMs >= bounds.endMs) {
          continue;
        }

        const containerRec = asRecord(comment.container);
        const spaceRec = asRecord(comment.space);
        const spaceKey = asString(spaceRec?.key) ?? "";
        const spaceName = asString(spaceRec?.name) ?? spaceKey;
        const title =
          asString(containerRec?.title) ?? asString(comment.title) ?? `Comment ${commentId}`;
        const webui =
          asString(asRecord(comment._links)?.webui) ??
          asString(asRecord(containerRec?._links)?.webui);
        const containerId = asString(containerRec?.id) ?? commentId;
        const pageUrl = resolveConfluenceUrl(baseUrl, webui, containerId);
        const bodyHtml = asString(asRecord(asRecord(comment.body)?.view)?.value);

        commentCount += 1;
        changesByUser.get(watched.username.toLowerCase())?.push({
          id: `comment:${commentId}`,
          kind: "commented",
          title,
          spaceKey,
          spaceName,
          fromVersion: null,
          toVersion: null,
          editCount: 1,
          versionMessages: [],
          commentExcerpt: stripHtmlToExcerpt(bodyHtml, 160),
          lastEditedAt: DateTime.formatIso(DateTime.makeUnsafe(whenMs)),
          pageUrl,
          diffUrl: null,
        });
      }
    }

    const users: FineKmsUserDigest[] = resolvedWatchedUsers.map((user) => {
      const items = [...(changesByUser.get(user.username.toLowerCase()) ?? [])].sort(
        (a, b) => Date.parse(b.lastEditedAt) - Date.parse(a.lastEditedAt),
      );
      return {
        username: user.username,
        displayName: user.displayName,
        changes: items,
      };
    });

    const totalChanges = pageCreatedCount + pageUpdatedCount + commentCount;

    return {
      dateKey,
      endDateKey: normalizedEndDateKey,
      totalChanges,
      pageCreatedCount,
      pageUpdatedCount,
      commentCount,
      users,
    };
  });

  return {
    probe,
    searchUsers,
    scanChangesForDate,
  };
}
