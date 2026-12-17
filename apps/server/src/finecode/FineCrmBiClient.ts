import type {
  FineCrmBiApiQueryResult,
  FineCrmBiCatalogNode,
  FineCrmBiCatalogNodeKind,
  FineCrmBiDashboardInspectResult,
  FineCrmBiDashboardWidgetInfo,
  FineCrmBiDatasetCatalogResult,
  FineCrmBiDatasetField,
  FineCrmBiDatasetPreviewResult,
  FineCrmBiReportCatalogResult,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const UnknownJsonString = Schema.fromJsonString(Schema.Unknown);
const encodeUnknownJson = Schema.encodeUnknownEffect(UnknownJsonString);
const decodeUnknownJsonOption = Schema.decodeUnknownOption(UnknownJsonString);

const DEFAULT_TIMEOUT_MS = 25_000;
const DEFAULT_LIST_LIMIT = 200;
const MAX_LIST_LIMIT = 500;
const DEFAULT_PREVIEW_LIMIT = 50;
const MAX_PREVIEW_LIMIT = 200;
const MAX_TEXT_PREVIEW_CHARS = 8_000;

export class FineCrmBiClientError extends Schema.TaggedError<FineCrmBiClientError>()(
  "FineCrmBiClientError",
  {
    operation: Schema.String,
    status: Schema.NullOr(Schema.Number),
    authExpired: Schema.Boolean,
    detail: Schema.String,
  },
) {}

const isFineCrmBiClientError = Schema.is(FineCrmBiClientError);

export interface FineCrmBiJwtInfo {
  readonly username: string | null;
  readonly description: string | null;
  readonly issuedAtIso: string | null;
  readonly expiresAtIso: string | null;
  readonly expiresAtMs: number | null;
}

export interface FineCrmBiParsedCredential {
  readonly cookieHeader: string;
  readonly fineAuthToken: string | null;
  readonly jwt: FineCrmBiJwtInfo | null;
}

export interface FineCrmBiConnectionAuth {
  readonly baseUrl: string;
  readonly rawToken: string;
}

export interface FineCrmBiProbeInfo {
  readonly viewerUsername: string | null;
  readonly viewerDescription: string | null;
  readonly tokenExpiresAt: string | null;
  readonly tokenRemainingSeconds: number | null;
  readonly verifiedEndpoint: string;
}

export interface FineCrmBiClient {
  readonly probe: (
    auth: FineCrmBiConnectionAuth,
  ) => Effect.Effect<FineCrmBiProbeInfo, FineCrmBiClientError>;
  readonly listReports: (input: {
    readonly auth: FineCrmBiConnectionAuth;
    readonly keyword?: string | undefined;
    readonly parentId?: string | undefined;
    readonly limit?: number | undefined;
  }) => Effect.Effect<FineCrmBiReportCatalogResult, FineCrmBiClientError>;
  readonly listDatasets: (input: {
    readonly auth: FineCrmBiConnectionAuth;
    readonly keyword?: string | undefined;
    readonly packId?: string | undefined;
    readonly limit?: number | undefined;
  }) => Effect.Effect<FineCrmBiDatasetCatalogResult, FineCrmBiClientError>;
  readonly inspectDashboard: (input: {
    readonly auth: FineCrmBiConnectionAuth;
    readonly reportIdOrUrl: string;
  }) => Effect.Effect<FineCrmBiDashboardInspectResult, FineCrmBiClientError>;
  readonly previewDataset: (input: {
    readonly auth: FineCrmBiConnectionAuth;
    readonly tableId: string;
    readonly packId?: string | undefined;
    readonly limit?: number | undefined;
  }) => Effect.Effect<FineCrmBiDatasetPreviewResult, FineCrmBiClientError>;
  readonly queryApi: (input: {
    readonly auth: FineCrmBiConnectionAuth;
    readonly path: string;
    readonly method?: "GET" | "POST" | undefined;
    readonly body?: unknown;
  }) => Effect.Effect<FineCrmBiApiQueryResult, FineCrmBiClientError>;
}

export function normalizeCrmBiBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return "";
    }
    const cleanPath = parsed.pathname.replace(/\/+$/u, "");
    const decisionIdx = cleanPath.toLowerCase().indexOf("/webroot/decision");
    if (decisionIdx >= 0) {
      return `${parsed.origin}${cleanPath.slice(0, decisionIdx + "/webroot/decision".length)}`;
    }
    if (cleanPath.length === 0 || cleanPath === "/") {
      return `${parsed.origin}/webroot/decision`;
    }
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return "";
  }
}

export function decodeFineAuthJwt(token: string): FineCrmBiJwtInfo | null {
  const parts = token.trim().split(".");
  if (parts.length !== 3) return null;
  const payloadB64 = parts[1];
  if (!payloadB64) return null;
  try {
    const normalized = payloadB64.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const jsonText = Buffer.from(padded, "base64").toString("utf8");
    const parsed: unknown = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const rec = parsed as Record<string, unknown>;
    const username = typeof rec.sub === "string" && rec.sub.trim() ? rec.sub.trim() : null;
    const description =
      typeof rec.description === "string" && rec.description.trim() ? rec.description.trim() : null;
    const iatSec = typeof rec.iat === "number" && Number.isFinite(rec.iat) ? rec.iat : null;
    const expSec = typeof rec.exp === "number" && Number.isFinite(rec.exp) ? rec.exp : null;
    return {
      username,
      description,
      issuedAtIso: iatSec !== null ? DateTime.formatIso(DateTime.makeUnsafe(iatSec * 1000)) : null,
      expiresAtIso: expSec !== null ? DateTime.formatIso(DateTime.makeUnsafe(expSec * 1000)) : null,
      expiresAtMs: expSec !== null ? expSec * 1000 : null,
    };
  } catch {
    return null;
  }
}

export function parseCrmBiCredential(rawInput: string): FineCrmBiParsedCredential {
  const trimmed = rawInput
    .trim()
    .replace(/^cookie\s*:\s*/i, "")
    .replace(/^fine_auth_token\s*:\s*/i, "fine_auth_token=");

  if (!trimmed) {
    return { cookieHeader: "", fineAuthToken: null, jwt: null };
  }

  // Raw JWT pasted directly without `fine_auth_token=` prefix.
  if (!trimmed.includes("=") && trimmed.split(".").length === 3) {
    return {
      cookieHeader: `fine_auth_token=${trimmed}`,
      fineAuthToken: trimmed,
      jwt: decodeFineAuthJwt(trimmed),
    };
  }

  // Cookie header string (`a=b; fine_auth_token=eyJ...`).
  const pairs = trimmed
    .split(";")
    .map((segment) => segment.trim())
    .filter((segment) => segment.includes("="));

  let fineAuthToken: string | null = null;
  for (const pair of pairs) {
    const eq = pair.indexOf("=");
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if (name === "fine_auth_token" && value) {
      fineAuthToken = value;
    }
  }

  return {
    cookieHeader: pairs.join("; "),
    fineAuthToken,
    jwt: fineAuthToken ? decodeFineAuthJwt(fineAuthToken) : null,
  };
}

export function extractCrmBiReportId(reportIdOrUrl: string): string | null {
  const trimmed = reportIdOrUrl.trim();
  if (!trimmed) return null;
  const fromPath = trimmed.match(/\/report\/([a-zA-Z0-9_-]{8,64})(?:\/|$|\?)/);
  if (fromPath?.[1]) return fromPath[1];
  const fromParam = trimmed.match(/[?&](?:reportId|dashboardId)=([a-zA-Z0-9_-]{8,64})/);
  if (fromParam?.[1]) return fromParam[1];
  if (/^[a-zA-Z0-9_-]{8,64}$/.test(trimmed)) return trimmed;
  return null;
}

export function isSafeCrmBiQueryPath(rawPath: string): boolean {
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith("/")) return false;
  if (trimmed.includes("://") || trimmed.startsWith("//") || trimmed.includes("..")) {
    return false;
  }
  return (
    trimmed.startsWith("/v5/") || trimmed.startsWith("/v10/") || trimmed.startsWith("/directory")
  );
}

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeJsSingleQuotedJson(escaped: string): string {
  // FineBI embeds `JSON.parse('...')` where `\"`, `\'`, `\/`, `\uXXXX` are JS-escaped inside single quotes.
  return escaped.replace(/\\(.)/g, (full, ch: string) => {
    switch (ch) {
      case "'":
        return "'";
      case '"':
        return '\\"';
      case "/":
        return "/";
      case "\\":
        return "\\\\";
      case "n":
        return "\\n";
      case "r":
        return "\\r";
      case "t":
        return "\\t";
      default:
        return full;
    }
  });
}

function parseEmbeddedJsonString(rawInner: string): unknown {
  try {
    return JSON.parse(rawInner);
  } catch {
    // Unescape outer JS single-quoted string literal first, then parse JSON.
    const jsLiteral = `"${rawInner.replace(/\\'/g, "'").replace(/(?<!\\)"/g, '\\"')}"`;
    try {
      const unquoted = JSON.parse(jsLiteral);
      if (typeof unquoted === "string") {
        return JSON.parse(unquoted);
      }
      return unquoted;
    } catch {
      const fallback = decodeJsSingleQuotedJson(rawInner);
      return JSON.parse(fallback);
    }
  }
}

export function parseDashboardViewHtml(
  html: string,
  baseUrl: string,
  reportId: string,
): FineCrmBiDashboardInspectResult {
  const viewUrl = `${baseUrl}/v5/design/report/${encodeURIComponent(reportId)}/view`;

  let reportName = reportId;
  const nameMatch = html.match(/BI\.reportName\s*=\s*JSON\.parse\('((?:\\.|[^'\\])*)'\)/);
  if (nameMatch?.[1]) {
    try {
      const parsed = parseEmbeddedJsonString(nameMatch[1]) as { name?: unknown };
      if (typeof parsed?.name === "string" && parsed.name.trim()) {
        reportName = parsed.name.trim();
      }
    } catch {
      // Ignore parse glitch and keep fallback name.
    }
  }

  let sessionId: string | null = null;
  const sessionMatch = html.match(/BI\.sessionId\s*=\s*"([^"]+)"/);
  if (sessionMatch?.[1]) {
    sessionId = sessionMatch[1];
  }

  const filters: Array<FineCrmBiDashboardWidgetInfo> = [];
  const widgets: Array<FineCrmBiDashboardWidgetInfo> = [];

  const configMatch = html.match(/BI\.designConfigure\s*=\s*JSON\.parse\('((?:\\.|[^'\\])*)'\)/);
  if (configMatch?.[1]) {
    try {
      const cfg = parseEmbeddedJsonString(configMatch[1]) as {
        reportWidgets?: Record<string, unknown>;
      };
      const reportWidgets = cfg?.reportWidgets ?? {};
      for (const [widgetId, rawWidget] of Object.entries(reportWidgets)) {
        if (!rawWidget || typeof rawWidget !== "object") continue;
        const widget = rawWidget as Record<string, unknown>;
        const rawTitle = typeof widget.title === "string" ? widget.title : "";
        const cleanTitle = stripHtmlTags(rawTitle) || widgetId;
        const typeStr = String(widget.type ?? "");
        const realWidgetId =
          typeof widget.realWidgetId === "string" && widget.realWidgetId.trim()
            ? widget.realWidgetId.trim()
            : null;
        const bean =
          widget.widgetBean && typeof widget.widgetBean === "object"
            ? (widget.widgetBean as Record<string, unknown>)
            : null;
        const beanType = bean?.type !== undefined ? String(bean.type) : null;

        const fields: Array<string> = [];
        if (bean?.dimensions && typeof bean.dimensions === "object") {
          for (const dim of Object.values(bean.dimensions as Record<string, unknown>)) {
            if (dim && typeof dim === "object") {
              const dimName = (dim as Record<string, unknown>).name;
              if (typeof dimName === "string" && dimName.trim()) {
                fields.push(dimName.trim());
              }
            }
          }
        }

        if (typeStr === "1") {
          widgets.push({
            widgetId,
            realWidgetId,
            title: cleanTitle,
            kind: "chart_or_table",
            filterType: null,
            fields,
          });
        } else if (typeStr === "2") {
          // FineBI widgetBean.type: 55=text, 63=tab, 54=reset button; others with dimensions are filter widgets.
          const isText = beanType === "55";
          const isTab = beanType === "63";
          const isReset = beanType === "54";
          if (isText || isReset) continue;
          if (isTab) {
            widgets.push({
              widgetId,
              realWidgetId,
              title: cleanTitle,
              kind: "tab",
              filterType: beanType,
              fields,
            });
          } else {
            filters.push({
              widgetId,
              realWidgetId,
              title: cleanTitle,
              kind: "filter",
              filterType: beanType,
              fields,
            });
          }
        }
      }
    } catch {
      // Fall back to empty widget list if designConfigure has unexpected format.
    }
  }

  return {
    reportId,
    reportName,
    viewUrl,
    sessionId,
    filters,
    widgets,
  };
}

function asString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isFineBiAuthFailureJson(parsed: unknown): string | null {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const rec = parsed as Record<string, unknown>;
  const errorCode = asString(rec.errorCode);
  const error = asString(rec.error);
  const errorMsg =
    asString(rec.errorMsg) ?? asString(rec.error_description) ?? asString(rec.message);
  if (errorCode === "21300014" || error === "invalid_token") {
    return errorMsg ?? "CRM-BI token expired or session is no longer active.";
  }
  return null;
}

function isFineBiErrorEnvelope(payload: unknown): boolean {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const rec = payload as Record<string, unknown>;
  if (rec.success === false) return true;
  if (
    typeof rec.errorCode === "string" &&
    rec.errorCode.trim().length > 0 &&
    rec.errorCode !== "0" &&
    rec.errorCode !== "200"
  ) {
    return true;
  }
  return false;
}

function unwrapJsonpText(rawText: string): string {
  const trimmed = rawText.trim();
  const match = /^[A-Za-z_$][\w$]*\(([\s\S]*)\);?$/u.exec(trimmed);
  if (match?.[1]) {
    return match[1].trim();
  }
  return trimmed;
}

function inferReportNodeKind(
  rec: Record<string, unknown>,
  reportId: string | null,
): FineCrmBiCatalogNodeKind {
  if (
    rec.isParent === true ||
    rec.hasChildren === true ||
    Array.isArray(rec.children) ||
    Array.isArray(rec.nodes)
  ) {
    return "folder";
  }
  const typeVal = String(rec.entryType ?? rec.type ?? rec.nodeType ?? "").toLowerCase();
  if (typeVal.includes("folder") || typeVal === "0" || typeVal === "3" || typeVal === "dir") {
    return "folder";
  }
  if (
    reportId ||
    typeVal === "201" ||
    typeVal === "299" ||
    typeVal.includes("bi") ||
    typeVal.includes("dashboard")
  ) {
    return "dashboard";
  }
  if (typeVal === "5" || typeVal.includes("link") || typeVal === "2") return "link";
  if (typeVal === "102" || typeVal.includes("report") || typeVal === "1") return "report";
  return "other";
}

function extractNodeArray(payload: unknown): ReadonlyArray<unknown> {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== "object") return [];
  const rec = payload as Record<string, unknown>;
  for (const key of [
    "data",
    "entries",
    "items",
    "list",
    "nodes",
    "children",
    "folders",
    "packs",
    "tables",
    "result",
  ]) {
    const val = rec[key];
    if (Array.isArray(val)) return val;
    if (val && typeof val === "object") {
      const nested = val as Record<string, unknown>;
      for (const innerKey of [
        "entries",
        "items",
        "list",
        "nodes",
        "children",
        "folders",
        "packs",
        "tables",
        "availableTables",
        "rows",
      ]) {
        if (Array.isArray(nested[innerKey])) {
          return nested[innerKey] as ReadonlyArray<unknown>;
        }
      }
    }
  }
  return [];
}

function readStringArray(value: unknown): ReadonlyArray<string> {
  if (!Array.isArray(value)) return [];
  const out: Array<string> = [];
  for (const item of value) {
    const s = asString(item);
    if (s) out.push(s);
  }
  return out;
}

export function flattenReportCatalog(
  payload: unknown,
  baseUrl: string,
): ReadonlyArray<FineCrmBiCatalogNode> {
  const out: Array<FineCrmBiCatalogNode> = [];
  const seen = new Set<string>();

  const walk = (rawNodes: ReadonlyArray<unknown>, parentPath: string, parentId: string | null) => {
    for (const raw of rawNodes) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      const rec = raw as Record<string, unknown>;
      const id =
        asString(rec.id) ?? asString(rec.entryId) ?? asString(rec.reportId) ?? asString(rec.uuid);
      const name =
        asString(rec.text) ??
        asString(rec.name) ??
        asString(rec.displayName) ??
        asString(rec.title) ??
        id;
      if (!id || !name) continue;
      if (id === "decision-directory-root") continue;

      const rawPathUrl =
        asString(rec.path) ??
        asString(rec.url) ??
        asString(rec.entryUrl) ??
        asString(rec.viewUrl) ??
        "";
      const isFolder = rec.isParent === true || String(rec.entryType ?? rec.type ?? "") === "3";
      const reportId = isFolder
        ? null
        : (asString(rec.templateId) ??
          asString(rec.reportId) ??
          asString(rec.dashboardId) ??
          extractCrmBiReportId(rawPathUrl) ??
          null);

      const viewUrl = reportId
        ? `${baseUrl}/v5/design/report/${encodeURIComponent(reportId)}/view`
        : rawPathUrl.startsWith("http")
          ? rawPathUrl
          : rawPathUrl.startsWith("/")
            ? `${new URL(baseUrl).origin}${rawPathUrl}`
            : null;

      const parentNames = readStringArray(rec.parentNames);
      const fullPath = parentPath
        ? `${parentPath} / ${name}`
        : parentNames.length > 0
          ? `${parentNames.join(" / ")} / ${name}`
          : name;
      const kind = inferReportNodeKind(rec, reportId);
      const dedupeKey = `${kind}:${id}`;
      if (!seen.has(dedupeKey)) {
        seen.add(dedupeKey);
        out.push({
          id,
          name,
          parentId: asString(rec.parentId) ?? asString(rec.pId) ?? parentId,
          path: fullPath,
          kind,
          reportId,
          viewUrl,
          description: asString(rec.description) ?? asString(rec.desc),
        });
      }

      const children =
        (Array.isArray(rec.children) ? rec.children : null) ??
        (Array.isArray(rec.nodes) ? rec.nodes : null) ??
        (Array.isArray(rec.subEntries) ? rec.subEntries : null);
      if (children && children.length > 0) {
        walk(children, fullPath, id);
      }
    }
  };

  walk(extractNodeArray(payload), "", null);
  return out;
}

export function flattenDatasetCatalog(
  payload: unknown,
  defaultKind: "package" | "table" = "package",
  parentPath = "",
  parentId: string | null = null,
): ReadonlyArray<FineCrmBiCatalogNode> {
  const out: Array<FineCrmBiCatalogNode> = [];
  const seen = new Set<string>();

  const pushNode = (node: FineCrmBiCatalogNode) => {
    const dedupeKey = `${node.kind}:${node.id}`;
    if (!seen.has(dedupeKey)) {
      seen.add(dedupeKey);
      out.push(node);
    }
  };

  const walkFineBiGroupObject = (group: Record<string, unknown>, curPath: string) => {
    const groupId = asString(group.id);
    const groupPosition = asString(group.position) ?? asString(group.name);
    const basePrefix =
      curPath ||
      (groupPosition && groupPosition !== "__root_group__"
        ? groupPosition.replaceAll("/", " / ")
        : "");

    if (Array.isArray(group.folders)) {
      for (const rawFolder of group.folders) {
        if (!rawFolder || typeof rawFolder !== "object" || Array.isArray(rawFolder)) continue;
        const f = rawFolder as Record<string, unknown>;
        const fid = asString(f.id);
        const fname = asString(f.name) ?? fid;
        if (!fid || !fname) continue;
        const fPos = asString(f.position);
        const fPath = fPos
          ? fPos.replaceAll("/", " / ")
          : basePrefix
            ? `${basePrefix} / ${fname}`
            : fname;
        pushNode({
          id: fid,
          name: fname,
          parentId: asString(f.parentId) ?? groupId ?? parentId,
          path: fPath,
          kind: "package",
          reportId: null,
          viewUrl: null,
          description: asString(f.comment) ?? asString(f.description) ?? asString(f.createBy),
        });
        if (Array.isArray(f.folders) && f.folders.length > 0) {
          walkFineBiGroupObject(f, fPath);
        }
      }
    }

    const tablesObj =
      group.tables && typeof group.tables === "object" && !Array.isArray(group.tables)
        ? (group.tables as Record<string, unknown>)
        : null;
    const rawTables = Array.isArray(tablesObj?.availableTables)
      ? tablesObj.availableTables
      : Array.isArray(group.tables)
        ? group.tables
        : [];
    for (const rawTable of rawTables) {
      if (!rawTable || typeof rawTable !== "object" || Array.isArray(rawTable)) continue;
      const t = rawTable as Record<string, unknown>;
      const tid = asString(t.name) ?? asString(t.tableId) ?? asString(t.id);
      const tname = asString(t.transferName) ?? asString(t.displayName) ?? asString(t.name) ?? tid;
      if (!tid || !tname) continue;
      const tPos = asString(t.position);
      const tPath = tPos
        ? `${tPos.replaceAll("/", " / ")} / ${tname}`
        : basePrefix
          ? `${basePrefix} / ${tname}`
          : tname;
      pushNode({
        id: tid,
        name: tname,
        parentId: asString(t.parentId) ?? groupId ?? parentId,
        path: tPath,
        kind: "table",
        reportId: null,
        viewUrl: null,
        description: asString(t.comment) ?? asString(t.description),
      });
    }
  };

  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    const root = payload as Record<string, unknown>;
    const dataObj =
      root.data && typeof root.data === "object" && !Array.isArray(root.data)
        ? (root.data as Record<string, unknown>)
        : root;
    if (Array.isArray(dataObj.folders) || (dataObj.tables && typeof dataObj.tables === "object")) {
      walkFineBiGroupObject(dataObj, parentPath);
      if (out.length > 0) {
        return out;
      }
    }
  }

  const walk = (
    rawNodes: ReadonlyArray<unknown>,
    curPath: string,
    curParentId: string | null,
    fallbackKind: "package" | "table",
  ) => {
    for (const raw of rawNodes) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      const rec = raw as Record<string, unknown>;
      const isFineBiTable = rec.transferName !== undefined && rec.name !== undefined;
      const id = isFineBiTable
        ? asString(rec.name)
        : (asString(rec.id) ?? asString(rec.tableId) ?? asString(rec.packId) ?? asString(rec.name));
      const name =
        asString(rec.transferName) ??
        asString(rec.displayName) ??
        asString(rec.name) ??
        asString(rec.text) ??
        asString(rec.tableName) ??
        id;
      if (!id || !name) continue;

      const typeStr = String(rec.type ?? rec.nodeType ?? "").toLowerCase();
      const hasSubTables =
        Array.isArray(rec.tables) ||
        Array.isArray(rec.children) ||
        Array.isArray(rec.packs) ||
        Array.isArray(rec.folders);
      const kind: FineCrmBiCatalogNodeKind =
        typeStr.includes("table") || rec.tableId !== undefined || isFineBiTable
          ? "table"
          : typeStr.includes("pack") || typeStr.includes("folder") || hasSubTables
            ? "package"
            : fallbackKind;

      const fullPath = curPath ? `${curPath} / ${name}` : name;
      pushNode({
        id,
        name,
        parentId: asString(rec.parentId) ?? asString(rec.packId) ?? curParentId,
        path: fullPath,
        kind,
        reportId: null,
        viewUrl: null,
        description:
          asString(rec.comment) ??
          asString(rec.description) ??
          asString(rec.desc) ??
          asString(rec.remark),
      });

      if (Array.isArray(rec.folders) && rec.folders.length > 0) {
        walk(rec.folders, fullPath, id, "package");
      }
      if (Array.isArray(rec.packs) && rec.packs.length > 0) {
        walk(rec.packs, fullPath, id, "package");
      }
      if (Array.isArray(rec.children) && rec.children.length > 0) {
        walk(rec.children, fullPath, id, kind === "package" ? "package" : "table");
      }
      if (Array.isArray(rec.tables) && rec.tables.length > 0) {
        walk(rec.tables, fullPath, id, "table");
      }
    }
  };

  walk(extractNodeArray(payload), parentPath, parentId, defaultKind);
  return out;
}

function formatFineBiFieldType(rawType: unknown): string | null {
  if (rawType === 16 || rawType === "16") return "text";
  if (rawType === 32 || rawType === "32") return "number";
  if (rawType === 48 || rawType === "48") return "datetime";
  return asString(rawType) ?? (typeof rawType === "number" ? String(rawType) : null);
}

export function parseDatasetPreviewPayload(
  tableId: string,
  payload: unknown,
  sourceEndpoint: string,
  limit: number,
): FineCrmBiDatasetPreviewResult | null {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as Record<string, unknown>;
  if (isFineBiErrorEnvelope(root)) return null;
  const data =
    root.data && typeof root.data === "object" && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : root;

  const rawFields =
    (Array.isArray(data.fields) ? data.fields : null) ??
    (Array.isArray(data.allFields) ? data.allFields : null) ??
    (Array.isArray(data.columns) ? data.columns : null) ??
    (Array.isArray(data.headers) ? data.headers : null) ??
    (Array.isArray(root.fields) ? root.fields : null) ??
    [];

  const fields: Array<FineCrmBiDatasetField> = [];
  for (let i = 0; i < rawFields.length; i += 1) {
    const f = rawFields[i];
    if (typeof f === "string") {
      fields.push({ id: f, name: f, type: null });
    } else if (f && typeof f === "object") {
      const frec = f as Record<string, unknown>;
      const fid = asString(frec.id) ?? asString(frec.fieldId) ?? asString(frec.name) ?? `col_${i}`;
      const fname =
        asString(frec.transferName) ??
        asString(frec.displayName) ??
        asString(frec.name) ??
        asString(frec.title) ??
        fid;
      const ftype = formatFineBiFieldType(frec.type);
      fields.push({ id: fid, name: fname, type: ftype });
    }
  }

  const rawRows =
    (Array.isArray(data.rows) ? data.rows : null) ??
    (Array.isArray(data.records) ? data.records : null) ??
    (Array.isArray(data.values) ? data.values : null) ??
    (Array.isArray(data.data) ? data.data : null) ??
    [];

  if (fields.length === 0 && rawRows.length === 0) return null;

  const rows: Array<Array<string | null>> = [];
  for (const rawRow of rawRows.slice(0, limit)) {
    if (Array.isArray(rawRow)) {
      rows.push(rawRow.map((cell) => (cell === null || cell === undefined ? null : String(cell))));
    } else if (rawRow && typeof rawRow === "object") {
      const rrec = rawRow as Record<string, unknown>;
      if (fields.length === 0) {
        for (const k of Object.keys(rrec)) {
          fields.push({ id: k, name: k, type: null });
        }
      }
      rows.push(
        fields.map((f) => {
          const val = rrec[f.id] ?? rrec[f.name];
          return val === null || val === undefined ? null : String(val);
        }),
      );
    }
  }

  const pageInfo =
    data.pageInfo && typeof data.pageInfo === "object" && !Array.isArray(data.pageInfo)
      ? (data.pageInfo as Record<string, unknown>)
      : null;
  const totalRows =
    typeof pageInfo?.totalRows === "number"
      ? pageInfo.totalRows
      : typeof data.total === "number"
        ? data.total
        : typeof data.totalCount === "number"
          ? data.totalCount
          : rows.length;

  const updateStatus =
    data.updateStatus && typeof data.updateStatus === "object" && !Array.isArray(data.updateStatus)
      ? (data.updateStatus as Record<string, unknown>)
      : null;
  const updateTable =
    updateStatus?.table &&
    typeof updateStatus.table === "object" &&
    !Array.isArray(updateStatus.table)
      ? (updateStatus.table as Record<string, unknown>)
      : null;

  return {
    tableId,
    tableName:
      asString(updateTable?.transferName) ??
      asString(data.transferName) ??
      asString(data.name) ??
      asString(data.tableName) ??
      null,
    fields,
    rows,
    totalRows,
    sourceEndpoint,
  };
}

export function createFineCrmBiClient(fetchImpl: typeof fetch = globalThis.fetch): FineCrmBiClient {
  const sendRequest = Effect.fn("FineCrmBiClient.sendRequest")(function* (input: {
    readonly auth: FineCrmBiConnectionAuth;
    readonly path: string;
    readonly method?: "GET" | "POST" | undefined;
    readonly body?: unknown;
    readonly accept?: string | undefined;
    readonly operation: string;
  }) {
    const baseUrl = normalizeCrmBiBaseUrl(input.auth.baseUrl);
    if (!baseUrl) {
      return yield* new FineCrmBiClientError({
        operation: input.operation,
        status: null,
        authExpired: false,
        detail: "CRM-BI base URL is empty or invalid.",
      });
    }

    const cred = parseCrmBiCredential(input.auth.rawToken);
    if (!cred.cookieHeader) {
      return yield* new FineCrmBiClientError({
        operation: input.operation,
        status: null,
        authExpired: true,
        detail: "CRM-BI fine_auth_token is not configured.",
      });
    }

    const url = `${baseUrl}${input.path.startsWith("/") ? input.path : `/${input.path}`}`;
    const headers: Record<string, string> = {
      Cookie: cred.cookieHeader,
      Accept: input.accept ?? "application/json, text/plain, */*",
      "X-Requested-With": "XMLHttpRequest",
      "User-Agent": "FineCode-CrmBi/1.0",
    };
    if (cred.fineAuthToken) {
      headers.Authorization = `Bearer ${cred.fineAuthToken}`;
    }
    let bodyText: string | undefined;
    if (input.body !== undefined) {
      headers["Content-Type"] = "application/json";
      bodyText = yield* encodeUnknownJson(input.body).pipe(
        Effect.mapError(
          (cause) =>
            new FineCrmBiClientError({
              operation: input.operation,
              status: null,
              authExpired: false,
              detail: String(cause),
            }),
        ),
      );
    }

    const response = yield* Effect.tryPromise({
      try: () =>
        fetchImpl(url, {
          method: input.method ?? "GET",
          headers,
          ...(bodyText !== undefined ? { body: bodyText } : {}),
          redirect: "manual",
          signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
        }),
      catch: (cause) =>
        new FineCrmBiClientError({
          operation: input.operation,
          status: null,
          authExpired: false,
          detail: cause instanceof Error ? cause.message : String(cause),
        }),
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location") ?? "";
      return yield* new FineCrmBiClientError({
        operation: input.operation,
        status: response.status,
        authExpired: true,
        detail: `CRM-BI redirected to login (${location || response.status}). Please re-authenticate via SSO.`,
      });
    }

    if (response.status === 401 || response.status === 403) {
      return yield* new FineCrmBiClientError({
        operation: input.operation,
        status: response.status,
        authExpired: true,
        detail: `CRM-BI rejected authentication (HTTP ${response.status}). Please refresh fine_auth_token.`,
      });
    }

    const text = yield* Effect.tryPromise({
      try: () => response.text(),
      catch: (cause) =>
        new FineCrmBiClientError({
          operation: input.operation,
          status: response.status,
          authExpired: false,
          detail: cause instanceof Error ? cause.message : String(cause),
        }),
    });

    const contentType = response.headers.get("content-type");
    let json: unknown = null;
    const unwrapped = unwrapJsonpText(text);
    if (
      (contentType?.toLowerCase().includes("json") ?? false) ||
      unwrapped.startsWith("{") ||
      unwrapped.startsWith("[")
    ) {
      json = Option.getOrNull(decodeUnknownJsonOption(unwrapped));
    }

    const authErrorMsg = isFineBiAuthFailureJson(json);
    if (authErrorMsg) {
      return yield* new FineCrmBiClientError({
        operation: input.operation,
        status: response.status,
        authExpired: true,
        detail: authErrorMsg,
      });
    }

    const rawLoginIndicators = yield* Config.String("FINECODE_SSO_LOGIN_INDICATORS").pipe(
      Config.withDefault(""),
      Effect.orElseSucceed(() => ""),
    );
    const configuredLoginIndicators = rawLoginIndicators
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
    const looksLikeSsoLoginPage =
      configuredLoginIndicators.some((indicator) => text.includes(indicator)) ||
      /<title>[^<]*(?:sso|passport|sign[\s-]?in|log[\s-]?in|通行证|统一登录)[^<]*<\/title>/iu.test(
        text,
      );
    if (looksLikeSsoLoginPage) {
      return yield* new FineCrmBiClientError({
        operation: input.operation,
        status: response.status,
        authExpired: true,
        detail: "CRM-BI returned SSO login page. Please re-authenticate.",
      });
    }

    return {
      status: response.status,
      contentType,
      text,
      json,
    };
  });

  const probe: FineCrmBiClient["probe"] = Effect.fn("FineCrmBiClient.probe")(function* (auth) {
    const cred = parseCrmBiCredential(auth.rawToken);
    const candidates = [
      "/v10/entries/all",
      "/v5/api/conf/groups",
      "/directory?op=fs_manage&cmd=module_getrootreports",
    ];
    let lastError: FineCrmBiClientError | null = null;
    for (const path of candidates) {
      const outcome = yield* sendRequest({
        auth,
        path,
        operation: "probe",
      }).pipe(
        Effect.map((res) => ({ ok: true as const, res })),
        Effect.catch((err) => Effect.succeed({ ok: false as const, err })),
      );
      if (!outcome.ok) {
        if (outcome.err.authExpired) {
          return yield* outcome.err;
        }
        lastError = outcome.err;
        continue;
      }
      if (
        outcome.res.status === 200 &&
        outcome.res.json !== null &&
        !isFineBiErrorEnvelope(outcome.res.json)
      ) {
        const nowMs = yield* Clock.currentTimeMillis;
        const expiresAtMs = cred.jwt?.expiresAtMs ?? null;
        const remainingSeconds =
          expiresAtMs !== null ? Math.max(0, Math.floor((expiresAtMs - nowMs) / 1000)) : null;
        return {
          viewerUsername: cred.jwt?.username ?? null,
          viewerDescription: cred.jwt?.description ?? null,
          tokenExpiresAt: cred.jwt?.expiresAtIso ?? null,
          tokenRemainingSeconds: remainingSeconds,
          verifiedEndpoint: path,
        };
      }
    }

    return yield* (
      lastError ??
      new FineCrmBiClientError({
        operation: "probe",
        status: null,
        authExpired: false,
        detail: "CRM-BI server did not return a valid JSON directory response.",
      })
    );
  });

  const listReports: FineCrmBiClient["listReports"] = Effect.fn("FineCrmBiClient.listReports")(
    function* (input) {
      const baseUrl = normalizeCrmBiBaseUrl(input.auth.baseUrl);
      const limit = Math.min(Math.max(1, input.limit ?? DEFAULT_LIST_LIMIT), MAX_LIST_LIMIT);
      const candidates = [
        "/v10/entries/all",
        `/v10/entry/access/entries${input.parentId ? `?parentId=${encodeURIComponent(input.parentId)}` : ""}`,
        "/directory?op=fs_manage&cmd=module_getrootreports",
      ];

      let lastError: FineCrmBiClientError | null = null;
      for (const path of candidates) {
        const outcome = yield* sendRequest({
          auth: input.auth,
          path,
          operation: "listReports",
        }).pipe(
          Effect.map((res) => ({ ok: true as const, res })),
          Effect.catch((err) => Effect.succeed({ ok: false as const, err })),
        );
        if (!outcome.ok) {
          if (outcome.err.authExpired) return yield* outcome.err;
          lastError = outcome.err;
          continue;
        }
        if (
          outcome.res.status !== 200 ||
          outcome.res.json === null ||
          isFineBiErrorEnvelope(outcome.res.json)
        ) {
          continue;
        }
        const flattened = flattenReportCatalog(outcome.res.json, baseUrl);
        if (flattened.length === 0 && path !== candidates[candidates.length - 1]) {
          continue;
        }
        const scoped = input.parentId
          ? flattened.filter((item) => item.parentId === input.parentId)
          : flattened;
        const kw = input.keyword?.trim().toLowerCase() ?? "";
        const filtered = kw
          ? scoped.filter((item) =>
              `${item.name} ${item.path} ${item.id} ${item.reportId ?? ""} ${item.description ?? ""}`
                .toLowerCase()
                .includes(kw),
            )
          : scoped;
        // Prefer inspectable dashboards/reports ahead of folders so search hits surface first.
        const sorted = filtered.toSorted((a, b) => {
          const scoreA = a.kind === "folder" ? 1 : 0;
          const scoreB = b.kind === "folder" ? 1 : 0;
          if (scoreA !== scoreB) return scoreA - scoreB;
          return a.path.localeCompare(b.path, "zh-Hans-CN");
        });
        return {
          items: sorted.slice(0, limit),
          totalCount: sorted.length,
          sourceEndpoint: path,
        };
      }

      if (lastError) return yield* lastError;
      return {
        items: [],
        totalCount: 0,
        sourceEndpoint: null,
      };
    },
  );

  const listDatasets: FineCrmBiClient["listDatasets"] = Effect.fn("FineCrmBiClient.listDatasets")(
    function* (input) {
      const limit = Math.min(Math.max(1, input.limit ?? DEFAULT_LIST_LIMIT), MAX_LIST_LIMIT);
      const candidates = input.packId
        ? [
            `/v5/conf/packs/${encodeURIComponent(input.packId)}`,
            `/v5/conf/packs/${encodeURIComponent(input.packId)}/tables`,
            `/v5/conf/tables/list?packId=${encodeURIComponent(input.packId)}`,
          ]
        : ["/v5/api/conf/groups", "/v5/conf/packs/root", "/v5/conf/tables/list"];

      let lastError: FineCrmBiClientError | null = null;
      const combined: Array<FineCrmBiCatalogNode> = [];
      const seen = new Set<string>();
      let usedEndpoint: string | null = null;

      const appendItems = (items: ReadonlyArray<FineCrmBiCatalogNode>) => {
        for (const item of items) {
          const key = `${item.kind}:${item.id}`;
          if (!seen.has(key)) {
            seen.add(key);
            combined.push(item);
          }
        }
      };

      for (const path of candidates) {
        const outcome = yield* sendRequest({
          auth: input.auth,
          path,
          operation: "listDatasets",
        }).pipe(
          Effect.map((res) => ({ ok: true as const, res })),
          Effect.catch((err) => Effect.succeed({ ok: false as const, err })),
        );
        if (!outcome.ok) {
          if (outcome.err.authExpired) return yield* outcome.err;
          lastError = outcome.err;
          continue;
        }
        if (
          outcome.res.status !== 200 ||
          outcome.res.json === null ||
          isFineBiErrorEnvelope(outcome.res.json)
        ) {
          continue;
        }
        const defaultKind = path.includes("tables") ? "table" : "package";
        const items = flattenDatasetCatalog(outcome.res.json, defaultKind);
        if (items.length > 0 && !usedEndpoint) {
          usedEndpoint = path;
        }
        appendItems(items);
        if (combined.length > 0) break;
      }

      if (combined.length === 0 && lastError) {
        return yield* lastError;
      }

      const kw = input.keyword?.trim().toLowerCase() ?? "";
      // When searching by keyword from root, expand one level of root packages so tables/sub-packs can be found.
      if (kw && !input.packId && combined.length > 0) {
        const rootPackages = combined.filter((item) => item.kind === "package").slice(0, 15);
        for (const pkg of rootPackages) {
          const childOutcome = yield* sendRequest({
            auth: input.auth,
            path: `/v5/conf/packs/${encodeURIComponent(pkg.id)}`,
            operation: "listDatasets",
          }).pipe(
            Effect.map((res) => ({ ok: true as const, res })),
            Effect.catch((err) => Effect.succeed({ ok: false as const, err })),
          );
          if (
            childOutcome.ok &&
            childOutcome.res.status === 200 &&
            childOutcome.res.json !== null &&
            !isFineBiErrorEnvelope(childOutcome.res.json)
          ) {
            appendItems(flattenDatasetCatalog(childOutcome.res.json, "package", pkg.path, pkg.id));
          }
        }
      }

      const filtered = kw
        ? combined.filter((item) =>
            `${item.name} ${item.path} ${item.id} ${item.description ?? ""}`
              .toLowerCase()
              .includes(kw),
          )
        : combined;

      return {
        items: filtered.slice(0, limit),
        totalCount: filtered.length,
        sourceEndpoint: usedEndpoint,
      };
    },
  );

  const inspectDashboard: FineCrmBiClient["inspectDashboard"] = Effect.fn(
    "FineCrmBiClient.inspectDashboard",
  )(function* (input) {
    const baseUrl = normalizeCrmBiBaseUrl(input.auth.baseUrl);
    const reportId = extractCrmBiReportId(input.reportIdOrUrl);
    if (!reportId) {
      return yield* new FineCrmBiClientError({
        operation: "inspectDashboard",
        status: null,
        authExpired: false,
        detail: `Could not extract a FineBI reportId from "${input.reportIdOrUrl}".`,
      });
    }

    const res = yield* sendRequest({
      auth: input.auth,
      path: `/v5/design/report/${encodeURIComponent(reportId)}/view`,
      accept: "text/html,application/xhtml+xml,*/*",
      operation: "inspectDashboard",
    });

    if (res.status !== 200) {
      return yield* new FineCrmBiClientError({
        operation: "inspectDashboard",
        status: res.status,
        authExpired: false,
        detail: `CRM-BI returned HTTP ${res.status} for dashboard ${reportId}.`,
      });
    }

    return parseDashboardViewHtml(res.text, baseUrl, reportId);
  });

  const previewDataset: FineCrmBiClient["previewDataset"] = Effect.fn(
    "FineCrmBiClient.previewDataset",
  )(function* (input) {
    const limit = Math.min(Math.max(1, input.limit ?? DEFAULT_PREVIEW_LIMIT), MAX_PREVIEW_LIMIT);
    const encodedId = encodeURIComponent(input.tableId);
    const packParam = input.packId ? `&packId=${encodeURIComponent(input.packId)}` : "";
    const pagedBody = {
      tableName: input.tableId,
      ...(input.packId ? { packId: input.packId } : {}),
      pageIndex: 1,
      pageSize: limit,
      pageInfo: {
        pageIndex: 1,
        pageSize: limit,
      },
    };
    const candidates: ReadonlyArray<{
      readonly path: string;
      readonly method: "GET" | "POST";
      readonly body?: unknown;
    }> = [
      { path: "/v5/api/tables/data/page", method: "POST", body: pagedBody },
      { path: "/v5/api/tables/fields/page", method: "POST", body: pagedBody },
      { path: `/v5/conf/tables/${encodedId}/preview?limit=${limit}${packParam}`, method: "GET" },
      { path: `/v5/conf/tables/${encodedId}/fields`, method: "GET" },
    ];

    let lastError: FineCrmBiClientError | null = null;
    for (const candidate of candidates) {
      const outcome = yield* sendRequest({
        auth: input.auth,
        path: candidate.path,
        method: candidate.method,
        body: candidate.body,
        operation: "previewDataset",
      }).pipe(
        Effect.map((res) => ({ ok: true as const, res })),
        Effect.catch((err) => Effect.succeed({ ok: false as const, err })),
      );
      if (!outcome.ok) {
        if (outcome.err.authExpired) return yield* outcome.err;
        lastError = outcome.err;
        continue;
      }
      if (outcome.res.status !== 200 || outcome.res.json === null) continue;
      const parsed = parseDatasetPreviewPayload(
        input.tableId,
        outcome.res.json,
        candidate.path,
        limit,
      );
      if (parsed) return parsed;
    }

    if (lastError) return yield* lastError;
    return {
      tableId: input.tableId,
      tableName: null,
      fields: [],
      rows: [],
      totalRows: 0,
      sourceEndpoint: null,
    };
  });

  const queryApi: FineCrmBiClient["queryApi"] = Effect.fn("FineCrmBiClient.queryApi")(
    function* (input) {
      if (!isSafeCrmBiQueryPath(input.path)) {
        return yield* new FineCrmBiClientError({
          operation: "queryApi",
          status: null,
          authExpired: false,
          detail: "CRM-BI query path must start with /v5/, /v10/, or /directory without traversal.",
        });
      }

      const res = yield* sendRequest({
        auth: input.auth,
        path: input.path,
        method: input.method ?? "GET",
        body: input.body,
        operation: "queryApi",
      });

      return {
        status: res.status,
        contentType: res.contentType,
        data: res.json,
        textPreview: res.json === null ? res.text.slice(0, MAX_TEXT_PREVIEW_CHARS) : null,
      };
    },
  );

  return {
    probe,
    listReports,
    listDatasets,
    inspectDashboard,
    previewDataset,
    queryApi,
  };
}

export { isFineCrmBiClientError };
