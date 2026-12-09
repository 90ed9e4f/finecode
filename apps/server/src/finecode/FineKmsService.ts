import {
  FineKmsConfigView,
  type FineKmsConfigUpdateInput,
  FineKmsConnectionStatus,
  FineKmsDailyDigest,
  type FineKmsMarkReadInput,
  type FineKmsOverviewInput,
  type FineKmsOverviewResult,
  type FineKmsProbeInput,
  type FineKmsProbeResult,
  type FineKmsScanNowInput,
  type FineKmsSearchUsersInput,
  type FineKmsSearchUsersResult,
  FineKmsWatchedUser,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import {
  createFineKmsClient,
  type FineKmsClient,
  FineKmsClientError,
  formatLocalDateKeyFromMillis,
  getYesterdayLocalDateKey,
  isScanDueAtMillis,
  isValidScanTime,
  normalizeKmsBaseUrl,
  parseLocalDateBounds,
} from "./FineKmsClient.ts";

const KMS_SECRET_KEY = "finecode.kms.pat";
const DEFAULT_SCAN_TIME = "09:30";
const MAX_STORED_DIGESTS = 14;
const POLLER_TICK_INTERVAL = Duration.seconds(60);
const AUTO_SCAN_RETRY_COOLDOWN_MS = 30 * 60_000;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export class FineKmsValidationError extends Schema.TaggedError<FineKmsValidationError>()(
  "FineKmsValidationError",
  {
    field: Schema.String,
    detail: Schema.String,
  },
) {}

export class FineKmsOperationError extends Schema.TaggedError<FineKmsOperationError>()(
  "FineKmsOperationError",
  {
    operation: Schema.String,
    detail: Schema.String,
  },
) {}

export type FineKmsServiceError = FineKmsValidationError | FineKmsOperationError;

const StoredKmsConfigSchema = Schema.Struct({
  baseUrl: Schema.String,
  enabled: Schema.Boolean,
  scanTime: Schema.String,
  includeComments: Schema.Boolean,
  status: FineKmsConnectionStatus,
  viewerUsername: Schema.NullOr(Schema.String),
  viewerDisplayName: Schema.NullOr(Schema.String),
  lastError: Schema.NullOr(Schema.String),
  lastCheckedAt: Schema.NullOr(Schema.String),
  watchedUsers: Schema.Array(FineKmsWatchedUser),
});
type StoredKmsConfig = typeof StoredKmsConfigSchema.Type;

const StoredKmsStateSchema = Schema.Struct({
  version: Schema.Literal(1),
  config: StoredKmsConfigSchema,
  digests: Schema.Array(FineKmsDailyDigest),
  lastAutoAttemptDateKey: Schema.NullOr(Schema.String),
  lastAutoAttemptAtMs: Schema.NullOr(Schema.Number),
});
type StoredKmsState = typeof StoredKmsStateSchema.Type;

const decodeStoredKmsState = Schema.decodeUnknownEffect(
  Schema.fromJsonString(StoredKmsStateSchema),
);
const encodeStoredKmsState = Schema.encodeEffect(Schema.fromJsonString(StoredKmsStateSchema));

const DEFAULT_CONFIG: StoredKmsConfig = {
  baseUrl: "",
  enabled: true,
  scanTime: DEFAULT_SCAN_TIME,
  includeComments: true,
  status: "unconfigured",
  viewerUsername: null,
  viewerDisplayName: null,
  lastError: null,
  lastCheckedAt: null,
  watchedUsers: [],
};

const EMPTY_STATE: StoredKmsState = {
  version: 1,
  config: DEFAULT_CONFIG,
  digests: [],
  lastAutoAttemptDateKey: null,
  lastAutoAttemptAtMs: null,
};

const isFineKmsClientError = Schema.is(FineKmsClientError);

function toOperationError(operation: string, cause: unknown): FineKmsOperationError {
  if (isFineKmsClientError(cause)) {
    return new FineKmsOperationError({ operation, detail: cause.detail });
  }
  const detail = cause instanceof Error ? cause.message : String(cause);
  return new FineKmsOperationError({ operation, detail });
}

function digestUsersSignature(users: ReadonlyArray<FineKmsDailyDigest["users"][number]>): string {
  return users
    .map(
      (u) =>
        `${u.username}:${u.changes.map((c) => `${c.id}@${c.lastEditedAt}#${c.editCount}`).join(",")}`,
    )
    .join("|");
}

function dedupeWatchedUsers(
  users: ReadonlyArray<FineKmsWatchedUser>,
): ReadonlyArray<FineKmsWatchedUser> {
  const seen = new Set<string>();
  const next: FineKmsWatchedUser[] = [];
  for (const user of users) {
    const username = user.username.trim();
    if (!username) continue;
    const key = username.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    next.push({
      username,
      userKey: user.userKey ? user.userKey.trim() || null : null,
      displayName: user.displayName.trim() || username,
    });
  }
  return next;
}

export class FineKmsService extends Context.Service<
  FineKmsService,
  {
    readonly getOverview: (
      input: FineKmsOverviewInput,
    ) => Effect.Effect<FineKmsOverviewResult, FineKmsServiceError>;
    readonly updateConfig: (
      input: FineKmsConfigUpdateInput,
    ) => Effect.Effect<FineKmsOverviewResult, FineKmsServiceError>;
    readonly probeConnection: (
      input: FineKmsProbeInput,
    ) => Effect.Effect<FineKmsProbeResult, FineKmsServiceError>;
    readonly searchUsers: (
      input: FineKmsSearchUsersInput,
    ) => Effect.Effect<FineKmsSearchUsersResult, FineKmsServiceError>;
    readonly scanNow: (
      input: FineKmsScanNowInput,
    ) => Effect.Effect<FineKmsOverviewResult, FineKmsServiceError>;
    readonly markRead: (
      input: FineKmsMarkReadInput,
    ) => Effect.Effect<FineKmsOverviewResult, FineKmsServiceError>;
    readonly runDueScanCycle: Effect.Effect<void>;
  }
>()("t3/finecode/FineKmsService") {}

export const makeFineKmsService = Effect.fn("makeFineKmsService")(function* (
  client: FineKmsClient,
) {
  const serverConfig = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const lock = yield* Semaphore.make(1);
  const scanningRef = yield* Ref.make(false);

  const finecodeDir = path.join(serverConfig.baseDir, "finecode");
  const stateFilePath = path.join(finecodeDir, "kms-state.json");

  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const readState = Effect.fn("FineKmsService.readState")(function* (): Effect.fn.Return<
    StoredKmsState,
    FineKmsOperationError
  > {
    const exists = yield* fs.exists(stateFilePath).pipe(Effect.orElseSucceed(() => false));
    if (!exists) return { ...EMPTY_STATE };
    const raw = yield* fs
      .readFileString(stateFilePath)
      .pipe(Effect.mapError((cause) => toOperationError("readState", cause)));
    return yield* decodeStoredKmsState(raw).pipe(Effect.orElseSucceed(() => ({ ...EMPTY_STATE })));
  });

  const writeState = Effect.fn("FineKmsService.writeState")(
    function* (next: StoredKmsState) {
      yield* fs.makeDirectory(finecodeDir, { recursive: true });
      const encoded = yield* encodeStoredKmsState(next);
      yield* fs.writeFileString(stateFilePath, encoded);
    },
    Effect.mapError((cause) => toOperationError("writeState", cause)),
  );

  const getToken = () =>
    secrets.get(KMS_SECRET_KEY).pipe(
      Effect.map(Option.map((bytes) => textDecoder.decode(bytes).trim())),
      Effect.map((opt) =>
        Option.isSome(opt) && opt.value.length > 0 ? opt : Option.none<string>(),
      ),
      Effect.mapError((cause) => toOperationError("readToken", cause)),
    );

  const setToken = (token: string) =>
    secrets
      .set(KMS_SECRET_KEY, textEncoder.encode(token.trim()))
      .pipe(Effect.mapError((cause) => toOperationError("writeToken", cause)));

  const removeToken = () =>
    secrets
      .remove(KMS_SECRET_KEY)
      .pipe(Effect.mapError((cause) => toOperationError("removeToken", cause)));

  const buildOverview = Effect.fn("FineKmsService.buildOverview")(function* (
    state: StoredKmsState,
  ): Effect.fn.Return<FineKmsOverviewResult, FineKmsOperationError> {
    const tokenOpt = yield* getToken();
    const hasToken = Option.isSome(tokenOpt);
    const scanning = yield* Ref.get(scanningRef);
    const nowMs = yield* Clock.currentTimeMillis;
    const todayDateKey = formatLocalDateKeyFromMillis(nowMs);
    const yesterdayDateKey = getYesterdayLocalDateKey(nowMs);
    const sortedDigests = [...state.digests].sort(
      (a, b) => b.scannedAt.localeCompare(a.scannedAt) || b.dateKey.localeCompare(a.dateKey),
    );
    const unreadCount = sortedDigests.filter((d) => d.isUnread && d.totalChanges > 0).length;

    const configView: FineKmsConfigView = {
      ...state.config,
      hasToken,
      status:
        !state.config.baseUrl.trim() || !hasToken
          ? "unconfigured"
          : state.config.status === "unconfigured"
            ? "unverified"
            : state.config.status,
    };

    return {
      config: configView,
      digests: sortedDigests,
      unreadCount,
      scanning,
      todayDateKey,
      yesterdayDateKey,
    };
  });

  const getOverview = Effect.fn("FineKmsService.getOverview")(function* (
    _input: FineKmsOverviewInput,
  ): Effect.fn.Return<FineKmsOverviewResult, FineKmsServiceError> {
    const state = yield* readState();
    return yield* buildOverview(state);
  });

  const updateConfig = Effect.fn("FineKmsService.updateConfig")(function* (
    input: FineKmsConfigUpdateInput,
  ): Effect.fn.Return<FineKmsOverviewResult, FineKmsServiceError> {
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const current = yield* readState();
        let nextBaseUrl = current.config.baseUrl;
        let credentialsChanged = false;

        if (input.baseUrl !== undefined) {
          const normalized = normalizeKmsBaseUrl(input.baseUrl);
          if (normalized !== nextBaseUrl) {
            nextBaseUrl = normalized;
            credentialsChanged = true;
          }
        }

        if (input.clearToken) {
          yield* removeToken();
          credentialsChanged = true;
        } else if (input.token !== undefined && input.token.trim().length > 0) {
          yield* setToken(input.token);
          credentialsChanged = true;
        }

        let nextScanTime = current.config.scanTime;
        if (input.scanTime !== undefined) {
          const candidate = input.scanTime.trim();
          if (!isValidScanTime(candidate)) {
            return yield* new FineKmsValidationError({
              field: "scanTime",
              detail: "Scan time must be in HH:mm (24-hour) format.",
            });
          }
          nextScanTime = candidate;
        }

        const nextWatchedUsers =
          input.watchedUsers !== undefined
            ? dedupeWatchedUsers(input.watchedUsers)
            : current.config.watchedUsers;

        const tokenOpt = yield* getToken();
        const hasCredentials = nextBaseUrl.length > 0 && Option.isSome(tokenOpt);

        const nextConfig: StoredKmsConfig = {
          ...current.config,
          baseUrl: nextBaseUrl,
          enabled: input.enabled ?? current.config.enabled,
          scanTime: nextScanTime,
          includeComments: input.includeComments ?? current.config.includeComments,
          watchedUsers: nextWatchedUsers,
          status: !hasCredentials
            ? "unconfigured"
            : credentialsChanged
              ? "unverified"
              : current.config.status,
          lastError: credentialsChanged ? null : current.config.lastError,
        };

        const nextState: StoredKmsState = {
          ...current,
          config: nextConfig,
        };
        yield* writeState(nextState);
        return yield* buildOverview(nextState);
      }),
    );
  });

  const probeConnection = Effect.fn("FineKmsService.probeConnection")(function* (
    input: FineKmsProbeInput,
  ): Effect.fn.Return<FineKmsProbeResult, FineKmsServiceError> {
    const state = yield* readState();
    const savedTokenOpt = yield* getToken();
    const baseUrl =
      input.baseUrl !== undefined && input.baseUrl.trim().length > 0
        ? normalizeKmsBaseUrl(input.baseUrl)
        : state.config.baseUrl;
    const token =
      input.token !== undefined && input.token.trim().length > 0
        ? input.token.trim()
        : Option.getOrElse(savedTokenOpt, () => "");

    if (!baseUrl) {
      return yield* new FineKmsValidationError({
        field: "baseUrl",
        detail: "Please enter the Confluence base URL first.",
      });
    }
    if (!token) {
      return yield* new FineKmsValidationError({
        field: "token",
        detail: "Please enter a Confluence Personal Access Token (PAT) first.",
      });
    }

    const checkedAt = yield* nowIso;
    const isTestingSavedCredentials =
      baseUrl === state.config.baseUrl &&
      (input.token === undefined || input.token.trim().length === 0);

    const probeResult = yield* client.probe({ baseUrl, token }).pipe(Effect.result);
    if (probeResult._tag === "Success") {
      const info = probeResult.success;
      if (isTestingSavedCredentials) {
        yield* lock.withPermits(1)(
          Effect.gen(function* () {
            const latest = yield* readState();
            yield* writeState({
              ...latest,
              config: {
                ...latest.config,
                status: "connected",
                viewerUsername: info.username,
                viewerDisplayName: info.displayName,
                lastError: null,
                lastCheckedAt: checkedAt,
              },
            });
          }),
        );
      }
      return {
        ok: true,
        status: "connected",
        viewerUsername: info.username,
        viewerDisplayName: info.displayName,
        message: null,
      };
    }

    const err = probeResult.failure;
    const status = err.authExpired ? "auth_expired" : "error";
    if (isTestingSavedCredentials) {
      yield* lock.withPermits(1)(
        Effect.gen(function* () {
          const latest = yield* readState();
          yield* writeState({
            ...latest,
            config: {
              ...latest.config,
              status,
              lastError: err.detail,
              lastCheckedAt: checkedAt,
            },
          });
        }),
      );
    }

    return {
      ok: false,
      status,
      viewerUsername: null,
      viewerDisplayName: null,
      message: err.detail,
    };
  });

  const searchUsers = Effect.fn("FineKmsService.searchUsers")(function* (
    input: FineKmsSearchUsersInput,
  ): Effect.fn.Return<FineKmsSearchUsersResult, FineKmsServiceError> {
    const state = yield* readState();
    const tokenOpt = yield* getToken();
    if (!state.config.baseUrl || Option.isNone(tokenOpt)) {
      return yield* new FineKmsValidationError({
        field: "baseUrl",
        detail: "Please save the Confluence URL and PAT token before searching users.",
      });
    }
    const users = yield* client
      .searchUsers({ baseUrl: state.config.baseUrl, token: tokenOpt.value }, input.query)
      .pipe(Effect.mapError((err) => toOperationError("searchUsers", err)));
    return { users };
  });

  const executeScan = Effect.fn("FineKmsService.executeScan")(function* (input: {
    readonly dateKey: string;
    readonly endDateKey?: string | null;
    readonly toNow?: boolean;
    readonly isAuto: boolean;
  }): Effect.fn.Return<FineKmsOverviewResult, FineKmsServiceError> {
    if (!parseLocalDateBounds(input.dateKey)) {
      return yield* new FineKmsValidationError({
        field: "dateKey",
        detail: `Invalid date '${input.dateKey}'. Expected YYYY-MM-DD.`,
      });
    }
    const nowMs = yield* Clock.currentTimeMillis;
    const todayDateKey = formatLocalDateKeyFromMillis(nowMs);
    const resolvedEndDateKey = input.toNow
      ? todayDateKey
      : input.endDateKey && input.endDateKey.trim().length > 0
        ? input.endDateKey.trim()
        : null;
    if (resolvedEndDateKey && !parseLocalDateBounds(resolvedEndDateKey)) {
      return yield* new FineKmsValidationError({
        field: "endDateKey",
        detail: `Invalid end date '${resolvedEndDateKey}'. Expected YYYY-MM-DD.`,
      });
    }
    if (resolvedEndDateKey && resolvedEndDateKey < input.dateKey) {
      return yield* new FineKmsValidationError({
        field: "dateKey",
        detail: `Start date '${input.dateKey}' cannot be later than '${resolvedEndDateKey}'.`,
      });
    }

    const state = yield* readState();
    const tokenOpt = yield* getToken();
    if (!state.config.baseUrl || Option.isNone(tokenOpt)) {
      return yield* new FineKmsValidationError({
        field: "baseUrl",
        detail: "Confluence URL and PAT token must be configured before scanning.",
      });
    }
    if (state.config.watchedUsers.length === 0) {
      return yield* new FineKmsValidationError({
        field: "watchedUsers",
        detail: "Add at least one watched Confluence user before scanning.",
      });
    }

    yield* Ref.set(scanningRef, true);
    const scannedAt = yield* nowIso;

    const result = yield* client
      .scanChangesForDate({
        auth: { baseUrl: state.config.baseUrl, token: tokenOpt.value },
        watchedUsers: state.config.watchedUsers,
        dateKey: input.dateKey,
        endDateKey: resolvedEndDateKey,
        upperBoundMs: input.toNow ? nowMs : null,
        includeComments: state.config.includeComments,
      })
      .pipe(Effect.ensuring(Ref.set(scanningRef, false)), Effect.result);

    const sameDigestSlot = (d: FineKmsDailyDigest, dateKey: string, endKey: string | null) =>
      d.dateKey === dateKey && (d.endDateKey ?? null) === endKey;

    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const latest = yield* readState();
        if (result._tag === "Failure") {
          const err = result.failure;
          const nextStatus = err.authExpired ? "auth_expired" : "error";
          const nextState: StoredKmsState = {
            ...latest,
            config: {
              ...latest.config,
              status: nextStatus,
              lastError: err.detail,
              lastCheckedAt: scannedAt,
            },
            lastAutoAttemptDateKey: input.isAuto ? input.dateKey : latest.lastAutoAttemptDateKey,
            lastAutoAttemptAtMs: input.isAuto ? nowMs : latest.lastAutoAttemptAtMs,
          };
          yield* writeState(nextState);
          if (!input.isAuto) {
            return yield* toOperationError("scanNow", err);
          }
          return yield* buildOverview(nextState);
        }

        const scan = result.success;
        const existingDigest = latest.digests.find((d) =>
          sameDigestSlot(d, scan.dateKey, scan.endDateKey),
        );
        const digestChanged =
          !existingDigest ||
          existingDigest.totalChanges !== scan.totalChanges ||
          digestUsersSignature(existingDigest.users) !== digestUsersSignature(scan.users);

        const nextDigest: FineKmsDailyDigest = {
          dateKey: scan.dateKey,
          ...(scan.endDateKey ? { endDateKey: scan.endDateKey } : {}),
          scannedAt,
          totalChanges: scan.totalChanges,
          pageCreatedCount: scan.pageCreatedCount,
          pageUpdatedCount: scan.pageUpdatedCount,
          commentCount: scan.commentCount,
          // Manual scan marks as read if user is actively looking; auto scan marks unread when there are changes.
          isUnread: input.isAuto
            ? scan.totalChanges > 0 && (digestChanged || (existingDigest?.isUnread ?? false))
            : false,
          users: [...scan.users],
          error: null,
        };

        const remaining = latest.digests.filter(
          (d) => !sameDigestSlot(d, scan.dateKey, scan.endDateKey),
        );
        const mergedDigests = [nextDigest, ...remaining]
          .sort(
            (a, b) => b.scannedAt.localeCompare(a.scannedAt) || b.dateKey.localeCompare(a.dateKey),
          )
          .slice(0, MAX_STORED_DIGESTS);

        const nextState: StoredKmsState = {
          ...latest,
          config: {
            ...latest.config,
            status: "connected",
            lastError: null,
            lastCheckedAt: scannedAt,
          },
          digests: mergedDigests,
          lastAutoAttemptDateKey: input.isAuto ? scan.dateKey : latest.lastAutoAttemptDateKey,
          lastAutoAttemptAtMs: input.isAuto ? nowMs : latest.lastAutoAttemptAtMs,
        };
        yield* writeState(nextState);
        return yield* buildOverview(nextState);
      }),
    );
  });

  const scanNow = Effect.fn("FineKmsService.scanNow")(function* (
    input: FineKmsScanNowInput,
  ): Effect.fn.Return<FineKmsOverviewResult, FineKmsServiceError> {
    const nowMs = yield* Clock.currentTimeMillis;
    const dateKey =
      input.dateKey && input.dateKey.trim().length > 0
        ? input.dateKey.trim()
        : getYesterdayLocalDateKey(nowMs);
    return yield* executeScan({
      dateKey,
      ...(input.endDateKey !== undefined ? { endDateKey: input.endDateKey } : {}),
      ...(input.toNow !== undefined ? { toNow: input.toNow } : {}),
      isAuto: false,
    });
  });

  const markRead = Effect.fn("FineKmsService.markRead")(function* (
    input: FineKmsMarkReadInput,
  ): Effect.fn.Return<FineKmsOverviewResult, FineKmsServiceError> {
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const current = yield* readState();
        const nextDigests = current.digests.map((digest) => {
          if (input.markAll) {
            return { ...digest, isUnread: false };
          }
          if (input.dateKey && digest.dateKey === input.dateKey.trim()) {
            return { ...digest, isUnread: false };
          }
          return digest;
        });
        const nextState: StoredKmsState = {
          ...current,
          digests: nextDigests,
        };
        yield* writeState(nextState);
        return yield* buildOverview(nextState);
      }),
    );
  });

  const runDueScanCycle: Effect.Effect<void> = Effect.gen(function* () {
    const alreadyScanning = yield* Ref.get(scanningRef);
    if (alreadyScanning) return;

    const state = yield* readState();
    if (!state.config.enabled || !state.config.baseUrl || state.config.watchedUsers.length === 0) {
      return;
    }

    const tokenOpt = yield* getToken();
    if (Option.isNone(tokenOpt)) return;

    const nowMs = yield* Clock.currentTimeMillis;
    if (!isScanDueAtMillis(nowMs, state.config.scanTime)) return;

    const yesterdayKey = getYesterdayLocalDateKey(nowMs);
    const alreadyScanned = state.digests.some(
      (digest) =>
        digest.dateKey === yesterdayKey &&
        (digest.endDateKey ?? null) === null &&
        digest.error === null,
    );
    if (alreadyScanned) return;

    if (
      state.lastAutoAttemptDateKey === yesterdayKey &&
      state.lastAutoAttemptAtMs !== null &&
      nowMs - state.lastAutoAttemptAtMs < AUTO_SCAN_RETRY_COOLDOWN_MS
    ) {
      return;
    }

    yield* executeScan({ dateKey: yesterdayKey, isAuto: true });
  }).pipe(Effect.ignore);

  return {
    getOverview,
    updateConfig,
    probeConnection,
    searchUsers,
    scanNow,
    markRead,
    runDueScanCycle,
  };
});

export const startFineKmsPoller = FineKmsService.pipe(
  Effect.flatMap((service) =>
    Effect.forkScoped(
      Effect.repeat(service.runDueScanCycle, Schedule.spaced(POLLER_TICK_INTERVAL)).pipe(
        Effect.delay(Duration.seconds(15)),
      ),
    ),
  ),
);

export const layer = Layer.effect(FineKmsService, makeFineKmsService(createFineKmsClient()));
