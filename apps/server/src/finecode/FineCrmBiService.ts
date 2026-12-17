import {
  type FineCrmBiApiQueryInput,
  type FineCrmBiApiQueryResult,
  type FineCrmBiConfigUpdateInput,
  type FineCrmBiConfigView,
  FineCrmBiConnectionStatus,
  type FineCrmBiDashboardInspectInput,
  type FineCrmBiDashboardInspectResult,
  type FineCrmBiDatasetCatalogInput,
  type FineCrmBiDatasetCatalogResult,
  type FineCrmBiDatasetPreviewInput,
  type FineCrmBiDatasetPreviewResult,
  type FineCrmBiOverviewInput,
  type FineCrmBiOverviewResult,
  type FineCrmBiProbeInput,
  type FineCrmBiProbeResult,
  type FineCrmBiReportCatalogInput,
  type FineCrmBiReportCatalogResult,
  FineCrmBiSavedDashboard,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import {
  createFineCrmBiClient,
  type FineCrmBiClient,
  type FineCrmBiClientError,
  extractCrmBiReportId,
  isFineCrmBiClientError,
  normalizeCrmBiBaseUrl,
  parseCrmBiCredential,
} from "./FineCrmBiClient.ts";

const CRMBI_SECRET_KEY = "finecode.crmbi.token";
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export class FineCrmBiValidationError extends Schema.TaggedError<FineCrmBiValidationError>()(
  "FineCrmBiValidationError",
  {
    field: Schema.String,
    detail: Schema.String,
  },
) {}

export class FineCrmBiOperationError extends Schema.TaggedError<FineCrmBiOperationError>()(
  "FineCrmBiOperationError",
  {
    operation: Schema.String,
    detail: Schema.String,
    authExpired: Schema.optionalKey(Schema.Boolean),
  },
) {}

export type FineCrmBiServiceError = FineCrmBiValidationError | FineCrmBiOperationError;

const StoredCrmBiState = Schema.Struct({
  baseUrl: Schema.String,
  status: FineCrmBiConnectionStatus,
  viewerUsername: Schema.NullOr(Schema.String),
  viewerDescription: Schema.NullOr(Schema.String),
  lastError: Schema.NullOr(Schema.String),
  lastCheckedAt: Schema.NullOr(Schema.String),
  savedDashboards: Schema.Array(FineCrmBiSavedDashboard),
});
type StoredCrmBiState = typeof StoredCrmBiState.Type;

const decodeStoredCrmBiState = Schema.decodeUnknownEffect(Schema.fromJsonString(StoredCrmBiState));
const encodeStoredCrmBiState = Schema.encodeEffect(Schema.fromJsonString(StoredCrmBiState));

const EMPTY_STATE: StoredCrmBiState = {
  baseUrl: "",
  status: "unconfigured",
  viewerUsername: null,
  viewerDescription: null,
  lastError: null,
  lastCheckedAt: null,
  savedDashboards: [],
};

function toOperationError(operation: string, cause: unknown): FineCrmBiOperationError {
  if (isFineCrmBiClientError(cause)) {
    return new FineCrmBiOperationError({
      operation,
      detail: cause.detail,
      ...(cause.authExpired ? { authExpired: true } : {}),
    });
  }
  return new FineCrmBiOperationError({
    operation,
    detail: cause instanceof Error ? cause.message : String(cause),
  });
}

function normalizeSavedDashboards(
  dashboards: ReadonlyArray<FineCrmBiSavedDashboard>,
  baseUrl: string,
): ReadonlyArray<FineCrmBiSavedDashboard> {
  const seen = new Set<string>();
  const out: Array<FineCrmBiSavedDashboard> = [];
  for (const item of dashboards) {
    const reportId = extractCrmBiReportId(item.reportId || item.url) ?? item.reportId.trim();
    if (!reportId || seen.has(reportId)) continue;
    seen.add(reportId);
    const normalizedUrl = item.url.trim().startsWith("http")
      ? item.url.trim()
      : baseUrl
        ? `${baseUrl}/v5/design/report/${encodeURIComponent(reportId)}/view`
        : item.url.trim();
    out.push({
      id: item.id.trim() || reportId,
      name: item.name.trim() || reportId,
      reportId,
      url: normalizedUrl,
      ...(item.description !== undefined ? { description: item.description } : {}),
      ...(item.tags !== undefined ? { tags: item.tags.map((t) => t.trim()).filter(Boolean) } : {}),
    });
  }
  return out;
}

export class FineCrmBiService extends Context.Service<
  FineCrmBiService,
  {
    readonly getOverview: (
      input: FineCrmBiOverviewInput,
    ) => Effect.Effect<FineCrmBiOverviewResult, FineCrmBiServiceError>;
    readonly updateConfig: (
      input: FineCrmBiConfigUpdateInput,
    ) => Effect.Effect<FineCrmBiOverviewResult, FineCrmBiServiceError>;
    readonly probeConnection: (
      input: FineCrmBiProbeInput,
    ) => Effect.Effect<FineCrmBiProbeResult, FineCrmBiServiceError>;
    readonly listReports: (
      input: FineCrmBiReportCatalogInput,
    ) => Effect.Effect<FineCrmBiReportCatalogResult, FineCrmBiServiceError>;
    readonly listDatasets: (
      input: FineCrmBiDatasetCatalogInput,
    ) => Effect.Effect<FineCrmBiDatasetCatalogResult, FineCrmBiServiceError>;
    readonly inspectDashboard: (
      input: FineCrmBiDashboardInspectInput,
    ) => Effect.Effect<FineCrmBiDashboardInspectResult, FineCrmBiServiceError>;
    readonly previewDataset: (
      input: FineCrmBiDatasetPreviewInput,
    ) => Effect.Effect<FineCrmBiDatasetPreviewResult, FineCrmBiServiceError>;
    readonly queryApi: (
      input: FineCrmBiApiQueryInput,
    ) => Effect.Effect<FineCrmBiApiQueryResult, FineCrmBiServiceError>;
  }
>()("t3/finecode/FineCrmBiService") {}

export const makeFineCrmBiService = Effect.fn("FineCrmBiService.make")(function* (
  client: FineCrmBiClient,
) {
  const serverConfig = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const lock = yield* Semaphore.make(1);

  const finecodeDir = path.join(serverConfig.baseDir, "finecode");
  const stateFilePath = path.join(finecodeDir, "crmbi-state.json");

  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const readState = Effect.fn("FineCrmBiService.readState")(function* (): Effect.fn.Return<
    StoredCrmBiState,
    FineCrmBiOperationError
  > {
    const exists = yield* fs.exists(stateFilePath).pipe(Effect.orElseSucceed(() => false));
    if (!exists) return { ...EMPTY_STATE };
    const raw = yield* fs
      .readFileString(stateFilePath)
      .pipe(Effect.mapError((cause) => toOperationError("readState", cause)));
    return yield* decodeStoredCrmBiState(raw).pipe(
      Effect.orElseSucceed(() => ({ ...EMPTY_STATE })),
    );
  });

  const writeState = Effect.fn("FineCrmBiService.writeState")(
    function* (next: StoredCrmBiState) {
      yield* fs.makeDirectory(finecodeDir, { recursive: true });
      const encoded = yield* encodeStoredCrmBiState(next);
      yield* fs.writeFileString(stateFilePath, encoded);
    },
    Effect.mapError((cause) => toOperationError("writeState", cause)),
  );

  const getToken = () =>
    secrets.get(CRMBI_SECRET_KEY).pipe(
      Effect.map(Option.map((bytes) => textDecoder.decode(bytes).trim())),
      Effect.map((opt) =>
        Option.isSome(opt) && opt.value.length > 0 ? opt : Option.none<string>(),
      ),
      Effect.mapError((cause) => toOperationError("readToken", cause)),
    );

  const setToken = (token: string) =>
    secrets
      .set(CRMBI_SECRET_KEY, textEncoder.encode(token.trim()))
      .pipe(Effect.mapError((cause) => toOperationError("writeToken", cause)));

  const removeToken = () =>
    secrets
      .remove(CRMBI_SECRET_KEY)
      .pipe(Effect.mapError((cause) => toOperationError("removeToken", cause)));

  const buildConfigView = (
    state: StoredCrmBiState,
    tokenOpt: Option.Option<string>,
    nowMs: number,
  ): FineCrmBiConfigView => {
    const hasToken = Option.isSome(tokenOpt);
    const cred = hasToken ? parseCrmBiCredential(tokenOpt.value) : null;
    const expiresAtMs = cred?.jwt?.expiresAtMs ?? null;
    const remainingSeconds = expiresAtMs !== null ? Math.floor((expiresAtMs - nowMs) / 1000) : null;

    let effectiveStatus = state.status;
    if (!state.baseUrl || !hasToken) {
      effectiveStatus = "unconfigured";
    } else if (remainingSeconds !== null && remainingSeconds <= 0) {
      effectiveStatus = "auth_expired";
    }

    return {
      baseUrl: state.baseUrl,
      hasToken,
      status: effectiveStatus,
      viewerUsername: state.viewerUsername ?? cred?.jwt?.username ?? null,
      viewerDescription: state.viewerDescription ?? cred?.jwt?.description ?? null,
      tokenExpiresAt: cred?.jwt?.expiresAtIso ?? null,
      tokenRemainingSeconds: remainingSeconds !== null ? Math.max(0, remainingSeconds) : null,
      lastError: state.lastError,
      lastCheckedAt: state.lastCheckedAt,
      savedDashboards: state.savedDashboards,
    };
  };

  const requireAuth = Effect.fn("FineCrmBiService.requireAuth")(function* () {
    const state = yield* readState();
    const tokenOpt = yield* getToken();
    if (!state.baseUrl) {
      return yield* new FineCrmBiValidationError({
        field: "baseUrl",
        detail:
          "CRM-BI server URL is not configured yet. Open FineCode CRM-BI connector to configure it.",
      });
    }
    if (Option.isNone(tokenOpt)) {
      return yield* new FineCrmBiValidationError({
        field: "token",
        detail:
          "CRM-BI token is not configured yet. Sign in via SSO or paste fine_auth_token in CRM-BI connector.",
      });
    }
    return {
      state,
      auth: {
        baseUrl: state.baseUrl,
        rawToken: tokenOpt.value,
      },
    };
  });

  const markAuthFailureIfNeeded = (cause: FineCrmBiClientError) =>
    cause.authExpired
      ? lock.withPermits(1)(
          Effect.gen(function* () {
            const state = yield* readState();
            const checkedAt = yield* nowIso;
            yield* writeState({
              ...state,
              status: "auth_expired",
              lastError: cause.detail,
              lastCheckedAt: checkedAt,
            });
          }).pipe(Effect.ignore),
        )
      : Effect.void;

  const getOverview = Effect.fn("FineCrmBiService.getOverview")(function* (
    _input: FineCrmBiOverviewInput,
  ): Effect.fn.Return<FineCrmBiOverviewResult, FineCrmBiServiceError> {
    const state = yield* readState();
    const tokenOpt = yield* getToken();
    const nowMs = yield* Clock.currentTimeMillis;
    return {
      config: buildConfigView(state, tokenOpt, nowMs),
    };
  });

  const updateConfig = Effect.fn("FineCrmBiService.updateConfig")(function* (
    input: FineCrmBiConfigUpdateInput,
  ): Effect.fn.Return<FineCrmBiOverviewResult, FineCrmBiServiceError> {
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const current = yield* readState();
        let nextBaseUrl = current.baseUrl;
        if (input.baseUrl !== undefined) {
          const trimmed = input.baseUrl.trim();
          if (trimmed.length === 0) {
            nextBaseUrl = "";
          } else {
            const normalized = normalizeCrmBiBaseUrl(trimmed);
            if (!normalized) {
              return yield* new FineCrmBiValidationError({
                field: "baseUrl",
                detail: "Please provide a valid HTTP(S) CRM-BI server URL.",
              });
            }
            nextBaseUrl = normalized;
          }
        }

        if (input.clearToken) {
          yield* removeToken();
        } else if (input.token !== undefined && input.token.trim().length > 0) {
          yield* setToken(input.token.trim());
        }

        const tokenOpt = yield* getToken();
        const cred = Option.isSome(tokenOpt) ? parseCrmBiCredential(tokenOpt.value) : null;
        const nextDashboards =
          input.savedDashboards !== undefined
            ? normalizeSavedDashboards(input.savedDashboards, nextBaseUrl)
            : current.savedDashboards;

        const credentialChanged =
          input.clearToken === true ||
          (input.token !== undefined && input.token.trim().length > 0) ||
          nextBaseUrl !== current.baseUrl;

        const nextState: StoredCrmBiState = {
          baseUrl: nextBaseUrl,
          status:
            !nextBaseUrl || Option.isNone(tokenOpt)
              ? "unconfigured"
              : credentialChanged
                ? "connected"
                : current.status,
          viewerUsername: cred?.jwt?.username ?? (input.clearToken ? null : current.viewerUsername),
          viewerDescription:
            cred?.jwt?.description ?? (input.clearToken ? null : current.viewerDescription),
          lastError: credentialChanged ? null : current.lastError,
          lastCheckedAt: current.lastCheckedAt,
          savedDashboards: nextDashboards,
        };

        yield* writeState(nextState);
        const nowMs = yield* Clock.currentTimeMillis;
        return {
          config: buildConfigView(nextState, tokenOpt, nowMs),
        };
      }),
    );
  });

  const probeConnection = Effect.fn("FineCrmBiService.probeConnection")(function* (
    input: FineCrmBiProbeInput,
  ): Effect.fn.Return<FineCrmBiProbeResult, FineCrmBiServiceError> {
    const state = yield* readState();
    const storedTokenOpt = yield* getToken();

    const targetBaseUrl = input.baseUrl?.trim()
      ? normalizeCrmBiBaseUrl(input.baseUrl)
      : state.baseUrl;
    const rawToken = input.token?.trim()
      ? input.token.trim()
      : Option.getOrElse(storedTokenOpt, () => "");

    if (!targetBaseUrl) {
      return {
        ok: false,
        status: "unconfigured",
        viewerUsername: null,
        viewerDescription: null,
        tokenExpiresAt: null,
        tokenRemainingSeconds: null,
        message: "CRM-BI server URL is not configured.",
      };
    }
    if (!rawToken) {
      return {
        ok: false,
        status: "unconfigured",
        viewerUsername: null,
        viewerDescription: null,
        tokenExpiresAt: null,
        tokenRemainingSeconds: null,
        message: "CRM-BI token is not configured.",
      };
    }

    const cred = parseCrmBiCredential(rawToken);
    const probeOutcome = yield* client.probe({ baseUrl: targetBaseUrl, rawToken }).pipe(
      Effect.map((info) => ({ ok: true as const, info })),
      Effect.catch((err) => Effect.succeed({ ok: false as const, err })),
    );

    const checkedAt = yield* nowIso;
    const persistStatus = !input.baseUrl && !input.token;

    if (probeOutcome.ok) {
      if (persistStatus) {
        yield* lock.withPermits(1)(
          Effect.gen(function* () {
            const latest = yield* readState();
            yield* writeState({
              ...latest,
              status: "connected",
              viewerUsername: probeOutcome.info.viewerUsername ?? latest.viewerUsername,
              viewerDescription: probeOutcome.info.viewerDescription ?? latest.viewerDescription,
              lastError: null,
              lastCheckedAt: checkedAt,
            });
          }),
        );
      }
      return {
        ok: true,
        status: "connected",
        viewerUsername: probeOutcome.info.viewerUsername,
        viewerDescription: probeOutcome.info.viewerDescription,
        tokenExpiresAt: probeOutcome.info.tokenExpiresAt,
        tokenRemainingSeconds: probeOutcome.info.tokenRemainingSeconds,
        message: `Connected (${probeOutcome.info.verifiedEndpoint})`,
      };
    }

    const nextStatus = probeOutcome.err.authExpired
      ? ("auth_expired" as const)
      : ("error" as const);
    if (persistStatus) {
      yield* lock.withPermits(1)(
        Effect.gen(function* () {
          const latest = yield* readState();
          yield* writeState({
            ...latest,
            status: nextStatus,
            lastError: probeOutcome.err.detail,
            lastCheckedAt: checkedAt,
          });
        }),
      );
    }

    const nowMs = yield* Clock.currentTimeMillis;
    const expMs = cred.jwt?.expiresAtMs ?? null;
    return {
      ok: false,
      status: nextStatus,
      viewerUsername: cred.jwt?.username ?? null,
      viewerDescription: cred.jwt?.description ?? null,
      tokenExpiresAt: cred.jwt?.expiresAtIso ?? null,
      tokenRemainingSeconds:
        expMs !== null ? Math.max(0, Math.floor((expMs - nowMs) / 1000)) : null,
      message: probeOutcome.err.detail,
    };
  });

  const listReports = Effect.fn("FineCrmBiService.listReports")(function* (
    input: FineCrmBiReportCatalogInput,
  ): Effect.fn.Return<FineCrmBiReportCatalogResult, FineCrmBiServiceError> {
    const { auth } = yield* requireAuth();
    return yield* client
      .listReports({
        auth,
        ...(input.keyword ? { keyword: input.keyword } : {}),
        ...(input.parentId ? { parentId: input.parentId } : {}),
        ...(input.limit !== undefined ? { limit: input.limit } : {}),
      })
      .pipe(
        Effect.tapError((cause) => markAuthFailureIfNeeded(cause)),
        Effect.mapError((cause) => toOperationError("listReports", cause)),
      );
  });

  const listDatasets = Effect.fn("FineCrmBiService.listDatasets")(function* (
    input: FineCrmBiDatasetCatalogInput,
  ): Effect.fn.Return<FineCrmBiDatasetCatalogResult, FineCrmBiServiceError> {
    const { auth } = yield* requireAuth();
    return yield* client
      .listDatasets({
        auth,
        ...(input.keyword ? { keyword: input.keyword } : {}),
        ...(input.packId ? { packId: input.packId } : {}),
        ...(input.limit !== undefined ? { limit: input.limit } : {}),
      })
      .pipe(
        Effect.tapError((cause) => markAuthFailureIfNeeded(cause)),
        Effect.mapError((cause) => toOperationError("listDatasets", cause)),
      );
  });

  const inspectDashboard = Effect.fn("FineCrmBiService.inspectDashboard")(function* (
    input: FineCrmBiDashboardInspectInput,
  ): Effect.fn.Return<FineCrmBiDashboardInspectResult, FineCrmBiServiceError> {
    const { auth } = yield* requireAuth();
    return yield* client
      .inspectDashboard({
        auth,
        reportIdOrUrl: input.reportIdOrUrl,
      })
      .pipe(
        Effect.tapError((cause) => markAuthFailureIfNeeded(cause)),
        Effect.mapError((cause) => toOperationError("inspectDashboard", cause)),
      );
  });

  const previewDataset = Effect.fn("FineCrmBiService.previewDataset")(function* (
    input: FineCrmBiDatasetPreviewInput,
  ): Effect.fn.Return<FineCrmBiDatasetPreviewResult, FineCrmBiServiceError> {
    const { auth } = yield* requireAuth();
    return yield* client
      .previewDataset({
        auth,
        tableId: input.tableId,
        ...(input.packId ? { packId: input.packId } : {}),
        ...(input.limit !== undefined ? { limit: input.limit } : {}),
      })
      .pipe(
        Effect.tapError((cause) => markAuthFailureIfNeeded(cause)),
        Effect.mapError((cause) => toOperationError("previewDataset", cause)),
      );
  });

  const queryApi = Effect.fn("FineCrmBiService.queryApi")(function* (
    input: FineCrmBiApiQueryInput,
  ): Effect.fn.Return<FineCrmBiApiQueryResult, FineCrmBiServiceError> {
    const { auth } = yield* requireAuth();
    return yield* client
      .queryApi({
        auth,
        path: input.path,
        ...(input.method ? { method: input.method } : {}),
        ...(input.body !== undefined ? { body: input.body } : {}),
      })
      .pipe(
        Effect.tapError((cause) => markAuthFailureIfNeeded(cause)),
        Effect.mapError((cause) => toOperationError("queryApi", cause)),
      );
  });

  return FineCrmBiService.of({
    getOverview,
    updateConfig,
    probeConnection,
    listReports,
    listDatasets,
    inspectDashboard,
    previewDataset,
    queryApi,
  });
});

export const layer = Layer.effect(FineCrmBiService, makeFineCrmBiService(createFineCrmBiClient()));
