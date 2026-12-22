import {
  SpeechSynthesisProvider,
  SpeechSynthesisRequest,
  SpeechSynthesisCatalog,
  SpeechSynthesisError,
  SpeechSynthesisModelRequest,
  SpeechSynthesisPrepareRequest,
  SpeechSynthesisStream,
  SpeechMath,
  SpeechMathRequest,
  SpeechSynthesisTimings,
  SpeechSynthesisTimingsRequest,
} from "./readAloud.ts";
import { BrowserLinkTarget } from "./settings.ts";
import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiMiddleware from "effect/http-api/HttpApiMiddleware";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as HttpServerRespondable from "effect/http/HttpServerRespondable";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import {
  AuthAccessTokenResult,
  AuthBrowserSessionRequest,
  AuthBrowserSessionResult,
  AuthCreatePairingCredentialInput,
  AuthMcpApprovalDecisionRequest,
  AuthMcpApprovalDetails,
  AuthMcpApprovalError,
  AuthMcpApprovalRedirect,
  AuthMcpAuthorizationRequest,
  AuthMcpAuthorizationServerMetadata,
  AuthMcpClientRegistration,
  AuthMcpProtectedResourceMetadata,
  AuthMcpRegisteredClient,
  AuthMcpRegistrationError,
  AuthMcpTokenError,
  AuthMcpRevokeRequest,
  AuthMcpTokenRequest,
  AuthMcpTokenResult,
  AuthPairingCredentialResult,
  AuthRevokeClientSessionInput,
  AuthRevokePairingLinkInput,
  AuthApproveConnectDeviceInput,
  AuthApproveConnectDeviceResult,
  AuthRevokeConnectDeviceInput,
  AuthRevokeConnectDeviceResult,
  AuthEnvironmentScope,
  AuthTokenExchangeRequest,
  AuthSessionState,
  AuthWebSocketTicketParams,
  AuthWebSocketTicketResult,
  ServerAuthSessionMethod,
} from "./auth.ts";
import {
  ExecutionEnvironmentDescriptor,
  ORCHESTRATION_PROTOCOL_HEADER,
  ORCHESTRATION_PROTOCOL_VERSION_TEXT,
} from "./environment.ts";
import {
  DpopFailureReason,
  AuthSessionId,
  ForwardCompatibleOptional,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import {
  CloudSpeechApiKey,
  CloudSpeechError,
  CloudSpeechKeys,
  CloudSpeechModelId,
  CloudSpeechModels,
  CloudSpeechProvider,
  OpenRouterSignIn,
  OpenRouterSignInCode,
  OpenRouterSignInError,
  OpenRouterSignInRequest,
  OpenRouterSignInStatus,
  OpenRouterSignInStatusRequest,
  EnvironmentSpeechAccelerationRequest,
  EnvironmentSpeechModelLinkRequest,
  EnvironmentSpeechModelRequest,
  EnvironmentSpeechModelDownload,
  EnvironmentSpeechModels,
  EnvironmentSpeechModelUnloadTimeoutRequest,
  EnvironmentSpeechPostProcessingRequest,
  EnvironmentSpeechPostProcessingResult,
  EnvironmentSpeechStatus,
  EnvironmentSpeechTranscriptionResult,
} from "./speech.ts";
import { PeerLinkClientPairingCredential, PeerLinkClientPairingRequest } from "./peerLink.ts";
import { SecretReference } from "./secretReference.ts";
import {
  OrchestrationV2ShellHttpSnapshot,
  OrchestrationV2ShellResumable,
  OrchestrationV2ThreadBoundedSnapshot,
  OrchestrationV2ThreadDetailSnapshot,
  OrchestrationV2ThreadHistoryPage,
  OrchestrationV2ThreadTranscript,
} from "./orchestrationV2.ts";
import { Project, ProjectMutation, ProjectSnapshot } from "./project.ts";
import {
  FineCrmBiApiQueryInput,
  FineCrmBiApiQueryResult,
  FineCrmBiConfigUpdateInput,
  FineCrmBiDashboardInspectInput,
  FineCrmBiDashboardInspectResult,
  FineCrmBiDatasetCatalogInput,
  FineCrmBiDatasetCatalogResult,
  FineCrmBiDatasetPreviewInput,
  FineCrmBiDatasetPreviewResult,
  FineCrmBiOverviewInput,
  FineCrmBiOverviewResult,
  FineCrmBiProbeInput,
  FineCrmBiProbeResult,
  FineCrmBiReportCatalogInput,
  FineCrmBiReportCatalogResult,
  FinePrReviewAccountUpsertInput,
  FinePrReviewInspectInput,
  FinePrReviewInspectResult,
  FinePrReviewReplyInput,
  FinePrReviewReplyResult,
  FinePrReviewSeedInput,
  FinePrReviewStatusInput,
  FinePrReviewStatusResult,
  FinePrReviewWatchRuleUpsertInput,
  FineDailyWorkflowDetailInput,
  FineDailyWorkflowDetailResult,
  FineDailyWorkflowListInput,
  FineDailyWorkflowListResult,
  FineHarnessStatus,
  FineHarnessSyncInput,
  FineHostLogsInput,
  FineHostLogsResult,
  FineDockerStackActionInput,
  FineDockerStackActionResult,
  FineDockerStackStatusInput,
  FineDockerStackStatusResult,
  FineDockerUpgradeDoraInput,
  FineDockerUpgradeDoraResult,
  FineDockerUpgradeJarsInput,
  FineDockerUpgradeJarsResult,
  FineHostEnvironmentDeleteInput,
  FineHostEnvironmentListResult,
  FineHostEnvironmentSetDefaultInput,
  FineHostEnvironmentUpsertInput,
  FineHostParseComposeInput,
  FineHostParseComposeResult,
  FineHostProbeInput,
  FineHostProbeResult,
  FineHostProfile,
  FineHostProfileUpdateInput,
  FineHostThreadSelectInput,
  FineJiraAccount,
  FineJiraAccountIdInput,
  FineJiraAccountUpsertInput,
  FineJiraActionOk,
  FineJiraAddCommentInput,
  FineJiraAddWorklogInput,
  FineJiraAddWorklogResult,
  FineJiraAssignInput,
  FineJiraAssignableUsersInput,
  FineJiraAssignableUsersResult,
  FineJiraAttachmentDataInput,
  FineJiraAttachmentDataResult,
  FineJiraBugRound,
  FineJiraCreateIssueInput,
  FineJiraCreateIssueResult,
  FineJiraCreateMetaInput,
  FineJiraCreateMetaResult,
  FineJiraDeleteFeatureProfileInput,
  FineJiraListWorklogsInput,
  FineJiraListWorklogsResult,
  FineJiraProjectFeatureProfile,
  FineJiraRunWorklogInput,
  FineJiraRunWorklogResult,
  FineJiraStartRoundInput,
  FineJiraUpdateRoundInput,
  FineJiraUpdateWorklogConfigInput,
  FineJiraUploadAttachmentsInput,
  FineJiraUploadAttachmentsResult,
  FineJiraUpsertFeatureProfileInput,
  FineJiraWorklogStatus,
  FineJiraFavouriteFiltersResult,
  FineJiraIssueDetail,
  FineJiraIssueDetailInput,
  FineJiraLinkThreadInput,
  FineJiraUnbindThreadInput,
  FineJiraMarkReadInput,
  FineJiraOverviewInput,
  FineJiraOverviewResult,
  FineJiraPollNowInput,
  FineJiraProjectRule,
  FineJiraRuleIdInput,
  FineJiraRuleUpsertInput,
  FineJiraTestJqlInput,
  FineJiraTestJqlResult,
  FineJiraTransitionInput,
  FineKmsConfigUpdateInput,
  FineKmsMarkReadInput,
  FineKmsOverviewInput,
  FineKmsOverviewResult,
  FineKmsProbeInput,
  FineKmsProbeResult,
  FineKmsScanNowInput,
  FineKmsSearchUsersInput,
  FineKmsSearchUsersResult,
  FineKnowledgeSearchInput,
  FineKnowledgeSearchResult,
  FinePluginBootstrapInput,
  FinePluginBootstrapResult,
  FinePluginDeployInput,
  FinePluginDeployResult,
  FinePluginScaffoldInput,
  FinePluginScaffoldResult,
  FinePluginVerifyBuildInput,
  FinePluginVerifyBuildResult,
  FineProjectBuildConfigResult,
  FineProjectBuildConfigUpdateInput,
  FineProjectStatusInput,
  FineProjectStatusResult,
  FineSelfIterationApproveInput,
  FineSelfIterationApproveResult,
  FineSelfIterationConfigUpdateInput,
  FineSelfIterationMarkReadInput,
  FineSelfIterationOverviewInput,
  FineSelfIterationOverviewResult,
  FineSelfIterationProposalDeleteInput,
  FineSelfIterationProposalStatusUpdateInput,
  FineSelfIterationScanInput,
  FineSelfIterationScanResult,
  FineSkillAdoptInput,
  FineSkillAdoptResult,
  FineSkillDeleteInput,
  FineSkillDetailInput,
  FineSkillDetailResult,
  FineSkillDoctorFixInput,
  FineSkillDoctorFixResult,
  FineSkillMetadataUpdateInput,
  FineSkillToggleTargetInput,
  FineSkillUpdateFromSourceInput,
  FineSkillUpdateFromSourceResult,
  FineSkillsCategoriesUpdateInput,
  FineSkillsConfigUpdateInput,
  FineSkillsOverviewInput,
  FineSkillsOverviewResult,
  FineSkillsTargetDeleteInput,
  FineSkillsTargetUpsertInput,
  FineToolchainDoctorResult,
} from "./finecode.ts";
import {
  PullRequestDiffInput,
  PullRequestDiffResult,
  PullRequestOperationError,
  PullRequestUnavailableError,
} from "./pullRequest.ts";
import {
  RelayCloudEnvironmentHealthRequest,
  RelayCloudMintCredentialRequest,
  RelayEnvironmentConfigRequest,
  RelayEnvironmentHealthResponse,
  RelayEnvironmentLinkProof,
  RelayEnvironmentMintResponse,
  RelayLinkProofRequest,
} from "./relay.ts";

const OptionalBearerHeaders = Schema.Struct({
  authorization: Schema.optionalKey(Schema.String),
  dpop: Schema.optionalKey(Schema.String),
});

const OrchestrationProtocolHeaders = Schema.Struct({
  authorization: Schema.optionalKey(Schema.String),
  dpop: Schema.optionalKey(Schema.String),
  [ORCHESTRATION_PROTOCOL_HEADER]: Schema.Literal(ORCHESTRATION_PROTOCOL_VERSION_TEXT),
});

const OptionalDpopProofHeaders = Schema.Struct({
  dpop: Schema.optionalKey(Schema.String),
});

export const EnvironmentRequestInvalidReason = Schema.Literals([
  "invalid_scope",
  "scope_not_granted",
  "invalid_command",
  "project_not_empty",
  "invalid_history_cursor",
  "thread_transcript_too_large",
  "invalid_audio",
  "speech_unavailable",
  "speech_busy",
  "session_key_required",
]);
export type EnvironmentRequestInvalidReason = typeof EnvironmentRequestInvalidReason.Type;

export const EnvironmentAuthInvalidReason = Schema.Literals([
  "missing_credential",
  "invalid_credential",
]);
export type EnvironmentAuthInvalidReason = typeof EnvironmentAuthInvalidReason.Type;

/**
 * Why `invalid_credential` failed when the server verified enough to name the cause
 * without acting as an oracle for unverified inputs. Carried alongside
 * `reason: "invalid_credential"` so older clients still decode 401 responses.
 */
export const EnvironmentAuthCredentialFailureReason = Schema.Literals([
  "session_expired",
  "session_revoked",
]);
export type EnvironmentAuthCredentialFailureReason =
  typeof EnvironmentAuthCredentialFailureReason.Type;

export const EnvironmentOperationForbiddenReason = Schema.Literals([
  "current_session_revoke_not_allowed",
]);
export type EnvironmentOperationForbiddenReason = typeof EnvironmentOperationForbiddenReason.Type;

export const EnvironmentInternalErrorReason = Schema.Literals([
  "bootstrap_validation_failed",
  "browser_session_issuance_failed",
  "browser_session_cookie_failed",
  "access_token_issuance_failed",
  "websocket_ticket_issuance_failed",
  "pairing_credential_issuance_failed",
  "pairing_links_load_failed",
  "pairing_link_revoke_failed",
  "client_sessions_load_failed",
  "client_session_revoke_failed",
  "connect_device_approve_failed",
  "connect_device_revoke_failed",
  "project_snapshot_failed",
  "project_mutation_failed",
  "orchestration_snapshot_failed",
  "orchestration_thread_snapshot_failed",
  "orchestration_thread_bounded_snapshot_failed",
  "orchestration_thread_history_failed",
  "preview_open_failed",
  "internal_error",
]);
export type EnvironmentInternalErrorReason = typeof EnvironmentInternalErrorReason.Type;

export class EnvironmentRequestInvalidError extends Schema.TaggedError<EnvironmentRequestInvalidError>()(
  "EnvironmentRequestInvalidError",
  {
    code: Schema.Literal("invalid_request"),
    reason: EnvironmentRequestInvalidReason,
    traceId: TrimmedNonEmptyString,
  },
  { httpApiStatus: 400 },
) {
  [HttpServerRespondable.symbol]() {
    return HttpServerResponse.schemaJson(EnvironmentRequestInvalidError)(this, { status: 400 });
  }

  override get message(): string {
    return `The environment rejected the request (${this.reason}).`;
  }
}

export class EnvironmentAuthInvalidError extends Schema.TaggedError<EnvironmentAuthInvalidError>()(
  "EnvironmentAuthInvalidError",
  {
    code: Schema.Literal("auth_invalid"),
    reason: EnvironmentAuthInvalidReason,
    credentialFailureReason: ForwardCompatibleOptional(EnvironmentAuthCredentialFailureReason),
    dpopFailureReason: Schema.optionalKey(DpopFailureReason),
    traceId: TrimmedNonEmptyString,
  },
  { httpApiStatus: 401 },
) {
  [HttpServerRespondable.symbol]() {
    return HttpServerResponse.schemaJson(EnvironmentAuthInvalidError)(this, { status: 401 });
  }

  override get message(): string {
    return `The environment rejected this client's credentials (${this.credentialFailureReason ?? this.reason}).`;
  }
}

export class EnvironmentScopeRequiredError extends Schema.TaggedError<EnvironmentScopeRequiredError>()(
  "EnvironmentScopeRequiredError",
  {
    code: Schema.Literal("insufficient_scope"),
    requiredScope: AuthEnvironmentScope,
    requiredPermission: Schema.optionalKey(Schema.String),
    traceId: TrimmedNonEmptyString,
  },
  { httpApiStatus: 403 },
) {
  [HttpServerRespondable.symbol]() {
    return HttpServerResponse.schemaJson(EnvironmentScopeRequiredError)(this, { status: 403 });
  }

  override get message(): string {
    return `This request needs the ${this.requiredPermission ?? this.requiredScope} scope, which this client does not have.`;
  }
}

/** The host requires approval for this T3 Connect device and nobody has given it yet. */
export class EnvironmentConnectApprovalPendingError extends Schema.TaggedError<EnvironmentConnectApprovalPendingError>()(
  "EnvironmentConnectApprovalPendingError",
  {
    code: Schema.Literal("connect_approval_pending"),
    traceId: TrimmedNonEmptyString,
  },
  { httpApiStatus: 403 },
) {
  [HttpServerRespondable.symbol]() {
    return HttpServerResponse.schemaJson(EnvironmentConnectApprovalPendingError)(this, {
      status: 403,
    });
  }

  override get message(): string {
    return "This device is waiting for approval on the host.";
  }
}

export class EnvironmentOperationForbiddenError extends Schema.TaggedError<EnvironmentOperationForbiddenError>()(
  "EnvironmentOperationForbiddenError",
  {
    code: Schema.Literal("operation_forbidden"),
    reason: EnvironmentOperationForbiddenReason,
    traceId: TrimmedNonEmptyString,
  },
  { httpApiStatus: 403 },
) {
  [HttpServerRespondable.symbol]() {
    return HttpServerResponse.schemaJson(EnvironmentOperationForbiddenError)(this, { status: 403 });
  }

  override get message(): string {
    return `The environment refused this operation (${this.reason}).`;
  }
}

export class EnvironmentInternalError extends Schema.TaggedError<EnvironmentInternalError>()(
  "EnvironmentInternalError",
  {
    code: Schema.Literal("internal_error"),
    reason: EnvironmentInternalErrorReason,
    /** A reason safe to show the user, when the failure has one. */
    detail: Schema.optionalKey(Schema.String),
    traceId: TrimmedNonEmptyString,
  },
  { httpApiStatus: 500 },
) {
  [HttpServerRespondable.symbol]() {
    return HttpServerResponse.schemaJson(EnvironmentInternalError)(this, { status: 500 });
  }

  override get message(): string {
    return this.detail?.trim() || `The environment failed to answer this request (${this.reason}).`;
  }
}

export const EnvironmentResourceNotFoundReason = Schema.Literals(["thread_not_found"]);
export type EnvironmentResourceNotFoundReason = typeof EnvironmentResourceNotFoundReason.Type;

export class EnvironmentResourceNotFoundError extends Schema.TaggedError<EnvironmentResourceNotFoundError>()(
  "EnvironmentResourceNotFoundError",
  {
    code: Schema.Literal("not_found"),
    reason: EnvironmentResourceNotFoundReason,
    traceId: TrimmedNonEmptyString,
  },
  { httpApiStatus: 404 },
) {
  [HttpServerRespondable.symbol]() {
    return HttpServerResponse.schemaJson(EnvironmentResourceNotFoundError)(this, { status: 404 });
  }

  override get message(): string {
    return `The environment could not find what this request named (${this.reason}).`;
  }
}

export const EnvironmentHttpCommonError = Schema.Union([
  EnvironmentRequestInvalidError,
  EnvironmentAuthInvalidError,
  EnvironmentScopeRequiredError,
  EnvironmentOperationForbiddenError,
  EnvironmentResourceNotFoundError,
  EnvironmentInternalError,
  EnvironmentConnectApprovalPendingError,
]);
export type EnvironmentHttpCommonError = typeof EnvironmentHttpCommonError.Type;

const EnvironmentAuthenticationErrors = [
  EnvironmentAuthInvalidError,
  EnvironmentInternalError,
] as const;

export class EnvironmentHttpBadRequestError extends Schema.TaggedError<EnvironmentHttpBadRequestError>()(
  "EnvironmentHttpBadRequestError",
  {
    message: Schema.String,
  },
  { httpApiStatus: 400 },
) {
  [HttpServerRespondable.symbol]() {
    return HttpServerResponse.schemaJson(EnvironmentHttpBadRequestError)(this, { status: 400 });
  }
}

export class EnvironmentHttpUnauthorizedError extends Schema.TaggedError<EnvironmentHttpUnauthorizedError>()(
  "EnvironmentHttpUnauthorizedError",
  {
    message: Schema.String,
  },
  { httpApiStatus: 401 },
) {
  [HttpServerRespondable.symbol]() {
    return HttpServerResponse.schemaJson(EnvironmentHttpUnauthorizedError)(this, { status: 401 });
  }
}

export class EnvironmentHttpForbiddenError extends Schema.TaggedError<EnvironmentHttpForbiddenError>()(
  "EnvironmentHttpForbiddenError",
  {
    message: Schema.String,
  },
  { httpApiStatus: 403 },
) {
  [HttpServerRespondable.symbol]() {
    return HttpServerResponse.schemaJson(EnvironmentHttpForbiddenError)(this, { status: 403 });
  }
}

export class EnvironmentHttpInternalServerError extends Schema.TaggedError<EnvironmentHttpInternalServerError>()(
  "EnvironmentHttpInternalServerError",
  {
    message: Schema.String,
  },
  { httpApiStatus: 500 },
) {
  [HttpServerRespondable.symbol]() {
    return HttpServerResponse.schemaJson(EnvironmentHttpInternalServerError)(this, { status: 500 });
  }
}

export class EnvironmentHttpConflictError extends Schema.TaggedError<EnvironmentHttpConflictError>()(
  "EnvironmentHttpConflictError",
  {
    message: Schema.String,
  },
  { httpApiStatus: 409 },
) {
  [HttpServerRespondable.symbol]() {
    return HttpServerResponse.schemaJson(EnvironmentHttpConflictError)(this, { status: 409 });
  }
}

export class EnvironmentCloudEndpointUnavailableError extends Schema.TaggedError<EnvironmentCloudEndpointUnavailableError>()(
  "EnvironmentCloudEndpointUnavailableError",
  {
    message: Schema.String,
    endpointRuntimeStatus: Schema.Unknown,
  },
  { httpApiStatus: 503 },
) {
  [HttpServerRespondable.symbol]() {
    return HttpServerResponse.schemaJson(EnvironmentCloudEndpointUnavailableError)(this, {
      status: 503,
    });
  }
}
const EnvironmentSessionCreationErrors = [
  EnvironmentAuthInvalidError,
  EnvironmentInternalError,
] as const;
const EnvironmentTokenExchangeErrors = [
  EnvironmentRequestInvalidError,
  EnvironmentAuthInvalidError,
  EnvironmentConnectApprovalPendingError,
  EnvironmentInternalError,
] as const;
const EnvironmentScopedOperationErrors = [
  EnvironmentScopeRequiredError,
  EnvironmentInternalError,
] as const;
const EnvironmentPairingCredentialErrors = [
  EnvironmentRequestInvalidError,
  // The managed policy does not allow remote clients.
  EnvironmentHttpForbiddenError,
  ...EnvironmentScopedOperationErrors,
] as const;
const EnvironmentSessionRevokeErrors = [
  EnvironmentScopeRequiredError,
  EnvironmentOperationForbiddenError,
  EnvironmentInternalError,
] as const;
const EnvironmentProjectSnapshotErrors = [
  EnvironmentScopeRequiredError,
  EnvironmentInternalError,
] as const;
const EnvironmentOrchestrationSnapshotErrors = [
  EnvironmentScopeRequiredError,
  EnvironmentInternalError,
] as const;
const EnvironmentOrchestrationThreadSnapshotErrors = [
  EnvironmentScopeRequiredError,
  EnvironmentResourceNotFoundError,
  EnvironmentInternalError,
] as const;
const EnvironmentProjectMutationErrors = [
  EnvironmentRequestInvalidError,
  EnvironmentScopeRequiredError,
  EnvironmentInternalError,
] as const;

export interface EnvironmentSessionPrincipalShape {
  readonly sessionId: AuthSessionId;
  readonly subject: string;
  readonly method: ServerAuthSessionMethod;
  readonly scopes: ReadonlySet<AuthEnvironmentScope>;
  readonly proofKeyThumbprint?: string;
  readonly expiresAt?: DateTime.DateTime;
}

export class EnvironmentAuthenticatedPrincipal extends Context.Service<
  EnvironmentAuthenticatedPrincipal,
  EnvironmentSessionPrincipalShape
>()("@t3tools/contracts/environmentHttp/EnvironmentAuthenticatedPrincipal") {}

export class EnvironmentAuthenticatedAuth extends HttpApiMiddleware.Service<
  EnvironmentAuthenticatedAuth,
  { provides: EnvironmentAuthenticatedPrincipal }
>()("EnvironmentAuthenticatedAuth", {
  error: EnvironmentAuthenticationErrors,
}) {}

const EnvironmentHttpCloudErrors = [
  EnvironmentHttpBadRequestError,
  EnvironmentHttpUnauthorizedError,
  EnvironmentHttpForbiddenError,
  EnvironmentHttpConflictError,
  EnvironmentHttpInternalServerError,
  EnvironmentScopeRequiredError,
] as const;

export const EnvironmentCloudRelayConfigResult = Schema.Struct({
  ok: Schema.Boolean,
  endpointRuntimeStatus: Schema.Unknown,
});
export type EnvironmentCloudRelayConfigResult = typeof EnvironmentCloudRelayConfigResult.Type;

export const EnvironmentConnectReachabilityCause = Schema.Literals([
  "not_linked",
  "connector_not_running",
  "connector_not_ready",
  "edge_unreachable",
  "no_connector",
  "origin_unreachable",
  "dns_failed",
  "timeout",
  "unexpected_response",
]);
export type EnvironmentConnectReachabilityCause = typeof EnvironmentConnectReachabilityCause.Type;

/** Whether other devices can reach this environment through its T3 Connect tunnel. */
export const EnvironmentConnectReachability = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("reachable"),
    checkedAt: Schema.String,
    /** Null when cloudflared did not report a count. */
    readyConnections: Schema.NullOr(Schema.Int),
    protocol: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({
    status: Schema.Literal("unreachable"),
    checkedAt: Schema.String,
    cause: EnvironmentConnectReachabilityCause,
    reason: Schema.String,
    hint: Schema.NullOr(Schema.String),
    fix: Schema.String,
  }),
]);
export type EnvironmentConnectReachability = typeof EnvironmentConnectReachability.Type;

/** "Tunnel connected · 4 connections · QUIC" for a healthy check. */
export function formatConnectReachable(
  result: Extract<EnvironmentConnectReachability, { status: "reachable" }>,
): string {
  const count = result.readyConnections;
  return [
    "Tunnel connected",
    ...(count === null ? [] : [`${count} connection${count === 1 ? "" : "s"}`]),
    ...(result.protocol ? [result.protocol.toUpperCase()] : []),
  ].join(" · ");
}

/** Sections of docs/user/t3-connect-troubleshooting.md (GitHub heading anchors). */
const T3_CONNECT_TROUBLESHOOTING_SECTIONS = [
  "the-hosts-tunnel-is-offline",
  "port-7844-is-blocked-on-the-host",
  "the-tunnel-works-but-t3-code-does-not-answer",
  "the-t3-connect-address-does-not-resolve-or-answer",
  "this-device-cant-reach-t3-connect",
  "sign-in-account-or-link-problems",
  "the-clock-is-off",
  "the-host-runs-an-older-t3-code",
  "t3-connect-returned-an-error",
] as const;
export type T3ConnectTroubleshootingSection = (typeof T3_CONNECT_TROUBLESHOOTING_SECTIONS)[number];

/** Clients, the CLI, and server logs link here as "More info". */
export function t3ConnectTroubleshootingUrl(section: T3ConnectTroubleshootingSection): string {
  return `https://github.com/pingdotgg/t3code/blob/main/docs/user/t3-connect-troubleshooting.md#${section}`;
}

const REACHABILITY_SECTION = {
  not_linked: "sign-in-account-or-link-problems",
  connector_not_running: "the-hosts-tunnel-is-offline",
  connector_not_ready: "the-hosts-tunnel-is-offline",
  no_connector: "the-hosts-tunnel-is-offline",
  edge_unreachable: "port-7844-is-blocked-on-the-host",
  origin_unreachable: "the-tunnel-works-but-t3-code-does-not-answer",
  unexpected_response: "the-tunnel-works-but-t3-code-does-not-answer",
  dns_failed: "the-t3-connect-address-does-not-resolve-or-answer",
  timeout: "the-t3-connect-address-does-not-resolve-or-answer",
} satisfies Record<EnvironmentConnectReachabilityCause, T3ConnectTroubleshootingSection>;

export function connectReachabilityHelpUrl(cause: EnvironmentConnectReachabilityCause): string {
  return t3ConnectTroubleshootingUrl(REACHABILITY_SECTION[cause]);
}

export const EnvironmentCloudLinkStateResult = Schema.Struct({
  linked: Schema.Boolean,
  cloudUserId: Schema.NullOr(Schema.String),
  relayUrl: Schema.NullOr(Schema.String),
  relayIssuer: Schema.NullOr(Schema.String),
  managedTunnelActive: Schema.optional(Schema.Boolean),
  publishAgentActivity: Schema.Boolean,
  holdWebhooksWhileOffline: Schema.optional(Schema.Boolean),
  linkRevoked: Schema.optional(Schema.Boolean),
  /** The latest check the server ran on its own, absent until one finishes. */
  reachability: Schema.optional(EnvironmentConnectReachability),
  /** The tunnel's public hostname, once cloudflared has connected. Older servers omit it. */
  tunnelHostname: Schema.optional(Schema.String),
  /** Whether this is the desktop app's own session, which may link from where it is. */
  linkableHere: Schema.optional(Schema.Boolean),
});
export type EnvironmentCloudLinkStateResult = typeof EnvironmentCloudLinkStateResult.Type;

export const EnvironmentCloudPreferencesRequest = Schema.Struct({
  publishAgentActivity: Schema.Boolean,
  holdWebhooksWhileOffline: Schema.optional(Schema.Boolean),
});
export type EnvironmentCloudPreferencesRequest = typeof EnvironmentCloudPreferencesRequest.Type;

export const AuthPairingLinkRevokeResult = Schema.Struct({
  revoked: Schema.Boolean,
});
export type AuthPairingLinkRevokeResult = typeof AuthPairingLinkRevokeResult.Type;

export const AuthClientSessionRevokeResult = Schema.Struct({
  revoked: Schema.Boolean,
});
export type AuthClientSessionRevokeResult = typeof AuthClientSessionRevokeResult.Type;

export const AuthOtherClientSessionsRevokeResult = Schema.Struct({
  revokedCount: Schema.Number,
});
export type AuthOtherClientSessionsRevokeResult = typeof AuthOtherClientSessionsRevokeResult.Type;

class EnvironmentMetadataHttpApi extends HttpApiGroup.make("metadata").add(
  HttpApiEndpoint.get("descriptor", "/.well-known/t3/environment", {
    success: ExecutionEnvironmentDescriptor,
  }),
) {}

class EnvironmentAuthHttpApi extends HttpApiGroup.make("auth")
  .add(
    HttpApiEndpoint.get("session", "/api/auth/session", {
      headers: OptionalBearerHeaders,
      success: AuthSessionState,
      error: [EnvironmentInternalError],
    }),
  )
  .add(
    HttpApiEndpoint.post("browserSession", "/api/auth/browser-session", {
      payload: AuthBrowserSessionRequest,
      success: AuthBrowserSessionResult,
      error: EnvironmentSessionCreationErrors,
    }),
  )
  .add(
    HttpApiEndpoint.post("token", "/oauth/token", {
      headers: OptionalDpopProofHeaders,
      payload: AuthTokenExchangeRequest,
      success: AuthAccessTokenResult,
      error: EnvironmentTokenExchangeErrors,
    }),
  )
  .add(
    HttpApiEndpoint.post("webSocketTicket", "/api/auth/websocket-ticket", {
      headers: OptionalBearerHeaders,
      success: AuthWebSocketTicketResult,
      error: [EnvironmentInternalError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("webSocketTicketFor", "/api/auth/websocket-ticket/:use", {
      headers: OptionalBearerHeaders,
      params: AuthWebSocketTicketParams,
      success: AuthWebSocketTicketResult,
      error: [EnvironmentInternalError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("pairingCredential", "/api/auth/pairing-token", {
      headers: OptionalBearerHeaders,
      payload: AuthCreatePairingCredentialInput,
      success: AuthPairingCredentialResult,
      error: EnvironmentPairingCredentialErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("revokePairingLink", "/api/auth/pairing-links/revoke", {
      headers: OptionalBearerHeaders,
      payload: AuthRevokePairingLinkInput,
      success: AuthPairingLinkRevokeResult,
      error: EnvironmentScopedOperationErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("revokeClient", "/api/auth/clients/revoke", {
      headers: OptionalBearerHeaders,
      payload: AuthRevokeClientSessionInput,
      success: AuthClientSessionRevokeResult,
      error: EnvironmentSessionRevokeErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("approveConnectDevice", "/api/auth/connect-devices/approve", {
      headers: OptionalBearerHeaders,
      payload: AuthApproveConnectDeviceInput,
      success: AuthApproveConnectDeviceResult,
      error: EnvironmentScopedOperationErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("revokeConnectDevice", "/api/auth/connect-devices/revoke", {
      headers: OptionalBearerHeaders,
      payload: AuthRevokeConnectDeviceInput,
      success: AuthRevokeConnectDeviceResult,
      error: EnvironmentScopedOperationErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("revokeOtherClients", "/api/auth/clients/revoke-others", {
      headers: OptionalBearerHeaders,
      success: AuthOtherClientSessionsRevokeResult,
      error: EnvironmentScopedOperationErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  ) {}

class EnvironmentMcpOAuthHttpApi extends HttpApiGroup.make("mcpOAuth")
  .add(
    HttpApiEndpoint.get("protectedResource", "/.well-known/oauth-protected-resource", {
      success: AuthMcpProtectedResourceMetadata,
    }),
  )
  .add(
    HttpApiEndpoint.get("mcpProtectedResource", "/.well-known/oauth-protected-resource/mcp", {
      success: AuthMcpProtectedResourceMetadata,
    }),
  )
  .add(
    HttpApiEndpoint.get("authorizationServer", "/.well-known/oauth-authorization-server", {
      success: AuthMcpAuthorizationServerMetadata,
    }),
  )
  .add(
    HttpApiEndpoint.post("register", "/oauth/mcp/register", {
      payload: AuthMcpClientRegistration,
      success: AuthMcpRegisteredClient,
      error: AuthMcpRegistrationError,
    }),
  )
  .add(HttpApiEndpoint.get("authorize", "/oauth/mcp/authorize"))
  .add(
    HttpApiEndpoint.post("approval", "/oauth/mcp/approval", {
      // The hosted app sends the owner's T3 Connect credential; the environment's own page uses its cookie.
      headers: OptionalBearerHeaders,
      payload: AuthMcpAuthorizationRequest,
      success: [AuthMcpApprovalDetails, AuthMcpApprovalRedirect],
      error: AuthMcpApprovalError,
    }),
  )
  .add(
    HttpApiEndpoint.post("decision", "/oauth/mcp/decision", {
      // The hosted app sends the owner's T3 Connect credential; the environment's own page uses its cookie.
      headers: OptionalBearerHeaders,
      payload: AuthMcpApprovalDecisionRequest,
      success: AuthMcpApprovalRedirect,
      error: AuthMcpApprovalError,
    }),
  )
  .add(
    HttpApiEndpoint.post("token", "/oauth/mcp/token", {
      payload: AuthMcpTokenRequest,
      success: AuthMcpTokenResult,
      error: AuthMcpTokenError,
    }),
  )
  .add(
    HttpApiEndpoint.post("revoke", "/oauth/mcp/revoke", {
      payload: AuthMcpRevokeRequest,
      success: HttpApiSchema.Empty(200),
    }),
  ) {}

const EnvironmentOrchestrationThreadSnapshotParams = Schema.Struct({
  threadId: ThreadId,
});

export const EnvironmentOrchestrationShellSnapshotQuery = Schema.Struct({
  omitIdleSubagents: Schema.optionalKey(Schema.String),
  omitOlderSettled: Schema.optionalKey(Schema.String),
  /**
   * The cursor of rows the client holds, loaded with the same omissions. The server answers
   * `resumable` instead of a snapshot when the socket can replay from it.
   */
  resumeFrom: Schema.optionalKey(Schema.String),
  compactShell: Schema.optionalKey(Schema.String),
  compactIds: Schema.optionalKey(Schema.String),
});

export const EnvironmentOrchestrationThreadBoundedSnapshotQuery = Schema.Struct({
  /** "1" defers completed work items behind Worked-for anchors. */
  deferWork: Schema.optionalKey(Schema.String),
  /** "1" (with deferWork="1") also defers folded completed turn replies, older settled subagent items, and checkpoints. */
  deferTurns: Schema.optionalKey(Schema.String),
  compactTurnItems: Schema.optionalKey(Schema.String),
  dedupeBodies: Schema.optionalKey(Schema.String),
  compactIds: Schema.optionalKey(Schema.String),
  compactItemBodies: Schema.optionalKey(Schema.String),
  /** Omit off-window completed assistant messages from running turns. */
  pruneOffWindowMessages: Schema.optionalKey(Schema.String),
  /** "1" when the client draws history gaps; see `historyGapCursor`. */
  historyGap: Schema.optionalKey(Schema.String),
});

export const EnvironmentOrchestrationThreadHistoryQuery = Schema.Struct({
  cursor: TrimmedNonEmptyString,
  throughEntryId: Schema.optional(TrimmedNonEmptyString),
  /** "1" targets the first entry in the thread. */
  throughStart: Schema.optionalKey(Schema.Literal("1")),
  view: Schema.optional(Schema.Literals(["conversation", "activity", "work"])),
  /** "1" defers completed work items behind Worked-for anchors. */
  deferWork: Schema.optionalKey(Schema.String),
  /** "1" (with deferWork="1") also defers folded completed turn replies, older settled subagent items, and checkpoints. */
  deferTurns: Schema.optionalKey(Schema.String),
  /**
   * With a target: the client can hold a page that does not reach `cursor`, so a
   * target far back comes as the page around it, marked `detached`.
   */
  detach: Schema.optionalKey(Schema.String),
  dedupeBodies: Schema.optionalKey(Schema.String),
  compactIds: Schema.optionalKey(Schema.String),
  compactItemBodies: Schema.optionalKey(Schema.String),
});

const EnvironmentOrchestrationThreadHistoryErrors = [
  EnvironmentRequestInvalidError,
  EnvironmentScopeRequiredError,
  EnvironmentResourceNotFoundError,
  EnvironmentInternalError,
] as const;

class EnvironmentOrchestrationHttpApi extends HttpApiGroup.make("orchestration")
  .add(
    HttpApiEndpoint.get("shellSnapshot", "/api/orchestration/shell", {
      headers: OrchestrationProtocolHeaders,
      query: EnvironmentOrchestrationShellSnapshotQuery,
      success: [OrchestrationV2ShellHttpSnapshot, OrchestrationV2ShellResumable],
      error: EnvironmentOrchestrationSnapshotErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.get("threadSnapshot", "/api/orchestration/threads/:threadId", {
      headers: OrchestrationProtocolHeaders,
      params: EnvironmentOrchestrationThreadSnapshotParams,
      success: OrchestrationV2ThreadDetailSnapshot,
      error: EnvironmentOrchestrationThreadSnapshotErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.get("threadTranscript", "/api/orchestration/threads/:threadId/transcript", {
      headers: OrchestrationProtocolHeaders,
      params: EnvironmentOrchestrationThreadSnapshotParams,
      success: OrchestrationV2ThreadTranscript,
      error: [EnvironmentRequestInvalidError, ...EnvironmentOrchestrationThreadSnapshotErrors],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.get("threadBoundedSnapshot", "/api/orchestration/threads/:threadId/bounded", {
      headers: OrchestrationProtocolHeaders,
      params: EnvironmentOrchestrationThreadSnapshotParams,
      query: EnvironmentOrchestrationThreadBoundedSnapshotQuery,
      success: OrchestrationV2ThreadBoundedSnapshot,
      error: EnvironmentOrchestrationThreadSnapshotErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.get("threadHistoryPage", "/api/orchestration/threads/:threadId/history", {
      headers: OrchestrationProtocolHeaders,
      params: EnvironmentOrchestrationThreadSnapshotParams,
      query: EnvironmentOrchestrationThreadHistoryQuery,
      success: OrchestrationV2ThreadHistoryPage,
      error: EnvironmentOrchestrationThreadHistoryErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  ) {}

class EnvironmentProjectsHttpApi extends HttpApiGroup.make("projects")
  .add(
    HttpApiEndpoint.get("snapshot", "/api/projects", {
      headers: OptionalBearerHeaders,
      success: ProjectSnapshot,
      error: EnvironmentProjectSnapshotErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("mutate", "/api/projects/mutate", {
      headers: OptionalBearerHeaders,
      payload: ProjectMutation,
      success: Project,
      error: EnvironmentProjectMutationErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  ) {}

class EnvironmentPullRequestsHttpApi extends HttpApiGroup.make("pullRequests").add(
  HttpApiEndpoint.post("diff", "/api/pull-requests/diff", {
    headers: OptionalBearerHeaders,
    payload: PullRequestDiffInput,
    success: PullRequestDiffResult,
    error: [
      PullRequestUnavailableError,
      PullRequestOperationError,
      EnvironmentAuthInvalidError,
      EnvironmentScopeRequiredError,
      EnvironmentInternalError,
    ],
  }).middleware(EnvironmentAuthenticatedAuth),
) {}

/** A page the thread's browser can show: only http(s), never a scheme that launches an app. */
export const EnvironmentPreviewOpenUrl = TrimmedNonEmptyString.check(
  Schema.isMaxLength(2048),
  Schema.makeFilter((value) => {
    try {
      const { protocol } = new URL(value);
      return protocol === "http:" || protocol === "https:";
    } catch {
      return false;
    }
  }),
);

export const EnvironmentPreviewOpenRequest = Schema.Struct({
  threadId: ThreadId,
  url: EnvironmentPreviewOpenUrl,
});
export type EnvironmentPreviewOpenRequest = typeof EnvironmentPreviewOpenRequest.Type;

/** `"app"`: the page opened as a tab in the thread. `"system"`: no tab, so open it on the host. */
export const EnvironmentPreviewOpenResult = Schema.Struct({ target: BrowserLinkTarget });
export type EnvironmentPreviewOpenResult = typeof EnvironmentPreviewOpenResult.Type;

class EnvironmentPreviewHttpApi extends HttpApiGroup.make("preview").add(
  HttpApiEndpoint.post("open", "/api/preview/open", {
    headers: OptionalBearerHeaders,
    payload: EnvironmentPreviewOpenRequest,
    success: EnvironmentPreviewOpenResult,
    error: [EnvironmentScopeRequiredError, EnvironmentInternalError],
  }).middleware(EnvironmentAuthenticatedAuth),
) {}

export class EnvironmentVoiceBodyLimit extends HttpApiMiddleware.Service<EnvironmentVoiceBodyLimit>()(
  "EnvironmentVoiceBodyLimit",
  { error: EnvironmentRequestInvalidError },
) {}

export class EnvironmentVoiceHttpApi extends HttpApiGroup.make("voice")
  .add(
    HttpApiEndpoint.get("synthesisModels", "/api/voice/synthesis/:provider/models", {
      headers: OptionalBearerHeaders,
      params: Schema.Struct({ provider: SpeechSynthesisProvider }),
      success: SpeechSynthesisCatalog,
      error: [...EnvironmentScopedOperationErrors, SpeechSynthesisError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("startSynthesis", "/api/voice/synthesis/:provider/stream", {
      headers: OptionalBearerHeaders,
      params: Schema.Struct({ provider: SpeechSynthesisProvider }),
      payload: SpeechSynthesisRequest,
      success: SpeechSynthesisStream,
      error: [
        ...EnvironmentScopedOperationErrors,
        EnvironmentRequestInvalidError,
        SpeechSynthesisError,
      ],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    // A token that expired or never existed reads as finished with no words.
    HttpApiEndpoint.post("synthesisTimings", "/api/voice/synthesis/timings", {
      headers: OptionalBearerHeaders,
      payload: SpeechSynthesisTimingsRequest,
      success: SpeechSynthesisTimings,
      error: EnvironmentScopedOperationErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    // For clients that cannot run Speech Rule Engine, such as React Native.
    HttpApiEndpoint.post("speakMath", "/api/voice/synthesis/math", {
      headers: OptionalBearerHeaders,
      payload: SpeechMathRequest,
      success: SpeechMath,
      error: EnvironmentScopedOperationErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("prepareSynthesisModel", "/api/voice/synthesis/local/prepare", {
      headers: OptionalBearerHeaders,
      payload: SpeechSynthesisPrepareRequest,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("downloadSynthesisModel", "/api/voice/synthesis/local/models/download", {
      headers: OptionalBearerHeaders,
      payload: SpeechSynthesisModelRequest,
      success: SpeechSynthesisCatalog,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("cancelSynthesisModel", "/api/voice/synthesis/local/models/cancel", {
      headers: OptionalBearerHeaders,
      payload: SpeechSynthesisModelRequest,
      success: SpeechSynthesisCatalog,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("linkSynthesisModels", "/api/voice/synthesis/local/models/link", {
      headers: OptionalBearerHeaders,
      payload: EnvironmentSpeechModelLinkRequest,
      success: SpeechSynthesisCatalog,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("removeSynthesisModel", "/api/voice/synthesis/local/models/remove", {
      headers: OptionalBearerHeaders,
      payload: SpeechSynthesisModelRequest,
      success: SpeechSynthesisCatalog,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.get("cloudKeys", "/api/voice/cloud/keys", {
      headers: OptionalBearerHeaders,
      query: Schema.Struct({
        warm: Schema.optionalKey(CloudSpeechProvider),
      }),
      success: CloudSpeechKeys,
      error: EnvironmentScopedOperationErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("setCloudKey", "/api/voice/cloud/:provider/key", {
      headers: OptionalBearerHeaders,
      params: Schema.Struct({ provider: CloudSpeechProvider }),
      payload: Schema.Struct({
        key: Schema.NullOr(
          Schema.Union([Schema.RedactedFromValue(CloudSpeechApiKey), SecretReference]),
        ),
      }),
      success: HttpApiSchema.NoContent,
      error: EnvironmentScopedOperationErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("startOpenRouterSignIn", "/api/voice/cloud/openrouter/sign-in", {
      headers: OptionalBearerHeaders,
      payload: OpenRouterSignInRequest,
      success: OpenRouterSignIn,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("finishOpenRouterSignIn", "/api/voice/cloud/openrouter/sign-in/code", {
      headers: OptionalBearerHeaders,
      payload: OpenRouterSignInCode,
      success: HttpApiSchema.NoContent,
      error: [...EnvironmentScopedOperationErrors, OpenRouterSignInError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("openRouterSignInStatus", "/api/voice/cloud/openrouter/sign-in/status", {
      headers: OptionalBearerHeaders,
      payload: OpenRouterSignInStatusRequest,
      success: OpenRouterSignInStatus,
      error: EnvironmentScopedOperationErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  // OpenRouter's redirect carries no credential; the one-time state of a started sign-in is the proof.
  .add(HttpApiEndpoint.get("openRouterCallback", "/api/voice/cloud/openrouter/callback"))
  .add(
    // Public catalog; carries no credential and no audio.
    HttpApiEndpoint.get("cloudModels", "/api/voice/cloud/openrouter/models", {
      headers: OptionalBearerHeaders,
      success: CloudSpeechModels,
      error: [...EnvironmentScopedOperationErrors, CloudSpeechError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("transcribeCloud", "/api/voice/cloud/:provider/transcribe", {
      headers: OptionalBearerHeaders,
      params: Schema.Struct({ provider: CloudSpeechProvider }),
      query: Schema.Struct({ model: Schema.optionalKey(CloudSpeechModelId) }),
      payload: Schema.Uint8Array.pipe(HttpApiSchema.asUint8Array()),
      success: EnvironmentSpeechTranscriptionResult,
      error: [
        ...EnvironmentScopedOperationErrors,
        EnvironmentRequestInvalidError,
        CloudSpeechError,
      ],
    })
      .middleware(EnvironmentVoiceBodyLimit)
      .middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.get("status", "/api/voice/status", {
      headers: OptionalBearerHeaders,
      success: EnvironmentSpeechStatus,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("prepareModel", "/api/voice/models/prepare", {
      headers: OptionalBearerHeaders,
      success: Schema.Void,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("unloadModel", "/api/voice/models/unload", {
      headers: OptionalBearerHeaders,
      success: Schema.Void,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.get("models", "/api/voice/models", {
      headers: OptionalBearerHeaders,
      query: { benchmarks: Schema.optionalKey(Schema.Literal("1")) },
      success: EnvironmentSpeechModels,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("downloadModel", "/api/voice/models/download", {
      headers: OptionalBearerHeaders,
      payload: EnvironmentSpeechModelRequest,
      success: EnvironmentSpeechModelDownload,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("selectModel", "/api/voice/models/select", {
      headers: OptionalBearerHeaders,
      payload: EnvironmentSpeechModelRequest,
      success: EnvironmentSpeechModels,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("cancelModelDownload", "/api/voice/models/cancel", {
      headers: OptionalBearerHeaders,
      payload: EnvironmentSpeechModelRequest,
      success: EnvironmentSpeechModels,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("removeModel", "/api/voice/models/remove", {
      headers: OptionalBearerHeaders,
      payload: EnvironmentSpeechModelRequest,
      success: EnvironmentSpeechModels,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("linkModels", "/api/voice/models/link", {
      headers: OptionalBearerHeaders,
      payload: EnvironmentSpeechModelLinkRequest,
      success: EnvironmentSpeechModels,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("updateAcceleration", "/api/voice/acceleration", {
      headers: OptionalBearerHeaders,
      payload: EnvironmentSpeechAccelerationRequest,
      success: EnvironmentSpeechStatus,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("updateModelUnloadTimeout", "/api/voice/model-unload-timeout", {
      headers: OptionalBearerHeaders,
      payload: EnvironmentSpeechModelUnloadTimeoutRequest,
      success: EnvironmentSpeechStatus,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("transcribe", "/api/voice/transcribe", {
      headers: OptionalBearerHeaders,
      payload: Schema.Uint8Array.pipe(HttpApiSchema.asUint8Array()),
      success: EnvironmentSpeechTranscriptionResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    })
      .middleware(EnvironmentVoiceBodyLimit)
      .middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("postProcess", "/api/voice/post-process", {
      headers: OptionalBearerHeaders,
      payload: EnvironmentSpeechPostProcessingRequest,
      success: EnvironmentSpeechPostProcessingResult,
      error: EnvironmentScopedOperationErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  ) {}

class EnvironmentConnectHttpApi extends HttpApiGroup.make("connect")
  .add(
    HttpApiEndpoint.post("linkProof", "/api/connect/link-proof", {
      headers: OptionalBearerHeaders,
      payload: RelayLinkProofRequest,
      success: RelayEnvironmentLinkProof,
      error: EnvironmentHttpCloudErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("relayConfig", "/api/connect/relay-config", {
      headers: OptionalBearerHeaders,
      payload: RelayEnvironmentConfigRequest,
      success: EnvironmentCloudRelayConfigResult,
      error: [...EnvironmentHttpCloudErrors, EnvironmentCloudEndpointUnavailableError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.get("linkState", "/api/connect/link-state", {
      headers: OptionalBearerHeaders,
      success: EnvironmentCloudLinkStateResult,
      error: EnvironmentHttpCloudErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("checkReachability", "/api/connect/reachability", {
      headers: OptionalBearerHeaders,
      success: EnvironmentConnectReachability,
      error: EnvironmentHttpCloudErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("unlink", "/api/connect/unlink", {
      headers: OptionalBearerHeaders,
      success: EnvironmentCloudRelayConfigResult,
      error: EnvironmentHttpCloudErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("preferences", "/api/connect/preferences", {
      headers: OptionalBearerHeaders,
      payload: EnvironmentCloudPreferencesRequest,
      success: EnvironmentCloudLinkStateResult,
      error: EnvironmentHttpCloudErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("liveActivityPreference", "/api/connect/live-activity-preference", {
      headers: OptionalBearerHeaders,
      payload: Schema.Struct({ liveActivitiesEnabled: Schema.Boolean }),
      success: Schema.Struct({ ok: Schema.Boolean }),
      error: EnvironmentHttpCloudErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("health", "/api/t3-connect/health", {
      payload: RelayCloudEnvironmentHealthRequest,
      success: RelayEnvironmentHealthResponse,
      error: EnvironmentHttpCloudErrors,
    }),
  )
  .add(
    HttpApiEndpoint.post("t3MintCredential", "/api/t3-connect/mint-credential", {
      payload: RelayCloudMintCredentialRequest,
      success: RelayEnvironmentMintResponse,
      error: EnvironmentHttpCloudErrors,
    }),
  ) {}

/**
 * What a linking environment asks of this one over its link, outside `/mcp`. The handler accepts
 * only a peer link's own session, so no agent's tool list ever carries it.
 */
class EnvironmentPeerLinkHttpApi extends HttpApiGroup.make("peerLink").add(
  HttpApiEndpoint.post("clientPairing", "/api/peer-link/client-pairing", {
    headers: OptionalBearerHeaders,
    payload: PeerLinkClientPairingRequest,
    success: PeerLinkClientPairingCredential,
    error: [
      EnvironmentHttpUnauthorizedError,
      EnvironmentHttpForbiddenError,
      EnvironmentHttpInternalServerError,
    ],
  }),
) {}

// Path tokens and optional body signatures authenticate webhooks; read raw bytes to verify signatures.
const WebhookParams = Schema.Struct({
  hookId: TrimmedNonEmptyString,
  token: TrimmedNonEmptyString,
});
const WebhookAccepted = Schema.Struct({ deliveryId: TrimmedNonEmptyString }).pipe(
  HttpApiSchema.status(202),
);
const webhookEndpoint = {
  params: WebhookParams,
  success: WebhookAccepted,
} as const;
const WEBHOOK_PATH = "/api/hooks/:hookId/:token";

class EnvironmentWebhooksHttpApi extends HttpApiGroup.make("webhooks")
  .add(HttpApiEndpoint.post("webhookPost", WEBHOOK_PATH, webhookEndpoint))
  .add(HttpApiEndpoint.put("webhookPut", WEBHOOK_PATH, webhookEndpoint))
  .add(HttpApiEndpoint.patch("webhookPatch", WEBHOOK_PATH, webhookEndpoint))
  .add(HttpApiEndpoint.get("webhookGet", WEBHOOK_PATH, webhookEndpoint))
  .annotate(HttpApi.RedactedNames, { params: ["token"] }) {}

class EnvironmentFineCodeHttpApi extends HttpApiGroup.make("finecode")
  .add(
    HttpApiEndpoint.get("toolchainDoctor", "/api/finecode/toolchain", {
      headers: OptionalBearerHeaders,
      success: FineToolchainDoctorResult,
      error: EnvironmentScopedOperationErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("scaffoldPlugin", "/api/finecode/scaffold", {
      headers: OptionalBearerHeaders,
      payload: FinePluginScaffoldInput,
      success: FinePluginScaffoldResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("projectStatus", "/api/finecode/project-status", {
      headers: OptionalBearerHeaders,
      payload: FineProjectStatusInput,
      success: FineProjectStatusResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("updateProjectBuildConfig", "/api/finecode/project-build-config", {
      headers: OptionalBearerHeaders,
      payload: FineProjectBuildConfigUpdateInput,
      success: FineProjectBuildConfigResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("updateHostProfile", "/api/finecode/host-profile", {
      headers: OptionalBearerHeaders,
      payload: FineHostProfileUpdateInput,
      success: FineHostProfile,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("upsertHostEnvironment", "/api/finecode/host-environment/upsert", {
      headers: OptionalBearerHeaders,
      payload: FineHostEnvironmentUpsertInput,
      success: FineHostEnvironmentListResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("deleteHostEnvironment", "/api/finecode/host-environment/delete", {
      headers: OptionalBearerHeaders,
      payload: FineHostEnvironmentDeleteInput,
      success: FineHostEnvironmentListResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post(
      "setDefaultHostEnvironment",
      "/api/finecode/host-environment/set-default",
      {
        headers: OptionalBearerHeaders,
        payload: FineHostEnvironmentSetDefaultInput,
        success: FineHostEnvironmentListResult,
        error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
      },
    ).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post(
      "selectThreadHostEnvironment",
      "/api/finecode/host-environment/select-thread",
      {
        headers: OptionalBearerHeaders,
        payload: FineHostThreadSelectInput,
        success: FineHostEnvironmentListResult,
        error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
      },
    ).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("parseComposeFile", "/api/finecode/host-environment/parse-compose", {
      headers: OptionalBearerHeaders,
      payload: FineHostParseComposeInput,
      success: FineHostParseComposeResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("dockerStackStatus", "/api/finecode/docker/status", {
      headers: OptionalBearerHeaders,
      payload: FineDockerStackStatusInput,
      success: FineDockerStackStatusResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("dockerDeployStack", "/api/finecode/docker/deploy", {
      headers: OptionalBearerHeaders,
      payload: FineDockerStackActionInput,
      success: FineDockerStackActionResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("dockerStopStack", "/api/finecode/docker/stop", {
      headers: OptionalBearerHeaders,
      payload: FineDockerStackActionInput,
      success: FineDockerStackActionResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("dockerUpgradeJars", "/api/finecode/docker/upgrade-jars", {
      headers: OptionalBearerHeaders,
      payload: FineDockerUpgradeJarsInput,
      success: FineDockerUpgradeJarsResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("dockerUpgradeDora", "/api/finecode/docker/upgrade-dora", {
      headers: OptionalBearerHeaders,
      payload: FineDockerUpgradeDoraInput,
      success: FineDockerUpgradeDoraResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("probeHost", "/api/finecode/host-probe", {
      headers: OptionalBearerHeaders,
      payload: FineHostProbeInput,
      success: FineHostProbeResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("bootstrapProject", "/api/finecode/project-bootstrap", {
      headers: OptionalBearerHeaders,
      payload: FinePluginBootstrapInput,
      success: FinePluginBootstrapResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("verifyAndBuild", "/api/finecode/verify-build", {
      headers: OptionalBearerHeaders,
      payload: FinePluginVerifyBuildInput,
      success: FinePluginVerifyBuildResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("deployPlugin", "/api/finecode/deploy", {
      headers: OptionalBearerHeaders,
      payload: FinePluginDeployInput,
      success: FinePluginDeployResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("readHostLogs", "/api/finecode/host-logs", {
      headers: OptionalBearerHeaders,
      payload: FineHostLogsInput,
      success: FineHostLogsResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.get("harnessStatus", "/api/finecode/harness-status", {
      headers: OptionalBearerHeaders,
      success: FineHarnessStatus,
      error: EnvironmentScopedOperationErrors,
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("syncHarness", "/api/finecode/harness-sync", {
      headers: OptionalBearerHeaders,
      payload: FineHarnessSyncInput,
      success: FineHarnessStatus,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("searchKnowledge", "/api/finecode/knowledge-search", {
      headers: OptionalBearerHeaders,
      payload: FineKnowledgeSearchInput,
      success: FineKnowledgeSearchResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraOverview", "/api/finecode/jira/overview", {
      headers: OptionalBearerHeaders,
      payload: FineJiraOverviewInput,
      success: FineJiraOverviewResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraUpsertAccount", "/api/finecode/jira/account/upsert", {
      headers: OptionalBearerHeaders,
      payload: FineJiraAccountUpsertInput,
      success: FineJiraAccount,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraDeleteAccount", "/api/finecode/jira/account/delete", {
      headers: OptionalBearerHeaders,
      payload: FineJiraAccountIdInput,
      success: FineJiraActionOk,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraProbeAccount", "/api/finecode/jira/account/probe", {
      headers: OptionalBearerHeaders,
      payload: FineJiraAccountIdInput,
      success: FineJiraAccount,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraFavouriteFilters", "/api/finecode/jira/account/filters", {
      headers: OptionalBearerHeaders,
      payload: FineJiraAccountIdInput,
      success: FineJiraFavouriteFiltersResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraUpsertRule", "/api/finecode/jira/rule/upsert", {
      headers: OptionalBearerHeaders,
      payload: FineJiraRuleUpsertInput,
      success: FineJiraProjectRule,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraDeleteRule", "/api/finecode/jira/rule/delete", {
      headers: OptionalBearerHeaders,
      payload: FineJiraRuleIdInput,
      success: FineJiraActionOk,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraTestJql", "/api/finecode/jira/jql/test", {
      headers: OptionalBearerHeaders,
      payload: FineJiraTestJqlInput,
      success: FineJiraTestJqlResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraPollNow", "/api/finecode/jira/poll", {
      headers: OptionalBearerHeaders,
      payload: FineJiraPollNowInput,
      success: FineJiraOverviewResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraMarkRead", "/api/finecode/jira/mark-read", {
      headers: OptionalBearerHeaders,
      payload: FineJiraMarkReadInput,
      success: FineJiraActionOk,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraIssueDetail", "/api/finecode/jira/issue/detail", {
      headers: OptionalBearerHeaders,
      payload: FineJiraIssueDetailInput,
      success: FineJiraIssueDetail,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraAttachmentData", "/api/finecode/jira/issue/attachment", {
      headers: OptionalBearerHeaders,
      payload: FineJiraAttachmentDataInput,
      success: FineJiraAttachmentDataResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraUploadAttachments", "/api/finecode/jira/issue/attachments", {
      headers: OptionalBearerHeaders,
      payload: FineJiraUploadAttachmentsInput,
      success: FineJiraUploadAttachmentsResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraAddComment", "/api/finecode/jira/issue/comment", {
      headers: OptionalBearerHeaders,
      payload: FineJiraAddCommentInput,
      success: FineJiraActionOk,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraTransitionIssue", "/api/finecode/jira/issue/transition", {
      headers: OptionalBearerHeaders,
      payload: FineJiraTransitionInput,
      success: FineJiraActionOk,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraAssignIssue", "/api/finecode/jira/issue/assign", {
      headers: OptionalBearerHeaders,
      payload: FineJiraAssignInput,
      success: FineJiraActionOk,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraAssignableUsers", "/api/finecode/jira/issue/assignable", {
      headers: OptionalBearerHeaders,
      payload: FineJiraAssignableUsersInput,
      success: FineJiraAssignableUsersResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraLinkThread", "/api/finecode/jira/issue/link-thread", {
      headers: OptionalBearerHeaders,
      payload: FineJiraLinkThreadInput,
      success: FineJiraActionOk,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraUnbindThread", "/api/finecode/jira/issue/unbind-thread", {
      headers: OptionalBearerHeaders,
      payload: FineJiraUnbindThreadInput,
      success: FineJiraActionOk,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraStartRound", "/api/finecode/jira/issue/round/start", {
      headers: OptionalBearerHeaders,
      payload: FineJiraStartRoundInput,
      success: FineJiraBugRound,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraUpdateRound", "/api/finecode/jira/issue/round/update", {
      headers: OptionalBearerHeaders,
      payload: FineJiraUpdateRoundInput,
      success: FineJiraBugRound,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraCreateMeta", "/api/finecode/jira/create-meta", {
      headers: OptionalBearerHeaders,
      payload: FineJiraCreateMetaInput,
      success: FineJiraCreateMetaResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraCreateIssue", "/api/finecode/jira/issue/create", {
      headers: OptionalBearerHeaders,
      payload: FineJiraCreateIssueInput,
      success: FineJiraCreateIssueResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraListWorklogs", "/api/finecode/jira/issue/worklogs", {
      headers: OptionalBearerHeaders,
      payload: FineJiraListWorklogsInput,
      success: FineJiraListWorklogsResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraAddWorklog", "/api/finecode/jira/issue/worklog", {
      headers: OptionalBearerHeaders,
      payload: FineJiraAddWorklogInput,
      success: FineJiraAddWorklogResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraUpdateWorklogConfig", "/api/finecode/jira/worklog/config", {
      headers: OptionalBearerHeaders,
      payload: FineJiraUpdateWorklogConfigInput,
      success: FineJiraWorklogStatus,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraRunDailyWorklog", "/api/finecode/jira/worklog/run", {
      headers: OptionalBearerHeaders,
      payload: FineJiraRunWorklogInput,
      success: FineJiraRunWorklogResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraUpsertFeatureProfile", "/api/finecode/jira/feature-profile/upsert", {
      headers: OptionalBearerHeaders,
      payload: FineJiraUpsertFeatureProfileInput,
      success: FineJiraProjectFeatureProfile,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("jiraDeleteFeatureProfile", "/api/finecode/jira/feature-profile/delete", {
      headers: OptionalBearerHeaders,
      payload: FineJiraDeleteFeatureProfileInput,
      success: FineJiraActionOk,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("skillsOverview", "/api/finecode/skills/overview", {
      headers: OptionalBearerHeaders,
      payload: FineSkillsOverviewInput,
      success: FineSkillsOverviewResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("skillDetail", "/api/finecode/skills/detail", {
      headers: OptionalBearerHeaders,
      payload: FineSkillDetailInput,
      success: FineSkillDetailResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("skillsUpdateConfig", "/api/finecode/skills/config", {
      headers: OptionalBearerHeaders,
      payload: FineSkillsConfigUpdateInput,
      success: FineSkillsOverviewResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("skillsUpsertTarget", "/api/finecode/skills/targets/upsert", {
      headers: OptionalBearerHeaders,
      payload: FineSkillsTargetUpsertInput,
      success: FineSkillsOverviewResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("skillsDeleteTarget", "/api/finecode/skills/targets/delete", {
      headers: OptionalBearerHeaders,
      payload: FineSkillsTargetDeleteInput,
      success: FineSkillsOverviewResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("skillToggleTarget", "/api/finecode/skills/toggle", {
      headers: OptionalBearerHeaders,
      payload: FineSkillToggleTargetInput,
      success: FineSkillsOverviewResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("skillAdopt", "/api/finecode/skills/adopt", {
      headers: OptionalBearerHeaders,
      payload: FineSkillAdoptInput,
      success: FineSkillAdoptResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("skillDelete", "/api/finecode/skills/delete", {
      headers: OptionalBearerHeaders,
      payload: FineSkillDeleteInput,
      success: FineSkillsOverviewResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("skillsDoctorFix", "/api/finecode/skills/doctor/fix", {
      headers: OptionalBearerHeaders,
      payload: FineSkillDoctorFixInput,
      success: FineSkillDoctorFixResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("skillUpdateMetadata", "/api/finecode/skills/metadata", {
      headers: OptionalBearerHeaders,
      payload: FineSkillMetadataUpdateInput,
      success: FineSkillsOverviewResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("skillsUpdateCategories", "/api/finecode/skills/categories", {
      headers: OptionalBearerHeaders,
      payload: FineSkillsCategoriesUpdateInput,
      success: FineSkillsOverviewResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("skillUpdateFromSource", "/api/finecode/skills/update-source", {
      headers: OptionalBearerHeaders,
      payload: FineSkillUpdateFromSourceInput,
      success: FineSkillUpdateFromSourceResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("kmsOverview", "/api/finecode/kms/overview", {
      headers: OptionalBearerHeaders,
      payload: FineKmsOverviewInput,
      success: FineKmsOverviewResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("kmsUpdateConfig", "/api/finecode/kms/config", {
      headers: OptionalBearerHeaders,
      payload: FineKmsConfigUpdateInput,
      success: FineKmsOverviewResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("kmsProbe", "/api/finecode/kms/probe", {
      headers: OptionalBearerHeaders,
      payload: FineKmsProbeInput,
      success: FineKmsProbeResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("kmsSearchUsers", "/api/finecode/kms/users/search", {
      headers: OptionalBearerHeaders,
      payload: FineKmsSearchUsersInput,
      success: FineKmsSearchUsersResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("kmsScanNow", "/api/finecode/kms/scan", {
      headers: OptionalBearerHeaders,
      payload: FineKmsScanNowInput,
      success: FineKmsOverviewResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("kmsMarkRead", "/api/finecode/kms/mark-read", {
      headers: OptionalBearerHeaders,
      payload: FineKmsMarkReadInput,
      success: FineKmsOverviewResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("dailyWorkflowsList", "/api/finecode/daily-workflows/list", {
      headers: OptionalBearerHeaders,
      payload: FineDailyWorkflowListInput,
      success: FineDailyWorkflowListResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("dailyWorkflowDetail", "/api/finecode/daily-workflows/detail", {
      headers: OptionalBearerHeaders,
      payload: FineDailyWorkflowDetailInput,
      success: FineDailyWorkflowDetailResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("crmBiOverview", "/api/finecode/crmbi/overview", {
      headers: OptionalBearerHeaders,
      payload: FineCrmBiOverviewInput,
      success: FineCrmBiOverviewResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("crmBiUpdateConfig", "/api/finecode/crmbi/config", {
      headers: OptionalBearerHeaders,
      payload: FineCrmBiConfigUpdateInput,
      success: FineCrmBiOverviewResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("crmBiProbe", "/api/finecode/crmbi/probe", {
      headers: OptionalBearerHeaders,
      payload: FineCrmBiProbeInput,
      success: FineCrmBiProbeResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("crmBiReportCatalog", "/api/finecode/crmbi/reports", {
      headers: OptionalBearerHeaders,
      payload: FineCrmBiReportCatalogInput,
      success: FineCrmBiReportCatalogResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("crmBiDatasetCatalog", "/api/finecode/crmbi/datasets", {
      headers: OptionalBearerHeaders,
      payload: FineCrmBiDatasetCatalogInput,
      success: FineCrmBiDatasetCatalogResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("crmBiInspectDashboard", "/api/finecode/crmbi/dashboard/inspect", {
      headers: OptionalBearerHeaders,
      payload: FineCrmBiDashboardInspectInput,
      success: FineCrmBiDashboardInspectResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("crmBiPreviewDataset", "/api/finecode/crmbi/datasets/preview", {
      headers: OptionalBearerHeaders,
      payload: FineCrmBiDatasetPreviewInput,
      success: FineCrmBiDatasetPreviewResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("crmBiQueryApi", "/api/finecode/crmbi/query", {
      headers: OptionalBearerHeaders,
      payload: FineCrmBiApiQueryInput,
      success: FineCrmBiApiQueryResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("prReviewStatus", "/api/finecode/pr-review/status", {
      headers: OptionalBearerHeaders,
      payload: FinePrReviewStatusInput,
      success: FinePrReviewStatusResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("prReviewUpsertAccount", "/api/finecode/pr-review/accounts/upsert", {
      headers: OptionalBearerHeaders,
      payload: FinePrReviewAccountUpsertInput,
      success: FinePrReviewStatusResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("prReviewUpsertRule", "/api/finecode/pr-review/rules/upsert", {
      headers: OptionalBearerHeaders,
      payload: FinePrReviewWatchRuleUpsertInput,
      success: FinePrReviewStatusResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("prReviewSeed", "/api/finecode/pr-review/seed", {
      headers: OptionalBearerHeaders,
      payload: FinePrReviewSeedInput,
      success: FinePrReviewStatusResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("prReviewInspect", "/api/finecode/pr-review/inspect", {
      headers: OptionalBearerHeaders,
      payload: FinePrReviewInspectInput,
      success: FinePrReviewInspectResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("prReviewReply", "/api/finecode/pr-review/reply", {
      headers: OptionalBearerHeaders,
      payload: FinePrReviewReplyInput,
      success: FinePrReviewReplyResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("selfIterationOverview", "/api/finecode/self-iteration/overview", {
      headers: OptionalBearerHeaders,
      payload: FineSelfIterationOverviewInput,
      success: FineSelfIterationOverviewResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("selfIterationUpdateConfig", "/api/finecode/self-iteration/config", {
      headers: OptionalBearerHeaders,
      payload: FineSelfIterationConfigUpdateInput,
      success: FineSelfIterationOverviewResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("selfIterationScanNow", "/api/finecode/self-iteration/scan", {
      headers: OptionalBearerHeaders,
      payload: FineSelfIterationScanInput,
      success: FineSelfIterationScanResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post(
      "selfIterationApproveProposal",
      "/api/finecode/self-iteration/proposals/approve",
      {
        headers: OptionalBearerHeaders,
        payload: FineSelfIterationApproveInput,
        success: FineSelfIterationApproveResult,
        error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
      },
    ).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post(
      "selfIterationUpdateProposalStatus",
      "/api/finecode/self-iteration/proposals/status",
      {
        headers: OptionalBearerHeaders,
        payload: FineSelfIterationProposalStatusUpdateInput,
        success: FineSelfIterationOverviewResult,
        error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
      },
    ).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post(
      "selfIterationDeleteProposal",
      "/api/finecode/self-iteration/proposals/delete",
      {
        headers: OptionalBearerHeaders,
        payload: FineSelfIterationProposalDeleteInput,
        success: FineSelfIterationOverviewResult,
        error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
      },
    ).middleware(EnvironmentAuthenticatedAuth),
  )
  .add(
    HttpApiEndpoint.post("selfIterationMarkRead", "/api/finecode/self-iteration/read", {
      headers: OptionalBearerHeaders,
      payload: FineSelfIterationMarkReadInput,
      success: FineSelfIterationOverviewResult,
      error: [...EnvironmentScopedOperationErrors, EnvironmentRequestInvalidError],
    }).middleware(EnvironmentAuthenticatedAuth),
  ) {}

export class EnvironmentHttpApi extends HttpApi.make("environment")
  .add(EnvironmentMetadataHttpApi)
  .add(EnvironmentAuthHttpApi)
  .add(EnvironmentMcpOAuthHttpApi)
  .add(EnvironmentOrchestrationHttpApi)
  .add(EnvironmentPullRequestsHttpApi)
  .add(EnvironmentPreviewHttpApi)
  .add(EnvironmentProjectsHttpApi)
  .add(EnvironmentVoiceHttpApi)
  .add(EnvironmentConnectHttpApi)
  .add(EnvironmentWebhooksHttpApi)
  .add(EnvironmentPeerLinkHttpApi)
  .add(EnvironmentFineCodeHttpApi) {}
