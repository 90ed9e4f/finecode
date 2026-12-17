import type {
  FineJiraAttachment,
  FineJiraAuthType,
  FineJiraComment,
  FineJiraCreateMetaIssueType,
  FineJiraCreateMetaProject,
  FineJiraCreateMetaResult,
  FineJiraCustomField,
  FineJiraFavouriteFilter,
  FineJiraStatusCategory,
  FineJiraTaskSummary,
  FineJiraTransition,
  FineJiraTransitionField,
  FineJiraTransitionFieldOption,
  FineJiraUserOption,
  FineJiraWorklogEntry,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const DEFAULT_TIMEOUT_MS = 25_000;
const UPLOAD_TIMEOUT_MS = 60_000;
const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
const EPOCH_ISO = "1970-01-01T00:00:00.000Z";
const JsonUnknownSchema = Schema.fromJsonString(Schema.Unknown);
const decodeJsonUnknown = Schema.decodeUnknownEffect(JsonUnknownSchema);
const encodeJsonUnknown = Schema.encodeUnknownEffect(JsonUnknownSchema);

export interface FineJiraConnectionAuth {
  readonly baseUrl: string;
  readonly authType: FineJiraAuthType;
  readonly username: string;
  readonly secret: string;
}

export interface FineJiraViewer {
  readonly username: string;
  readonly displayName: string;
  readonly emailAddress: string | null;
}

export interface FineJiraCommentActor {
  readonly authorUsername: string | null;
  readonly authorDisplayName: string | null;
  readonly updated: string | null;
}

export interface FineJiraSearchResult {
  readonly total: number;
  readonly items: ReadonlyArray<FineJiraTaskSummary>;
  readonly commentActorsByKey?: Readonly<Record<string, ReadonlyArray<FineJiraCommentActor>>>;
}

export interface FineJiraRawIssueDetail {
  readonly summary: FineJiraTaskSummary;
  readonly projectKey: string;
  readonly descriptionMarkdown: string;
  readonly descriptionRaw: string;
  readonly comments: ReadonlyArray<FineJiraComment>;
  readonly attachments: ReadonlyArray<FineJiraAttachment>;
  readonly transitions: ReadonlyArray<FineJiraTransition>;
  readonly customFields: ReadonlyArray<FineJiraCustomField>;
  readonly subtaskIssueTypes?: ReadonlyArray<string>;
}

export interface FineJiraAttachmentBinary {
  readonly filename: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}

export class FineJiraClientError extends Schema.TaggedError<FineJiraClientError>()(
  "FineJiraClientError",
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

export type FetchLike = typeof fetch;

export function normalizeJiraBaseUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (!parsed.hostname) return null;
  const cleanPath = parsed.pathname
    .replace(/\/(?:issues|browse|secure|projects|rest)\b.*$/i, "")
    .replace(/\/+$/u, "");
  return `${parsed.origin}${cleanPath}`;
}

export function parseJiraSearchUrl(
  input: string,
): { readonly baseUrl: string; readonly jql: string } | null {
  const trimmed = input.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  const jql = parsed.searchParams.get("jql")?.trim();
  if (!jql) return null;
  const baseUrl = normalizeJiraBaseUrl(trimmed);
  if (!baseUrl) return null;
  return { baseUrl, jql };
}

function mapStatusCategory(key: string | null | undefined): FineJiraStatusCategory {
  const normalized = (key ?? "").trim().toLowerCase();
  if (normalized === "new" || normalized === "todo") return "todo";
  if (normalized === "done") return "done";
  return "in_progress";
}

export function markdownToJiraWiki(raw: string): string {
  const normalized = raw.replace(/\r\n/g, "\n").trim();
  if (!normalized) return "";
  const lines = normalized.split("\n");
  const out: string[] = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      const lang = line.replace(/^\s*```/, "").trim();
      out.push(inFence ? "{code}" : lang ? `{code:${lang}}` : "{code}");
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }
    let next = line
      .replace(/^###\s+(.+)$/, "h3. $1")
      .replace(/^##\s+(.+)$/, "h2. $1")
      .replace(/^#\s+(.+)$/, "h1. $1");
    next = next
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, "[$1|$2]")
      .replace(/\*\*([^*]+)\*\*/g, "*$1*")
      .replace(/`([^`]+)`/g, "{{$1}}");
    out.push(next);
  }
  return out.join("\n");
}

export function wikiMarkupToMarkdown(raw: string | null | undefined): string {
  if (!raw) return "";
  let text = raw.replaceAll("\r\n", "\n").replaceAll("\r", "\n");

  const codeBlocks: string[] = [];
  text = text.replace(
    /\{code(?::([^}\n]+))?\}\n?([\s\S]*?)\n?\{code\}/gi,
    (_match, params: string | undefined, body: string) => {
      const lang = (params ?? "").split("|")[0]?.trim() ?? "";
      const token = `__FINECODE_CODE_BLOCK_${codeBlocks.length}__`;
      codeBlocks.push(`\`\`\`${lang}\n${body}\n\`\`\``);
      return token;
    },
  );
  text = text.replace(/\{noformat\}\n?([\s\S]*?)\n?\{noformat\}/gi, (_match, body: string) => {
    const token = `__FINECODE_CODE_BLOCK_${codeBlocks.length}__`;
    codeBlocks.push(`\`\`\`\n${body}\n\`\`\``);
    return token;
  });
  text = text.replace(/\{quote\}\n?([\s\S]*?)\n?\{quote\}/gi, (_match, body: string) =>
    body
      .split("\n")
      .map((line) => `> ${line}`)
      .join("\n"),
  );

  // Nested lists before headings so generated `## ` headings are not rewritten as numbered lists.
  text = text.replace(/^(\*{1,4})\s+/gm, (_m, stars: string) => {
    return `${"  ".repeat(stars.length - 1)}- `;
  });
  text = text.replace(/^(#{1,4})\s+/gm, (_m, hashes: string) => {
    return `${"  ".repeat(hashes.length - 1)}1. `;
  });

  // Headings: h1. .. h6.
  text = text.replace(/^h([1-6])\.\s+(.*)$/gm, (_m, level: string, heading: string) => {
    return `${"#".repeat(Number(level))} ${heading}`;
  });

  // Jira embedded images: !image.png|thumbnail! -> ![image.png](jira-attachment://image.png)
  text = text.replace(/!([^!\s|]+)(?:\|[^!\n]*)?!/g, (_m, filename: string) => {
    return `![${filename}](jira-attachment://${encodeURIComponent(filename)})`;
  });

  // Links: [label|url] and [url]
  text = text.replace(/\[([^|\]]+)\|(https?:\/\/[^\]]+)\]/g, "[$1]($2)");
  text = text.replace(/\[(https?:\/\/[^\]]+)\]/g, "<$1>");

  // Inline formatting
  text = text.replace(/\{\{([^}\n]+)\}\}/g, "`$1`");
  text = text.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;!?]|$)/gm, "$1**$2**");

  for (let i = 0; i < codeBlocks.length; i += 1) {
    text = text.replace(`__FINECODE_CODE_BLOCK_${i}__`, () => codeBlocks[i]!);
  }
  return text.trim();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function asRawString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function formatCustomFieldValue(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value.trim() || null;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    const parts = value
      .map((item) => formatCustomFieldValue(item))
      .filter((item): item is string => item !== null);
    return parts.length > 0 ? parts.join(", ") : null;
  }
  const obj = asRecord(value);
  if (!obj) return null;
  return (
    asString(obj["value"]) ??
    asString(obj["displayName"]) ??
    asString(obj["name"]) ??
    asString(obj["key"]) ??
    null
  );
}

function extractPluginIdFromFields(
  fields: Record<string, unknown>,
  names?: Record<string, string>,
): string | null {
  if (names) {
    for (const [key, displayName] of Object.entries(names)) {
      if (!key.startsWith("customfield_")) continue;
      const lower = displayName.toLowerCase();
      if (displayName.includes("插件ID") || lower.includes("pluginid") || lower === "plugin id") {
        const formatted = formatCustomFieldValue(fields[key]);
        if (formatted) return formatted;
      }
    }
  }
  // Fallback heuristic: find any customfield containing a FanRuan plugin id (`com.fr.plugin.*`).
  for (const [key, value] of Object.entries(fields)) {
    if (!key.startsWith("customfield_")) continue;
    const formatted = formatCustomFieldValue(value);
    if (formatted && /\bcom\.(?:fr|fanruan|fine)\.plugin\.[a-z0-9._-]+/i.test(formatted)) {
      return formatted;
    }
  }
  return null;
}

function extractDisplayableCustomFields(
  fields: Record<string, unknown>,
  names?: Record<string, string>,
): ReadonlyArray<FineJiraCustomField> {
  if (!names) return [];
  const results: FineJiraCustomField[] = [];
  for (const [key, displayName] of Object.entries(names)) {
    if (!key.startsWith("customfield_")) continue;
    const trimmedName = displayName.trim();
    if (!trimmedName) continue;
    // Skip internal Jira agile/rank/sprint serialization fields (including Chinese LexoRank like `0|i01clb:`).
    if (/^(rank|development|epic link|sprint|flagged)$/i.test(trimmedName)) continue;
    const formatted = formatCustomFieldValue(fields[key]);
    if (!formatted || formatted.length > 300) continue;
    if (/^\d+\|[a-z0-9]+:$/i.test(formatted)) continue;
    results.push({ key, name: trimmedName, value: formatted });
  }
  return results.slice(0, 16);
}

function extractCommentActors(rawIssue: unknown): ReadonlyArray<FineJiraCommentActor> {
  const issue = asRecord(rawIssue);
  const fields = asRecord(issue?.["fields"]);
  const commentObj = asRecord(fields?.["comment"]);
  const commentArray = Array.isArray(commentObj?.["comments"]) ? commentObj["comments"] : [];
  const actors: FineJiraCommentActor[] = [];
  for (const entry of commentArray) {
    const cObj = asRecord(entry);
    if (!cObj) continue;
    const authorObj = asRecord(cObj["author"]);
    const updateAuthorObj = asRecord(cObj["updateAuthor"]);
    const effectiveAuthor = updateAuthorObj ?? authorObj;
    actors.push({
      authorUsername: asString(effectiveAuthor?.["name"]) ?? asString(effectiveAuthor?.["key"]),
      authorDisplayName: asString(effectiveAuthor?.["displayName"]),
      updated: asString(cObj["updated"]) ?? asString(cObj["created"]),
    });
  }
  return actors;
}

function parseIssueSummary(
  rawIssue: unknown,
  baseUrl: string,
  names?: Record<string, string>,
): FineJiraTaskSummary | null {
  const issue = asRecord(rawIssue);
  if (!issue) return null;
  const key = asString(issue["key"]);
  const fields = asRecord(issue["fields"]);
  if (!key || !fields) return null;

  const statusObj = asRecord(fields["status"]);
  const statusCategoryObj = asRecord(statusObj?.["statusCategory"]);
  const priorityObj = asRecord(fields["priority"]);
  const issueTypeObj = asRecord(fields["issuetype"]);
  const assigneeObj = asRecord(fields["assignee"]);
  const reporterObj = asRecord(fields["reporter"]);
  const commentObj = asRecord(fields["comment"]);
  const rawLabels = Array.isArray(fields["labels"]) ? fields["labels"] : [];
  const labels = rawLabels
    .map((entry) => asString(entry))
    .filter((entry): entry is string => entry !== null);

  const commentArray = Array.isArray(commentObj?.["comments"]) ? commentObj["comments"] : [];
  const commentCount = asNumber(commentObj?.["total"], commentArray.length);

  return {
    key,
    summary: asString(fields["summary"]) ?? key,
    status: asString(statusObj?.["name"]) ?? "Unknown",
    statusCategory: mapStatusCategory(asString(statusCategoryObj?.["key"])),
    priority: asString(priorityObj?.["name"]),
    issueType: asString(issueTypeObj?.["name"]),
    assignee: asString(assigneeObj?.["displayName"]) ?? asString(assigneeObj?.["name"]),
    assigneeUsername: asString(assigneeObj?.["name"]) ?? asString(assigneeObj?.["key"]),
    reporter: asString(reporterObj?.["displayName"]) ?? asString(reporterObj?.["name"]),
    updated: asString(fields["updated"]) ?? asString(fields["created"]) ?? EPOCH_ISO,
    created: asString(fields["created"]) ?? EPOCH_ISO,
    url: `${baseUrl}/browse/${encodeURIComponent(key)}`,
    labels,
    commentCount,
    pluginId: extractPluginIdFromFields(fields, names),
  };
}

function parseTransitionFieldOptions(
  rawValues: unknown,
): ReadonlyArray<FineJiraTransitionFieldOption> {
  if (!Array.isArray(rawValues)) return [];
  const options: FineJiraTransitionFieldOption[] = [];
  for (const entry of rawValues) {
    const obj = asRecord(entry);
    if (!obj) continue;
    const id = asString(obj["id"]) ?? asString(obj["name"]) ?? asString(obj["value"]);
    const name =
      asString(obj["name"]) ?? asString(obj["value"]) ?? asString(obj["displayName"]) ?? id;
    if (id && name) {
      options.push({ id, name });
    }
  }
  return options;
}

export function parseTransitions(rawTransitions: unknown): ReadonlyArray<FineJiraTransition> {
  if (!Array.isArray(rawTransitions)) return [];
  const result: FineJiraTransition[] = [];
  for (const entry of rawTransitions) {
    const obj = asRecord(entry);
    if (!obj) continue;
    const id = asString(obj["id"]);
    const name = asString(obj["name"]);
    if (!id || !name) continue;
    const toObj = asRecord(obj["to"]);
    const toCatObj = asRecord(toObj?.["statusCategory"]);
    const rawFields = asRecord(obj["fields"]);
    const fields: FineJiraTransitionField[] = [];
    if (rawFields) {
      for (const [fieldKey, fieldValue] of Object.entries(rawFields)) {
        const fObj = asRecord(fieldValue);
        if (!fObj) continue;
        const schemaObj = asRecord(fObj["schema"]);
        const schemaType =
          asString(schemaObj?.["system"]) ??
          asString(schemaObj?.["custom"])?.split(":").at(-1) ??
          asString(schemaObj?.["type"]) ??
          "string";
        fields.push({
          key: fieldKey,
          name: asString(fObj["name"]) ?? fieldKey,
          required: fObj["required"] === true,
          schemaType,
          allowedValues: parseTransitionFieldOptions(fObj["allowedValues"]),
          hasDefaultValue: fObj["hasDefaultValue"] === true,
        });
      }
    }
    fields.sort((a, b) => Number(b.required) - Number(a.required));
    result.push({
      id,
      name,
      toStatus: asString(toObj?.["name"]) ?? name,
      toCategory: mapStatusCategory(asString(toCatObj?.["key"])),
      fields,
    });
  }
  return result;
}

function parseAttachmentRecord(entry: unknown): FineJiraAttachment | null {
  const aObj = asRecord(entry);
  if (!aObj) return null;
  const id = asString(aObj["id"]);
  const filename = asString(aObj["filename"]);
  const contentUrl = asString(aObj["content"]);
  if (!id || !filename || !contentUrl) return null;
  const mimeType = asString(aObj["mimeType"]) ?? "application/octet-stream";
  const authorObj = asRecord(aObj["author"]);
  return {
    id,
    filename,
    mimeType,
    size: asNumber(aObj["size"], 0),
    contentUrl,
    isImage: /^image\//i.test(mimeType) || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(filename),
    author: asString(authorObj?.["displayName"]) ?? asString(authorObj?.["name"]),
    created: asString(aObj["created"]),
  };
}

function parseFieldMetaMap(rawFields: Record<string, unknown> | null): FineJiraTransitionField[] {
  const fields: FineJiraTransitionField[] = [];
  if (!rawFields) return fields;
  for (const [fieldKey, fieldVal] of Object.entries(rawFields)) {
    const fObj = asRecord(fieldVal);
    if (!fObj) continue;
    const schemaObj = asRecord(fObj["schema"]);
    const schemaType =
      asString(schemaObj?.["custom"])?.split(":").at(-1) ??
      asString(schemaObj?.["type"]) ??
      "string";
    fields.push({
      key: fieldKey,
      name: asString(fObj["name"]) ?? fieldKey,
      required: fObj["required"] === true,
      schemaType,
      allowedValues: parseTransitionFieldOptions(fObj["allowedValues"]),
      hasDefaultValue: fObj["hasDefaultValue"] === true,
    });
  }
  fields.sort((a, b) => Number(b.required) - Number(a.required));
  return fields;
}

function formatJiraDateTimeFromMillis(epochMs: number): string {
  const zoned = DateTime.setZone(DateTime.makeUnsafe(epochMs), DateTime.zoneMakeLocal());
  return DateTime.formatIsoOffset(zoned).replace(/([+-]\d{2}):(\d{2})$/, "$1$2");
}

function parseWorklogRecord(issueKey: string, entry: unknown): FineJiraWorklogEntry | null {
  const wObj = asRecord(entry);
  if (!wObj) return null;
  const rawId = wObj["id"];
  const id =
    asString(rawId) ?? (typeof rawId === "number" && Number.isFinite(rawId) ? String(rawId) : null);
  const started = asString(wObj["started"]) ?? asString(wObj["dateStarted"]);
  if (!id || !started) return null;
  const authorObj = asRecord(wObj["author"]) ?? asRecord(wObj["updateAuthor"]);
  const timeSpentSeconds = asNumber(wObj["timeSpentSeconds"], 0);
  return {
    id,
    issueKey,
    authorUsername: asString(authorObj?.["name"]) ?? asString(authorObj?.["key"]),
    authorDisplayName: asString(authorObj?.["displayName"]) ?? asString(authorObj?.["name"]),
    started,
    timeSpent: asString(wObj["timeSpent"]) ?? `${Math.max(1, Math.round(timeSpentSeconds / 60))}m`,
    timeSpentSeconds,
    comment: asRawString(wObj["comment"]),
  };
}

function buildAuthHeaders(auth: FineJiraConnectionAuth, isWrite: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (auth.authType === "basic") {
    const encoded = Buffer.from(`${auth.username}:${auth.secret}`, "utf8").toString("base64");
    headers["Authorization"] = `Basic ${encoded}`;
  } else {
    headers["Cookie"] = auth.secret;
  }
  if (isWrite) {
    headers["X-Atlassian-Token"] = "no-check";
  }
  return headers;
}

function extractJiraErrorMessage(rawText: string, statusCode: number): string {
  try {
    const parsed = asRecord(JSON.parse(rawText));
    if (parsed) {
      const errorMessages = Array.isArray(parsed["errorMessages"])
        ? parsed["errorMessages"].map(asString).filter((s): s is string => s !== null)
        : [];
      const errorsObj = asRecord(parsed["errors"]);
      const fieldErrors = errorsObj
        ? Object.entries(errorsObj)
            .map(([k, v]) => {
              const msg = asString(v);
              return msg ? `${k}: ${msg}` : null;
            })
            .filter((s): s is string => s !== null)
        : [];
      const combined = [...errorMessages, ...fieldErrors];
      if (combined.length > 0) return combined.join("; ");
      const direct = asString(parsed["message"]);
      if (direct) return direct;
    }
  } catch {
    // Non-JSON response handled below.
  }
  return `Jira returned HTTP ${statusCode}.`;
}

export function createFineJiraClient(fetchImpl: FetchLike = fetch) {
  const requestJson = Effect.fn("FineJiraClient.requestJson")(function* (input: {
    readonly operation: string;
    readonly auth: FineJiraConnectionAuth;
    readonly method: "GET" | "POST" | "PUT";
    readonly path: string;
    readonly query?: Record<string, string | number | undefined>;
    readonly body?: unknown;
  }) {
    const baseUrl = normalizeJiraBaseUrl(input.auth.baseUrl);
    if (!baseUrl) {
      return yield* new FineJiraClientError({
        operation: input.operation,
        reason: "bad_request",
        detail: "Invalid Jira server URL.",
      });
    }
    const url = new URL(`${baseUrl}${input.path}`);
    if (input.query) {
      for (const [k, v] of Object.entries(input.query)) {
        if (v !== undefined) url.searchParams.set(k, String(v));
      }
    }
    const headers = buildAuthHeaders(input.auth, input.method !== "GET");
    if (input.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    const serializedBody =
      input.body === undefined
        ? undefined
        : yield* encodeJsonUnknown(input.body).pipe(
            Effect.mapError(
              (cause) =>
                new FineJiraClientError({
                  operation: input.operation,
                  reason: "bad_request",
                  detail: "Could not encode Jira request body as JSON.",
                  cause,
                }),
            ),
          );

    const response = yield* Effect.tryPromise({
      try: () =>
        fetchImpl(url.toString(), {
          method: input.method,
          headers,
          ...(serializedBody === undefined ? {} : { body: serializedBody }),
          // Manual redirect prevents silently following corporate SSO login redirects.
          redirect: "manual",
          signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
        }),
      catch: (cause) =>
        new FineJiraClientError({
          operation: input.operation,
          reason: "network",
          detail:
            cause instanceof Error
              ? `Could not reach ${baseUrl}: ${cause.message}`
              : `Could not reach ${baseUrl}.`,
        }),
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location") ?? "";
      return yield* new FineJiraClientError({
        operation: input.operation,
        reason: "auth_expired",
        statusCode: response.status,
        detail: location
          ? `Authentication required or SSO session expired (redirected to ${location}).`
          : "Authentication required or SSO session expired.",
      });
    }

    if (response.status === 204) {
      return undefined as unknown;
    }

    const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
    const rawText = yield* Effect.tryPromise({
      try: () => response.text(),
      catch: () =>
        new FineJiraClientError({
          operation: input.operation,
          reason: "network",
          detail: "Failed while reading Jira response body.",
        }),
    });

    if (response.status === 401) {
      return yield* new FineJiraClientError({
        operation: input.operation,
        reason: "auth_expired",
        statusCode: 401,
        detail:
          input.auth.authType === "cookie"
            ? "SSO Cookie has expired or is invalid. Please sign in again."
            : "Jira rejected the username or password (HTTP 401).",
      });
    }
    if (response.status === 403) {
      const loginReason = response.headers.get("x-seraph-loginreason") ?? "";
      if (
        loginReason.toLowerCase().includes("auth") ||
        loginReason.toLowerCase().includes("captcha")
      ) {
        return yield* new FineJiraClientError({
          operation: input.operation,
          reason: "auth_expired",
          statusCode: 403,
          detail: `Jira denied authentication (${loginReason}).`,
        });
      }
      return yield* new FineJiraClientError({
        operation: input.operation,
        reason: "forbidden",
        statusCode: 403,
        detail: extractJiraErrorMessage(rawText, 403),
      });
    }
    if (response.status === 404) {
      return yield* new FineJiraClientError({
        operation: input.operation,
        reason: "not_found",
        statusCode: 404,
        detail: extractJiraErrorMessage(rawText, 404),
      });
    }
    if (response.status === 429) {
      return yield* new FineJiraClientError({
        operation: input.operation,
        reason: "rate_limited",
        statusCode: 429,
        detail: "Jira rate limit reached. Will retry shortly.",
      });
    }
    if (response.status < 200 || response.status >= 300) {
      return yield* new FineJiraClientError({
        operation: input.operation,
        reason: "bad_request",
        statusCode: response.status,
        detail: extractJiraErrorMessage(rawText, response.status),
      });
    }

    if (contentType.includes("text/html") || /^\s*</.test(rawText)) {
      return yield* new FineJiraClientError({
        operation: input.operation,
        reason: "auth_expired",
        statusCode: response.status,
        detail: "Jira returned an HTML login page instead of JSON. SSO session may have expired.",
      });
    }

    if (!rawText.trim()) return undefined as unknown;
    return yield* decodeJsonUnknown(rawText).pipe(
      Effect.mapError(
        (cause) =>
          new FineJiraClientError({
            operation: input.operation,
            reason: "invalid_response",
            detail: "Jira returned invalid JSON.",
            cause,
          }),
      ),
    );
  });

  const myself = Effect.fn("FineJiraClient.myself")(function* (auth: FineJiraConnectionAuth) {
    const data = yield* requestJson({
      operation: "myself",
      auth,
      method: "GET",
      path: "/rest/api/2/myself",
    });
    const obj = asRecord(data);
    const username =
      asString(obj?.["name"]) ?? asString(obj?.["key"]) ?? asString(obj?.["accountId"]);
    if (!obj || !username) {
      return yield* new FineJiraClientError({
        operation: "myself",
        reason: "invalid_response",
        detail: "Jira /myself response did not include a user identity.",
      });
    }
    return {
      username,
      displayName: asString(obj["displayName"]) ?? username,
      emailAddress: asString(obj["emailAddress"]),
    } satisfies FineJiraViewer;
  });

  const search = Effect.fn("FineJiraClient.search")(function* (input: {
    readonly auth: FineJiraConnectionAuth;
    readonly jql: string;
    readonly maxResults?: number;
    readonly startAt?: number;
  }): Effect.fn.Return<FineJiraSearchResult, FineJiraClientError> {
    const baseUrl = normalizeJiraBaseUrl(input.auth.baseUrl) ?? input.auth.baseUrl;
    const data = yield* requestJson({
      operation: "search",
      auth: input.auth,
      method: "POST",
      path: "/rest/api/2/search",
      body: {
        jql: input.jql,
        startAt: input.startAt ?? 0,
        maxResults: Math.min(Math.max(input.maxResults ?? 50, 1), 100),
        expand: ["names"],
        fields: ["*navigable", "comment"],
      },
    });
    const obj = asRecord(data);
    const rawIssues = Array.isArray(obj?.["issues"]) ? obj["issues"] : [];
    const rawNames = asRecord(obj?.["names"]);
    const names = rawNames
      ? Object.fromEntries(
          Object.entries(rawNames).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])),
        )
      : undefined;
    const items: FineJiraTaskSummary[] = [];
    const commentActorsByKey: Record<string, ReadonlyArray<FineJiraCommentActor>> = {};
    for (const rawItem of rawIssues) {
      const parsed = parseIssueSummary(rawItem, baseUrl, names);
      if (!parsed) continue;
      items.push(parsed);
      commentActorsByKey[parsed.key.toUpperCase()] = extractCommentActors(rawItem);
    }
    return {
      total: asNumber(obj?.["total"], items.length),
      items,
      commentActorsByKey,
    };
  });

  const getFavouriteFilters = Effect.fn("FineJiraClient.getFavouriteFilters")(function* (
    auth: FineJiraConnectionAuth,
  ): Effect.fn.Return<ReadonlyArray<FineJiraFavouriteFilter>, FineJiraClientError> {
    const data = yield* requestJson({
      operation: "favouriteFilters",
      auth,
      method: "GET",
      path: "/rest/api/2/filter/favourite",
    });
    if (!Array.isArray(data)) return [];
    const filters: FineJiraFavouriteFilter[] = [];
    for (const item of data) {
      const obj = asRecord(item);
      if (!obj) continue;
      const id = asString(obj["id"]);
      const name = asString(obj["name"]);
      const jql = asString(obj["jql"]);
      if (id && name && jql) {
        filters.push({
          id,
          name,
          jql,
          viewUrl: asString(obj["viewUrl"]),
        });
      }
    }
    return filters;
  });

  const getIssue = Effect.fn("FineJiraClient.getIssue")(function* (input: {
    readonly auth: FineJiraConnectionAuth;
    readonly issueKey: string;
  }): Effect.fn.Return<FineJiraRawIssueDetail, FineJiraClientError> {
    const baseUrl = normalizeJiraBaseUrl(input.auth.baseUrl) ?? input.auth.baseUrl;
    const key = input.issueKey.trim();
    const data = yield* requestJson({
      operation: "getIssue",
      auth: input.auth,
      method: "GET",
      path: `/rest/api/2/issue/${encodeURIComponent(key)}`,
      query: {
        expand: "names,transitions,transitions.fields",
      },
    });
    const obj = asRecord(data);
    const fields = asRecord(obj?.["fields"]);
    const rawNames = asRecord(obj?.["names"]);
    const names = rawNames
      ? Object.fromEntries(
          Object.entries(rawNames).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])),
        )
      : undefined;
    const summary = parseIssueSummary(data, baseUrl, names);
    if (!obj || !fields || !summary) {
      return yield* new FineJiraClientError({
        operation: "getIssue",
        reason: "invalid_response",
        detail: `Could not decode Jira issue ${key}.`,
      });
    }

    const projectObj = asRecord(fields["project"]);
    const projectKey = asString(projectObj?.["key"]) ?? key.split("-")[0] ?? "";
    const descriptionRaw = asRawString(fields["description"]);

    const commentContainer = asRecord(fields["comment"]);
    const rawComments = Array.isArray(commentContainer?.["comments"])
      ? commentContainer["comments"]
      : [];
    const comments: FineJiraComment[] = [];
    for (const entry of rawComments) {
      const cObj = asRecord(entry);
      if (!cObj) continue;
      const id = asString(cObj["id"]);
      const created = asString(cObj["created"]);
      if (!id || !created) continue;
      const authorObj = asRecord(cObj["author"]);
      comments.push({
        id,
        author: asString(authorObj?.["displayName"]) ?? asString(authorObj?.["name"]),
        bodyMarkdown: wikiMarkupToMarkdown(asRawString(cObj["body"])),
        created,
        updated: asString(cObj["updated"]),
      });
    }

    const rawAttachments = Array.isArray(fields["attachment"]) ? fields["attachment"] : [];
    const attachments: FineJiraAttachment[] = [];
    for (const entry of rawAttachments) {
      const parsed = parseAttachmentRecord(entry);
      if (parsed) attachments.push(parsed);
    }

    const rawSubtasks = Array.isArray(fields["subtasks"]) ? fields["subtasks"] : [];
    const subtaskIssueTypes: string[] = [];
    for (const entry of rawSubtasks) {
      const sObj = asRecord(entry);
      const sFields = asRecord(sObj?.["fields"]);
      const sType = asRecord(sFields?.["issuetype"]);
      const sTypeName = asString(sType?.["name"]);
      if (sTypeName) subtaskIssueTypes.push(sTypeName);
    }

    return {
      summary,
      projectKey,
      descriptionRaw,
      descriptionMarkdown: wikiMarkupToMarkdown(descriptionRaw),
      comments,
      attachments,
      transitions: parseTransitions(obj["transitions"]),
      customFields: extractDisplayableCustomFields(fields, names),
      ...(subtaskIssueTypes.length > 0 ? { subtaskIssueTypes } : {}),
    };
  });

  const addComment = Effect.fn("FineJiraClient.addComment")(function* (input: {
    readonly auth: FineJiraConnectionAuth;
    readonly issueKey: string;
    readonly body: string;
  }) {
    yield* requestJson({
      operation: "addComment",
      auth: input.auth,
      method: "POST",
      path: `/rest/api/2/issue/${encodeURIComponent(input.issueKey.trim())}/comment`,
      body: { body: input.body },
    });
  });

  const transitionIssue = Effect.fn("FineJiraClient.transitionIssue")(function* (input: {
    readonly auth: FineJiraConnectionAuth;
    readonly issueKey: string;
    readonly transitionId: string;
    readonly comment?: string | undefined;
    readonly fields?: Record<string, unknown> | undefined;
  }) {
    const payload: Record<string, unknown> = {
      transition: { id: input.transitionId },
    };
    if (input.fields && Object.keys(input.fields).length > 0) {
      payload["fields"] = input.fields;
    }
    if (input.comment && input.comment.trim().length > 0) {
      payload["update"] = {
        comment: [{ add: { body: input.comment.trim() } }],
      };
    }
    yield* requestJson({
      operation: "transitionIssue",
      auth: input.auth,
      method: "POST",
      path: `/rest/api/2/issue/${encodeURIComponent(input.issueKey.trim())}/transitions`,
      body: payload,
    });
  });

  const assignIssue = Effect.fn("FineJiraClient.assignIssue")(function* (input: {
    readonly auth: FineJiraConnectionAuth;
    readonly issueKey: string;
    readonly username: string | null;
  }) {
    yield* requestJson({
      operation: "assignIssue",
      auth: input.auth,
      method: "PUT",
      path: `/rest/api/2/issue/${encodeURIComponent(input.issueKey.trim())}/assignee`,
      body: { name: input.username },
    });
  });

  const searchAssignableUsers = Effect.fn("FineJiraClient.searchAssignableUsers")(
    function* (input: {
      readonly auth: FineJiraConnectionAuth;
      readonly projectKey: string;
      readonly query?: string | undefined;
    }): Effect.fn.Return<ReadonlyArray<FineJiraUserOption>, FineJiraClientError> {
      const data = yield* requestJson({
        operation: "assignableUsers",
        auth: input.auth,
        method: "GET",
        path: "/rest/api/2/user/assignable/search",
        query: {
          project: input.projectKey.trim(),
          username: input.query?.trim() || "",
          maxResults: 30,
        },
      });
      if (!Array.isArray(data)) return [];
      const users: FineJiraUserOption[] = [];
      for (const entry of data) {
        const obj = asRecord(entry);
        if (!obj) continue;
        const username = asString(obj["name"]) ?? asString(obj["key"]);
        if (!username) continue;
        users.push({
          username,
          displayName: asString(obj["displayName"]) ?? username,
          emailAddress: asString(obj["emailAddress"]),
        });
      }
      return users;
    },
  );

  const fetchAttachment = Effect.fn("FineJiraClient.fetchAttachment")(function* (input: {
    readonly auth: FineJiraConnectionAuth;
    readonly contentUrl: string;
    readonly filename?: string | undefined;
    readonly mimeType?: string | undefined;
  }): Effect.fn.Return<FineJiraAttachmentBinary, FineJiraClientError> {
    const baseUrl = normalizeJiraBaseUrl(input.auth.baseUrl);
    if (!baseUrl) {
      return yield* new FineJiraClientError({
        operation: "fetchAttachment",
        reason: "bad_request",
        detail: "Invalid Jira server URL.",
      });
    }
    const target = URL.parse(input.contentUrl);
    const allowedUrl = URL.parse(baseUrl);
    if (!target || !allowedUrl) {
      return yield* new FineJiraClientError({
        operation: "fetchAttachment",
        reason: "bad_request",
        detail: "Invalid attachment URL.",
      });
    }
    const allowedOrigin = allowedUrl.origin;
    // Never forward Jira credentials to an unrelated origin.
    if (target.origin !== allowedOrigin) {
      return yield* new FineJiraClientError({
        operation: "fetchAttachment",
        reason: "forbidden",
        detail: "Attachment URL does not match the configured Jira site origin.",
      });
    }

    const headers = buildAuthHeaders(input.auth, false);
    headers["Accept"] = "*/*";
    const response = yield* Effect.tryPromise({
      try: () =>
        fetchImpl(target.toString(), {
          method: "GET",
          headers,
          redirect: "manual",
          signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
        }),
      catch: (cause) =>
        new FineJiraClientError({
          operation: "fetchAttachment",
          reason: "network",
          detail:
            cause instanceof Error
              ? `Could not fetch attachment: ${cause.message}`
              : "Could not fetch attachment.",
        }),
    });

    if (response.status >= 300 && response.status < 400) {
      return yield* new FineJiraClientError({
        operation: "fetchAttachment",
        reason: "auth_expired",
        statusCode: response.status,
        detail: "Authentication required or SSO session expired while fetching attachment.",
      });
    }
    if (response.status === 401 || response.status === 403) {
      return yield* new FineJiraClientError({
        operation: "fetchAttachment",
        reason: "auth_expired",
        statusCode: response.status,
        detail: "Jira rejected authentication while fetching attachment.",
      });
    }
    if (!response.ok) {
      return yield* new FineJiraClientError({
        operation: "fetchAttachment",
        reason: "bad_request",
        statusCode: response.status,
        detail: `Failed to fetch attachment (HTTP ${response.status}).`,
      });
    }
    const arrayBuffer = yield* Effect.tryPromise({
      try: () => response.arrayBuffer(),
      catch: () =>
        new FineJiraClientError({
          operation: "fetchAttachment",
          reason: "network",
          detail: "Failed while reading attachment bytes.",
        }),
    });
    if (arrayBuffer.byteLength > MAX_ATTACHMENT_BYTES) {
      return yield* new FineJiraClientError({
        operation: "fetchAttachment",
        reason: "bad_request",
        detail: "Attachment exceeds the 8 MB inline preview limit.",
      });
    }
    const contentType =
      response.headers.get("content-type")?.split(";")[0]?.trim() ||
      input.mimeType ||
      "application/octet-stream";
    return {
      filename: input.filename ?? target.pathname.split("/").at(-1) ?? "attachment",
      mimeType: contentType,
      bytes: new Uint8Array(arrayBuffer),
    };
  });

  const addAttachment = Effect.fn("FineJiraClient.addAttachment")(function* (input: {
    readonly auth: FineJiraConnectionAuth;
    readonly issueKey: string;
    readonly filename: string;
    readonly mimeType: string;
    readonly bytes: Uint8Array;
  }): Effect.fn.Return<FineJiraAttachment, FineJiraClientError> {
    const baseUrl = normalizeJiraBaseUrl(input.auth.baseUrl);
    if (!baseUrl) {
      return yield* new FineJiraClientError({
        operation: "addAttachment",
        reason: "bad_request",
        detail: "Invalid Jira server URL.",
      });
    }
    const key = input.issueKey.trim();
    if (!key) {
      return yield* new FineJiraClientError({
        operation: "addAttachment",
        reason: "bad_request",
        detail: "Jira issue key cannot be empty.",
      });
    }

    const url = new URL(`${baseUrl}/rest/api/2/issue/${encodeURIComponent(key)}/attachments`);
    // X-Atlassian-Token: no-check is required by Jira Server for multipart attachment uploads.
    const headers = buildAuthHeaders(input.auth, true);
    const formData = new FormData();
    const payloadBytes = new Uint8Array(input.bytes);
    formData.append(
      "file",
      new Blob([payloadBytes], { type: input.mimeType || "application/octet-stream" }),
      input.filename,
    );

    const response = yield* Effect.tryPromise({
      try: () =>
        fetchImpl(url.toString(), {
          method: "POST",
          headers,
          body: formData,
          redirect: "manual",
          signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
        }),
      catch: (cause) =>
        new FineJiraClientError({
          operation: "addAttachment",
          reason: "network",
          detail:
            cause instanceof Error
              ? `Could not upload "${input.filename}" to ${baseUrl}: ${cause.message}`
              : `Could not upload "${input.filename}" to ${baseUrl}.`,
        }),
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location") ?? "";
      return yield* new FineJiraClientError({
        operation: "addAttachment",
        reason: "auth_expired",
        statusCode: response.status,
        detail: location
          ? `Authentication required or SSO session expired while uploading "${input.filename}" (redirected to ${location}).`
          : `Authentication required or SSO session expired while uploading "${input.filename}".`,
      });
    }

    const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
    const rawText = yield* Effect.tryPromise({
      try: () => response.text(),
      catch: () =>
        new FineJiraClientError({
          operation: "addAttachment",
          reason: "network",
          detail: `Failed while reading Jira upload response for "${input.filename}".`,
        }),
    });

    if (response.status === 401) {
      return yield* new FineJiraClientError({
        operation: "addAttachment",
        reason: "auth_expired",
        statusCode: 401,
        detail:
          input.auth.authType === "cookie"
            ? "SSO Cookie has expired or is invalid. Please sign in again before uploading attachments."
            : "Jira rejected the username or password (HTTP 401) while uploading attachment.",
      });
    }
    if (response.status === 403) {
      const loginReason = response.headers.get("x-seraph-loginreason") ?? "";
      if (
        loginReason.toLowerCase().includes("auth") ||
        loginReason.toLowerCase().includes("captcha")
      ) {
        return yield* new FineJiraClientError({
          operation: "addAttachment",
          reason: "auth_expired",
          statusCode: 403,
          detail: `Jira denied authentication (${loginReason}).`,
        });
      }
      const serverDetail = extractJiraErrorMessage(rawText, 403);
      return yield* new FineJiraClientError({
        operation: "addAttachment",
        reason: "forbidden",
        statusCode: 403,
        detail: `Jira denied uploading attachment "${input.filename}" (HTTP 403): ${serverDetail} Verify that this account has Create Attachments permission and attachments are enabled in Jira.`,
      });
    }
    if (response.status === 404) {
      return yield* new FineJiraClientError({
        operation: "addAttachment",
        reason: "not_found",
        statusCode: 404,
        detail: `Jira issue ${key} was not found or attachments are unavailable (HTTP 404): ${extractJiraErrorMessage(rawText, 404)}`,
      });
    }
    if (response.status === 413) {
      return yield* new FineJiraClientError({
        operation: "addAttachment",
        reason: "bad_request",
        statusCode: 413,
        detail: `Attachment "${input.filename}" exceeds Jira's maximum upload size limit (HTTP 413).`,
      });
    }
    if (response.status === 429) {
      return yield* new FineJiraClientError({
        operation: "addAttachment",
        reason: "rate_limited",
        statusCode: 429,
        detail: "Jira rate limit reached while uploading attachment. Please retry shortly.",
      });
    }
    if (response.status < 200 || response.status >= 300) {
      return yield* new FineJiraClientError({
        operation: "addAttachment",
        reason: "bad_request",
        statusCode: response.status,
        detail: extractJiraErrorMessage(rawText, response.status),
      });
    }

    if (contentType.includes("text/html") || /^\s*</.test(rawText)) {
      return yield* new FineJiraClientError({
        operation: "addAttachment",
        reason: "auth_expired",
        statusCode: response.status,
        detail: "Jira returned an HTML login page instead of JSON. SSO session may have expired.",
      });
    }

    const decoded = yield* decodeJsonUnknown(rawText).pipe(
      Effect.mapError(
        (cause) =>
          new FineJiraClientError({
            operation: "addAttachment",
            reason: "invalid_response",
            detail: `Jira returned invalid JSON after uploading "${input.filename}".`,
            cause,
          }),
      ),
    );
    const firstEntry = Array.isArray(decoded) ? decoded[0] : decoded;
    const attachment = parseAttachmentRecord(firstEntry);
    if (!attachment) {
      return yield* new FineJiraClientError({
        operation: "addAttachment",
        reason: "invalid_response",
        detail: `Jira upload response for "${input.filename}" did not include attachment metadata.`,
      });
    }
    return attachment;
  });

  const getCreateMeta = Effect.fn("FineJiraClient.getCreateMeta")(function* (input: {
    readonly auth: FineJiraConnectionAuth;
    readonly projectKey?: string | undefined;
  }): Effect.fn.Return<FineJiraCreateMetaResult, FineJiraClientError> {
    const prioritiesRaw = yield* requestJson({
      operation: "getPriorities",
      auth: input.auth,
      method: "GET",
      path: "/rest/api/2/priority",
    }).pipe(Effect.orElseSucceed(() => []));
    const priorities: FineJiraTransitionFieldOption[] = Array.isArray(prioritiesRaw)
      ? prioritiesRaw
          .map((item) => {
            const obj = asRecord(item);
            if (!obj) return null;
            const id = asString(obj["id"]);
            const name = asString(obj["name"]);
            return id && name ? { id, name } : null;
          })
          .filter((item): item is FineJiraTransitionFieldOption => item !== null)
      : [];

    const query: Record<string, string | number | undefined> = {
      expand: "projects.issuetypes.fields",
    };
    if (input.projectKey?.trim()) {
      query["projectKeys"] = input.projectKey.trim();
    }

    const legacyResult = yield* requestJson({
      operation: "getCreateMeta",
      auth: input.auth,
      method: "GET",
      path: "/rest/api/2/issue/createmeta",
      query,
    }).pipe(
      Effect.map((data) => ({ ok: true as const, data })),
      Effect.catchIf(
        (err) => err.reason === "not_found" || err.statusCode === 404,
        () => Effect.succeed({ ok: false as const, data: null }),
      ),
    );

    const projects: FineJiraCreateMetaProject[] = [];
    if (legacyResult.ok) {
      const root = asRecord(legacyResult.data);
      const rawProjects = Array.isArray(root?.["projects"]) ? root["projects"] : [];
      for (const projEntry of rawProjects) {
        const pObj = asRecord(projEntry);
        if (!pObj) continue;
        const key = asString(pObj["key"]);
        const name = asString(pObj["name"]) ?? key;
        if (!key || !name) continue;
        const rawTypes = Array.isArray(pObj["issuetypes"]) ? pObj["issuetypes"] : [];
        const issueTypes: FineJiraCreateMetaIssueType[] = [];
        for (const tEntry of rawTypes) {
          const tObj = asRecord(tEntry);
          if (!tObj) continue;
          const id = asString(tObj["id"]);
          const tName = asString(tObj["name"]);
          if (!id || !tName) continue;
          issueTypes.push({
            id,
            name: tName,
            subtask: tObj["subtask"] === true,
            fields: parseFieldMetaMap(asRecord(tObj["fields"])),
          });
        }
        projects.push({ key, name, issueTypes });
      }
      return { projects, priorities };
    }

    // Jira Server 9+ replaced legacy createmeta expand with /project + /issue/createmeta/{project}/issuetypes.
    const projectListRaw = yield* requestJson({
      operation: "listProjects",
      auth: input.auth,
      method: "GET",
      path: "/rest/api/2/project",
    });
    const rawProjectList = Array.isArray(projectListRaw) ? projectListRaw : [];
    const targetKey = input.projectKey?.trim().toUpperCase();
    for (const pEntry of rawProjectList) {
      const pObj = asRecord(pEntry);
      if (!pObj) continue;
      const key = asString(pObj["key"]);
      const name = asString(pObj["name"]) ?? key;
      if (!key || !name) continue;
      if (targetKey && key.toUpperCase() !== targetKey) continue;
      const issueTypes: FineJiraCreateMetaIssueType[] = [];
      if (targetKey) {
        const typesRaw = yield* requestJson({
          operation: "getProjectIssueTypes",
          auth: input.auth,
          method: "GET",
          path: `/rest/api/2/issue/createmeta/${encodeURIComponent(key)}/issuetypes`,
        }).pipe(Effect.orElseSucceed(() => null));
        const typesObj = asRecord(typesRaw);
        const typeItems = Array.isArray(typesObj?.["values"])
          ? typesObj["values"]
          : Array.isArray(typesRaw)
            ? typesRaw
            : [];
        for (const tEntry of typeItems) {
          const tObj = asRecord(tEntry);
          if (!tObj) continue;
          const id = asString(tObj["id"]);
          const tName = asString(tObj["name"]);
          if (!id || !tName) continue;
          issueTypes.push({ id, name: tName, subtask: tObj["subtask"] === true, fields: [] });
        }
      }
      projects.push({ key, name, issueTypes });
    }
    return { projects, priorities };
  });

  const createIssue = Effect.fn("FineJiraClient.createIssue")(function* (input: {
    readonly auth: FineJiraConnectionAuth;
    readonly fields: Record<string, unknown>;
  }): Effect.fn.Return<
    { readonly id: string; readonly key: string; readonly url: string },
    FineJiraClientError
  > {
    const baseUrl = normalizeJiraBaseUrl(input.auth.baseUrl) ?? input.auth.baseUrl;
    const data = yield* requestJson({
      operation: "createIssue",
      auth: input.auth,
      method: "POST",
      path: "/rest/api/2/issue",
      body: { fields: input.fields },
    });
    const obj = asRecord(data);
    const id = asString(obj?.["id"]);
    const key = asString(obj?.["key"]);
    if (!id || !key) {
      return yield* new FineJiraClientError({
        operation: "createIssue",
        reason: "invalid_response",
        detail: "Jira did not return an issue key after creation.",
      });
    }
    return {
      id,
      key,
      url: `${baseUrl}/browse/${encodeURIComponent(key)}`,
    };
  });

  const listWorklogs = Effect.fn("FineJiraClient.listWorklogs")(function* (input: {
    readonly auth: FineJiraConnectionAuth;
    readonly issueKey: string;
  }): Effect.fn.Return<ReadonlyArray<FineJiraWorklogEntry>, FineJiraClientError> {
    const key = input.issueKey.trim();
    const data = yield* requestJson({
      operation: "listWorklogs",
      auth: input.auth,
      method: "GET",
      path: `/rest/api/2/issue/${encodeURIComponent(key)}/worklog`,
    });
    const obj = asRecord(data);
    const rawList = Array.isArray(obj?.["worklogs"]) ? obj["worklogs"] : [];
    const entries: FineJiraWorklogEntry[] = [];
    for (const item of rawList) {
      const parsed = parseWorklogRecord(key, item);
      if (parsed) entries.push(parsed);
    }
    return entries;
  });

  // Cache WorklogPRO endpoint availability per Jira base URL so we avoid repeated 404 probes.
  const worklogProPathByBaseUrl = new Map<string, string | null>();
  const WORKLOG_PRO_PATHS = [
    "/rest/com.deniz.jira.worklog/1.0/worklog",
    "/rest/worklogpro/1.0/worklog",
  ] as const;

  const addWorklog = Effect.fn("FineJiraClient.addWorklog")(function* (input: {
    readonly auth: FineJiraConnectionAuth;
    readonly issueKey: string;
    readonly timeSpentSeconds: number;
    readonly comment: string;
    readonly started?: string | undefined;
  }): Effect.fn.Return<FineJiraWorklogEntry, FineJiraClientError> {
    const key = input.issueKey.trim();
    const nowMs = yield* Clock.currentTimeMillis;
    const started = input.started?.trim() || formatJiraDateTimeFromMillis(nowMs);
    const seconds = Math.max(60, Math.round(input.timeSpentSeconds));
    const comment = input.comment.trim();
    const baseKey = normalizeJiraBaseUrl(input.auth.baseUrl) ?? input.auth.baseUrl;

    // Prefer WorklogPRO API with `addToComment: false` so worklog logs do not spam Jira comments.
    const cachedProPath = worklogProPathByBaseUrl.get(baseKey);
    const proPathsToTry =
      cachedProPath === null
        ? []
        : cachedProPath !== undefined
          ? [cachedProPath]
          : [...WORKLOG_PRO_PATHS];

    for (const proPath of proPathsToTry) {
      const proRes = yield* requestJson({
        operation: "addWorklog",
        auth: input.auth,
        method: "POST",
        path: proPath,
        body: {
          issueKey: key,
          timeSpentSeconds: seconds,
          dateStarted: started,
          comment,
          addToComment: false,
        },
      }).pipe(Effect.result);

      if (proRes._tag === "Success") {
        worklogProPathByBaseUrl.set(baseKey, proPath);
        const parsed = parseWorklogRecord(key, proRes.success);
        if (parsed) return parsed;
        const obj = asRecord(proRes.success);
        const nested = obj ? parseWorklogRecord(key, obj["worklog"]) : null;
        if (nested) return nested;
        const rawId = obj?.["id"];
        return {
          id:
            asString(rawId) ??
            (typeof rawId === "number" && Number.isFinite(rawId)
              ? String(rawId)
              : `worklogpro-${nowMs}`),
          issueKey: key,
          authorUsername: null,
          authorDisplayName: null,
          started,
          timeSpent: `${Math.max(1, Math.round(seconds / 60))}m`,
          timeSpentSeconds: seconds,
          comment,
        };
      }

      // Auth/permission failures should fail fast instead of falling back.
      if (proRes.failure.reason === "auth_expired") {
        return yield* proRes.failure;
      }
      if (proRes.failure.statusCode !== 404 && proRes.failure.statusCode !== 405) {
        break;
      }
    }
    if (cachedProPath === undefined && proPathsToTry.length > 0) {
      worklogProPathByBaseUrl.set(baseKey, null);
    }

    const data = yield* requestJson({
      operation: "addWorklog",
      auth: input.auth,
      method: "POST",
      path: `/rest/api/2/issue/${encodeURIComponent(key)}/worklog`,
      body: {
        timeSpentSeconds: seconds,
        comment,
        started,
      },
    });
    const parsed = parseWorklogRecord(key, data);
    if (!parsed) {
      return yield* new FineJiraClientError({
        operation: "addWorklog",
        reason: "invalid_response",
        detail: `Jira did not return valid worklog metadata for ${key}.`,
      });
    }
    return parsed;
  });

  return {
    myself,
    search,
    getFavouriteFilters,
    getIssue,
    addComment,
    transitionIssue,
    assignIssue,
    searchAssignableUsers,
    fetchAttachment,
    addAttachment,
    getCreateMeta,
    createIssue,
    listWorklogs,
    addWorklog,
  } as const;
}

export type FineJiraClient = ReturnType<typeof createFineJiraClient>;
