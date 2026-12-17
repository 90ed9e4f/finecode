import type {
  EnvironmentId,
  FineCrmBiCatalogNode,
  FineCrmBiConfigView,
  FineCrmBiConnectionStatus,
  FineCrmBiDashboardInspectResult,
  FineCrmBiDatasetPreviewResult,
  FineCrmBiSavedDashboard,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { T, useGT, Var } from "gt-react";
import {
  BookmarkIcon,
  CheckCircle2Icon,
  DatabaseIcon,
  FolderIcon,
  KeyRoundIcon,
  LayoutDashboardIcon,
  Loader2Icon,
  PinIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  Table2Icon,
  Trash2Icon,
  XCircleIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { isElectron } from "~/env";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { usePreparedConnection } from "~/state/session";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Label } from "../ui/label";
import { SidebarInset } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import {
  callCrmBiInspectDashboard,
  callCrmBiListDatasets,
  callCrmBiListReports,
  callCrmBiOverview,
  callCrmBiPreviewDataset,
  callCrmBiProbe,
  callCrmBiUpdateConfig,
} from "./finecodeClient";

type ExplorerTab = "reports" | "datasets" | "inspector";

function statusBadgeVariant(
  status: FineCrmBiConnectionStatus,
): "success" | "warning" | "error" | "secondary" {
  switch (status) {
    case "connected":
      return "success";
    case "auth_expired":
      return "warning";
    case "error":
      return "error";
    case "unconfigured":
      return "secondary";
  }
}

function StatusLabel({ status }: { readonly status: FineCrmBiConnectionStatus }) {
  switch (status) {
    case "connected":
      return <T>Connected</T>;
    case "auth_expired":
      return <T>Token expired</T>;
    case "error":
      return <T>Connection error</T>;
    case "unconfigured":
      return <T>Not configured</T>;
  }
}

function formatRemaining(seconds: number | null): string | null {
  if (seconds === null) return null;
  if (seconds <= 0) return "0m";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function extractReportIdClient(input: string): string | null {
  const trimmed = input.trim();
  const fromPath = trimmed.match(/\/report\/([a-zA-Z0-9_-]{8,64})(?:\/|$|\?)/);
  if (fromPath?.[1]) return fromPath[1];
  const fromParam = trimmed.match(/[?&](?:reportId|dashboardId)=([a-zA-Z0-9_-]{8,64})/);
  if (fromParam?.[1]) return fromParam[1];
  if (/^[a-zA-Z0-9_-]{8,64}$/.test(trimmed)) return trimmed;
  return null;
}

export function CrmBiConnectorPage() {
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const environmentId: EnvironmentId | null =
    primaryEnvironmentId ?? environments[0]?.environmentId ?? null;

  if (environmentId === null) {
    return (
      <SidebarInset className="flex h-full min-h-0 flex-col overflow-hidden">
        <WorkspacePageHeader electron={isElectron}>
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <DatabaseIcon className="size-4" />
            <span>
              <T>CRM-BI connector</T>
            </span>
          </div>
        </WorkspacePageHeader>
        <div className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">
          <T>Connect to a FineCode environment to configure the CRM-BI connector.</T>
        </div>
      </SidebarInset>
    );
  }

  return <CrmBiConnectorContent environmentId={environmentId} />;
}

function CrmBiConnectorContent({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const hasDesktopSso = typeof window.desktopBridge?.captureSsoCookies === "function";

  const [config, setConfig] = useState<FineCrmBiConfigView | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [baseUrlInput, setBaseUrlInput] = useState("");
  const [tokenInput, setTokenInput] = useState("");

  const [newDashUrl, setNewDashUrl] = useState("");
  const [newDashName, setNewDashName] = useState("");

  const [activeTab, setActiveTab] = useState<ExplorerTab>("reports");

  const [reportKeyword, setReportKeyword] = useState("");
  const [reports, setReports] = useState<ReadonlyArray<FineCrmBiCatalogNode>>([]);
  const [reportsTotal, setReportsTotal] = useState<number | null>(null);
  const [reportsError, setReportsError] = useState<string | null>(null);
  const [loadingReports, setLoadingReports] = useState(false);

  const [datasetKeyword, setDatasetKeyword] = useState("");
  const [selectedPackId, setSelectedPackId] = useState<string | null>(null);
  const [datasets, setDatasets] = useState<ReadonlyArray<FineCrmBiCatalogNode>>([]);
  const [datasetsTotal, setDatasetsTotal] = useState<number | null>(null);
  const [datasetsError, setDatasetsError] = useState<string | null>(null);
  const [loadingDatasets, setLoadingDatasets] = useState(false);

  const [datasetPreview, setDatasetPreview] = useState<FineCrmBiDatasetPreviewResult | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const [inspectInput, setInspectInput] = useState("");
  const [inspected, setInspected] = useState<FineCrmBiDashboardInspectResult | null>(null);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [loadingInspect, setLoadingInspect] = useState(false);

  const applyConfig = (next: FineCrmBiConfigView) => {
    setConfig(next);
    setBaseUrlInput((prev) => (prev.trim().length === 0 ? next.baseUrl : prev));
  };

  const refreshOverview = async () => {
    if (!prepared) return;
    setLoadingOverview(true);
    const outcome = await callCrmBiOverview(prepared, {});
    setLoadingOverview(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Failed to load CRM-BI config`,
        description: outcome.error,
      });
      return;
    }
    setConfig(outcome.value.config);
    setBaseUrlInput(outcome.value.config.baseUrl);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads CRM-BI connector configuration and initial catalogs from the server on mount
  useEffect(() => {
    let cancelled = false;
    if (!prepared) return;
    void callCrmBiOverview(prepared, {}).then((outcome) => {
      if (cancelled || !outcome.ok) return;
      const nextConfig = outcome.value.config;
      setConfig(nextConfig);
      setBaseUrlInput(nextConfig.baseUrl);
      if (nextConfig.hasToken && nextConfig.status === "connected") {
        setLoadingReports(true);
        void callCrmBiListReports(prepared, { limit: 200 }).then((rep) => {
          if (cancelled) return;
          setLoadingReports(false);
          if (rep.ok) {
            setReports(rep.value.items);
            setReportsTotal(rep.value.totalCount);
          }
        });
        setLoadingDatasets(true);
        void callCrmBiListDatasets(prepared, { limit: 200 }).then((ds) => {
          if (cancelled) return;
          setLoadingDatasets(false);
          if (ds.ok) {
            setDatasets(ds.value.items);
            setDatasetsTotal(ds.value.totalCount);
          }
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [prepared]);

  const handleSaveConfig = async () => {
    if (!prepared) return;
    setBusyAction("save");
    const outcome = await callCrmBiUpdateConfig(prepared, {
      baseUrl: baseUrlInput.trim(),
      ...(tokenInput.trim() ? { token: tokenInput.trim() } : {}),
    });
    setBusyAction(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Failed to save CRM-BI config`,
        description: outcome.error,
      });
      return;
    }
    setTokenInput("");
    setConfig(outcome.value.config);
    setBaseUrlInput(outcome.value.config.baseUrl);
    toastManager.add({ type: "success", title: gt`CRM-BI configuration saved` });
  };

  const handleProbe = async () => {
    if (!prepared) return;
    setBusyAction("probe");
    const outcome = await callCrmBiProbe(prepared, {
      ...(baseUrlInput.trim() && baseUrlInput.trim() !== config?.baseUrl
        ? { baseUrl: baseUrlInput.trim() }
        : {}),
      ...(tokenInput.trim() ? { token: tokenInput.trim() } : {}),
    });
    setBusyAction(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Connection test failed`,
        description: outcome.error,
      });
      return;
    }
    await refreshOverview();
    toastManager.add({
      type: outcome.value.ok ? "success" : "error",
      title: outcome.value.ok ? gt`CRM-BI connected` : gt`CRM-BI authentication failed`,
      description: outcome.value.message ?? undefined,
    });
  };

  const handleClearToken = async () => {
    if (!prepared) return;
    setBusyAction("clear");
    const outcome = await callCrmBiUpdateConfig(prepared, { clearToken: true });
    setBusyAction(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Failed to clear token`,
        description: outcome.error,
      });
      return;
    }
    setConfig(outcome.value.config);
    toastManager.add({ type: "info", title: gt`Stored CRM-BI token cleared` });
  };

  const handleDesktopSsoLogin = async () => {
    const capture = window.desktopBridge?.captureSsoCookies;
    if (!capture || !prepared) return;
    const rawUrl = baseUrlInput.trim();
    if (!rawUrl) {
      toastManager.add({
        type: "warning",
        title: gt`Enter CRM-BI server URL first`,
      });
      return;
    }
    const withScheme = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    setBusyAction("sso");
    const captured = await capture({
      baseUrl: withScheme,
      requiredCookieName: "fine_auth_token",
      verifyPath: "/v10/entries/all",
    }).catch(() => null);
    if (!captured?.cookie) {
      setBusyAction(null);
      toastManager.add({
        type: "info",
        title: gt`SSO sign-in was cancelled before a token was captured`,
      });
      return;
    }
    const saved = await callCrmBiUpdateConfig(prepared, {
      baseUrl: withScheme,
      token: captured.cookie,
    });
    if (!saved.ok) {
      setBusyAction(null);
      toastManager.add({
        type: "error",
        title: gt`Captured token but failed to save`,
        description: saved.error,
      });
      return;
    }
    const probed = await callCrmBiProbe(prepared, {});
    setBusyAction(null);
    await refreshOverview();
    if (probed.ok && probed.value.ok) {
      toastManager.add({
        type: "success",
        title: gt`SSO sign-in succeeded and token saved`,
        description: probed.value.viewerUsername ?? undefined,
      });
      void handleLoadReports("");
      void handleLoadDatasets({ keyword: "", packId: null });
    } else {
      toastManager.add({
        type: "warning",
        title: gt`Token captured, please verify connection`,
        description: probed.ok ? (probed.value.message ?? undefined) : probed.error,
      });
    }
  };

  const handleLoadReports = async (keywordOverride?: string) => {
    if (!prepared) return;
    setLoadingReports(true);
    setReportsError(null);
    const kw = (keywordOverride ?? reportKeyword).trim();
    const outcome = await callCrmBiListReports(prepared, {
      ...(kw ? { keyword: kw } : {}),
      limit: 200,
    });
    setLoadingReports(false);
    if (!outcome.ok) {
      setReportsError(outcome.error);
      return;
    }
    setReports(outcome.value.items);
    setReportsTotal(outcome.value.totalCount);
  };

  const handleLoadDatasets = async (options?: { keyword?: string; packId?: string | null }) => {
    if (!prepared) return;
    setLoadingDatasets(true);
    setDatasetsError(null);
    const kw = (options?.keyword ?? datasetKeyword).trim();
    const pack = options?.packId !== undefined ? options.packId : selectedPackId;
    const outcome = await callCrmBiListDatasets(prepared, {
      ...(kw ? { keyword: kw } : {}),
      ...(pack ? { packId: pack } : {}),
      limit: 200,
    });
    setLoadingDatasets(false);
    if (!outcome.ok) {
      setDatasetsError(outcome.error);
      return;
    }
    setDatasets(outcome.value.items);
    setDatasetsTotal(outcome.value.totalCount);
  };

  const handlePreviewDataset = async (node: FineCrmBiCatalogNode) => {
    if (!prepared) return;
    setLoadingPreview(true);
    setDatasetPreview(null);
    const outcome = await callCrmBiPreviewDataset(prepared, {
      tableId: node.id,
      ...(node.parentId ? { packId: node.parentId } : {}),
      limit: 20,
    });
    setLoadingPreview(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Failed to preview dataset`,
        description: outcome.error,
      });
      return;
    }
    setDatasetPreview(outcome.value);
  };

  const handleInspectDashboard = async (reportIdOrUrl: string) => {
    if (!prepared) return;
    const target = reportIdOrUrl.trim();
    if (!target) return;
    setActiveTab("inspector");
    setInspectInput(target);
    setLoadingInspect(true);
    setInspectError(null);
    const outcome = await callCrmBiInspectDashboard(prepared, { reportIdOrUrl: target });
    setLoadingInspect(false);
    if (!outcome.ok) {
      setInspectError(outcome.error);
      return;
    }
    setInspected(outcome.value);
  };

  const handlePinDashboard = async (dashboard: {
    readonly name: string;
    readonly reportId: string;
    readonly url: string;
    readonly description?: string | null;
  }) => {
    if (!prepared || !config) return;
    const nextList: Array<FineCrmBiSavedDashboard> = [
      ...config.savedDashboards.filter((item) => item.reportId !== dashboard.reportId),
      {
        id: dashboard.reportId,
        name: dashboard.name.trim() || dashboard.reportId,
        reportId: dashboard.reportId,
        url: dashboard.url,
        ...(dashboard.description ? { description: dashboard.description } : {}),
      },
    ];
    const outcome = await callCrmBiUpdateConfig(prepared, { savedDashboards: nextList });
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Failed to pin dashboard`,
        description: outcome.error,
      });
      return;
    }
    applyConfig(outcome.value.config);
    toastManager.add({ type: "success", title: gt`Dashboard pinned` });
  };

  const handleAddBookmark = async () => {
    if (!prepared || !config) return;
    const rawUrl = newDashUrl.trim();
    const reportId = extractReportIdClient(rawUrl);
    if (!reportId) {
      toastManager.add({
        type: "warning",
        title: gt`Paste a valid FineBI dashboard URL or report ID`,
      });
      return;
    }
    const url = rawUrl.startsWith("http")
      ? rawUrl
      : config.baseUrl
        ? `${config.baseUrl}/v5/design/report/${encodeURIComponent(reportId)}/view`
        : rawUrl;
    await handlePinDashboard({
      name: newDashName.trim() || reportId,
      reportId,
      url,
    });
    setNewDashUrl("");
    setNewDashName("");
  };

  const handleRemoveBookmark = async (reportId: string) => {
    if (!prepared || !config) return;
    const nextList = config.savedDashboards.filter((item) => item.reportId !== reportId);
    const outcome = await callCrmBiUpdateConfig(prepared, { savedDashboards: nextList });
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Failed to remove bookmark`,
        description: outcome.error,
      });
      return;
    }
    applyConfig(outcome.value.config);
  };

  const remainingText = formatRemaining(config?.tokenRemainingSeconds ?? null);
  const tabClass = (selected: boolean) =>
    `inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition-colors ${
      selected
        ? "border-primary text-foreground"
        : "border-transparent text-muted-foreground hover:text-foreground"
    }`;

  return (
    <SidebarInset className="flex h-full min-h-0 flex-col overflow-hidden">
      <WorkspacePageHeader electron={isElectron}>
        <div className="flex w-full min-w-0 items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <DatabaseIcon className="size-4 shrink-0 text-foreground" />
            <span className="truncate text-sm font-semibold text-foreground">
              <T>CRM-BI connector</T>
            </span>
            {config ? (
              <Badge size="sm" variant={statusBadgeVariant(config.status)}>
                <StatusLabel status={config.status} />
              </Badge>
            ) : null}
            {config?.viewerUsername ? (
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-2xs text-foreground">
                {config.viewerUsername}
              </code>
            ) : null}
            {remainingText ? (
              <span className="text-2xs text-muted-foreground">
                <T>
                  TTL <Var>{remainingText}</Var>
                </T>
              </span>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              disabled={loadingOverview || busyAction !== null}
              onClick={() => void refreshOverview()}
              size="xs"
              variant="outline"
            >
              <RefreshCwIcon className={loadingOverview ? "size-3.5 animate-spin" : "size-3.5"} />
              <span>
                <T>Refresh</T>
              </span>
            </Button>
          </div>
        </div>
      </WorkspacePageHeader>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <aside className="flex w-96 shrink-0 flex-col overflow-y-auto border-r border-border bg-background/50 p-4">
          <div className="space-y-5">
            <section className="space-y-3 rounded-lg border border-border bg-card p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <T>Connection & token</T>
                </h2>
                {config?.hasToken ? (
                  <span className="inline-flex items-center gap-1 text-2xs text-success-foreground">
                    <CheckCircle2Icon className="size-3" />
                    <span>
                      <T>Token stored</T>
                    </span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground">
                    <XCircleIcon className="size-3" />
                    <span>
                      <T>No token</T>
                    </span>
                  </span>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="crmbi-base-url">
                  <T>CRM-BI server URL</T>
                </Label>
                <Input
                  id="crmbi-base-url"
                  onChange={(event) => setBaseUrlInput(event.target.value)}
                  placeholder="https://bi.example.com/webroot/decision"
                  value={baseUrlInput}
                />
              </div>

              {hasDesktopSso ? (
                <Button
                  disabled={busyAction !== null || !baseUrlInput.trim()}
                  onClick={() => void handleDesktopSsoLogin()}
                  size="sm"
                  variant="default"
                >
                  {busyAction === "sso" ? (
                    <Loader2Icon className="size-3.5 animate-spin" />
                  ) : (
                    <KeyRoundIcon className="size-3.5" />
                  )}
                  <span>
                    <T>SSO sign in & capture token</T>
                  </span>
                </Button>
              ) : null}

              <div className="space-y-1.5">
                <Label htmlFor="crmbi-token-input">
                  <T>Manual fine_auth_token or Cookie header</T>
                </Label>
                <Input
                  id="crmbi-token-input"
                  onChange={(event) => setTokenInput(event.target.value)}
                  placeholder={gt`Paste fine_auth_token JWT or Cookie header`}
                  type="password"
                  value={tokenInput}
                />
                <p className="text-2xs leading-relaxed text-muted-foreground">
                  <T>
                    Stored securely in FineCode secret storage. Agents query CRM-BI via MCP tools
                    without reading the raw token.
                  </T>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  disabled={busyAction !== null}
                  onClick={() => void handleSaveConfig()}
                  size="xs"
                  variant="secondary"
                >
                  <T>Save</T>
                </Button>
                <Button
                  disabled={busyAction !== null}
                  onClick={() => void handleProbe()}
                  size="xs"
                  variant="outline"
                >
                  {busyAction === "probe" ? <Loader2Icon className="size-3 animate-spin" /> : null}
                  <span>
                    <T>Test connection</T>
                  </span>
                </Button>
                {config?.hasToken ? (
                  <Button
                    disabled={busyAction !== null}
                    onClick={() => void handleClearToken()}
                    size="xs"
                    variant="ghost"
                  >
                    <T>Clear token</T>
                  </Button>
                ) : null}
              </div>

              {config?.lastError ? (
                <div className="rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-2xs text-destructive-foreground">
                  {config.lastError}
                </div>
              ) : null}
            </section>

            <section className="space-y-3 rounded-lg border border-border bg-card p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <BookmarkIcon className="size-3.5 text-muted-foreground" />
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    <T>Pinned dashboards</T>
                  </h2>
                </div>
                <Badge size="sm" variant="secondary">
                  {config?.savedDashboards.length ?? 0}
                </Badge>
              </div>

              <div className="space-y-2">
                <Input
                  onChange={(event) => setNewDashUrl(event.target.value)}
                  placeholder={gt`Dashboard URL or reportId`}
                  value={newDashUrl}
                />
                <div className="flex items-center gap-1.5">
                  <div className="min-w-0 flex-1">
                    <Input
                      onChange={(event) => setNewDashName(event.target.value)}
                      placeholder={gt`Display name (e.g. Attendance)`}
                      value={newDashName}
                    />
                  </div>
                  <Button
                    disabled={!newDashUrl.trim()}
                    onClick={() => void handleAddBookmark()}
                    size="xs"
                    variant="outline"
                  >
                    <PlusIcon className="size-3.5" />
                    <span>
                      <T>Pin</T>
                    </span>
                  </Button>
                </div>
              </div>

              {config && config.savedDashboards.length > 0 ? (
                <div className="divide-y divide-border rounded-md border border-border">
                  {config.savedDashboards.map((item) => (
                    <div
                      className="flex items-center justify-between gap-2 px-2.5 py-2"
                      key={item.reportId}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-medium text-foreground">
                          {item.name}
                        </div>
                        <div className="truncate font-mono text-3xs text-muted-foreground">
                          {item.reportId}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          onClick={() => void handleInspectDashboard(item.reportId)}
                          size="xs"
                          variant="ghost"
                        >
                          <T>Inspect</T>
                        </Button>
                        <Button
                          aria-label={gt`Remove pinned dashboard`}
                          onClick={() => void handleRemoveBookmark(item.reportId)}
                          size="icon-xs"
                          variant="ghost"
                        >
                          <Trash2Icon className="size-3" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-2xs text-muted-foreground">
                  <T>
                    Pin frequently used dashboards here so agents can find them immediately when you
                    ask questions or write reviews.
                  </T>
                </p>
              )}
            </section>
          </div>
        </aside>

        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className="flex shrink-0 items-center gap-1 border-b border-border px-5">
            <button
              aria-selected={activeTab === "reports"}
              className={tabClass(activeTab === "reports")}
              onClick={() => setActiveTab("reports")}
              role="tab"
              type="button"
            >
              <LayoutDashboardIcon className="size-3.5" />
              <span>
                <T>Report directory</T>
              </span>
              {reportsTotal !== null ? (
                <Badge size="sm" variant="secondary">
                  {reportsTotal}
                </Badge>
              ) : null}
            </button>
            <button
              aria-selected={activeTab === "datasets"}
              className={tabClass(activeTab === "datasets")}
              onClick={() => setActiveTab("datasets")}
              role="tab"
              type="button"
            >
              <Table2Icon className="size-3.5" />
              <span>
                <T>Data directory</T>
              </span>
              {datasetsTotal !== null ? (
                <Badge size="sm" variant="secondary">
                  {datasetsTotal}
                </Badge>
              ) : null}
            </button>
            <button
              aria-selected={activeTab === "inspector"}
              className={tabClass(activeTab === "inspector")}
              onClick={() => setActiveTab("inspector")}
              role="tab"
              type="button"
            >
              <SlidersHorizontalIcon className="size-3.5" />
              <span>
                <T>Dashboard inspector</T>
              </span>
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-5">
            {activeTab === "reports" ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-64 flex-1">
                    <InputGroup>
                      <InputGroupAddon align="inline-start">
                        <SearchIcon className="size-3.5 text-muted-foreground" />
                      </InputGroupAddon>
                      <InputGroupInput
                        aria-label={gt`Search report directory`}
                        onChange={(event) => setReportKeyword(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") void handleLoadReports();
                        }}
                        placeholder={gt`Search reports and dashboards by name or path...`}
                        value={reportKeyword}
                      />
                    </InputGroup>
                  </div>
                  <Button
                    disabled={loadingReports || !config?.hasToken}
                    onClick={() => void handleLoadReports()}
                    size="sm"
                    variant="secondary"
                  >
                    {loadingReports ? (
                      <Loader2Icon className="size-3.5 animate-spin" />
                    ) : (
                      <RefreshCwIcon className="size-3.5" />
                    )}
                    <span>
                      <T>Load reports</T>
                    </span>
                  </Button>
                </div>

                {reportsError ? (
                  <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive-foreground">
                    {reportsError}
                  </div>
                ) : reports.length > 0 ? (
                  <div className="divide-y divide-border rounded-lg border border-border bg-card">
                    {reports.map((node) => (
                      <div
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                        key={`${node.kind}:${node.id}`}
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-2">
                            {node.kind === "folder" ? (
                              <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" />
                            ) : (
                              <LayoutDashboardIcon className="size-3.5 shrink-0 text-muted-foreground" />
                            )}
                            <span className="truncate text-xs font-medium text-foreground">
                              {node.name}
                            </span>
                            <Badge size="sm" variant="outline">
                              {node.kind}
                            </Badge>
                          </div>
                          <div className="truncate text-2xs text-muted-foreground">{node.path}</div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {node.reportId ? (
                            <>
                              <Button
                                onClick={() => {
                                  if (node.reportId) {
                                    void handleInspectDashboard(node.reportId);
                                  }
                                }}
                                size="xs"
                                variant="ghost"
                              >
                                <T>Inspect</T>
                              </Button>
                              <Button
                                onClick={() => {
                                  if (node.reportId && node.viewUrl) {
                                    void handlePinDashboard({
                                      name: node.name,
                                      reportId: node.reportId,
                                      url: node.viewUrl,
                                      description: node.description,
                                    });
                                  }
                                }}
                                size="xs"
                                variant="outline"
                              >
                                <PinIcon className="size-3" />
                                <span>
                                  <T>Pin</T>
                                </span>
                              </Button>
                            </>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed border-border py-12 text-center text-xs text-muted-foreground">
                    <T>
                      Sign in to CRM-BI on the left, then click Load reports to browse the report
                      directory.
                    </T>
                  </div>
                )}
              </div>
            ) : activeTab === "datasets" ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-64 flex-1">
                    <InputGroup>
                      <InputGroupAddon align="inline-start">
                        <SearchIcon className="size-3.5 text-muted-foreground" />
                      </InputGroupAddon>
                      <InputGroupInput
                        aria-label={gt`Search data directory`}
                        onChange={(event) => setDatasetKeyword(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") void handleLoadDatasets();
                        }}
                        placeholder={gt`Search business packages and public datasets...`}
                        value={datasetKeyword}
                      />
                    </InputGroup>
                  </div>
                  {selectedPackId ? (
                    <Button
                      onClick={() => {
                        setSelectedPackId(null);
                        void handleLoadDatasets({ packId: null });
                      }}
                      size="sm"
                      variant="outline"
                    >
                      <T>Back to root</T>
                    </Button>
                  ) : null}
                  <Button
                    disabled={loadingDatasets || !config?.hasToken}
                    onClick={() => void handleLoadDatasets()}
                    size="sm"
                    variant="secondary"
                  >
                    {loadingDatasets ? (
                      <Loader2Icon className="size-3.5 animate-spin" />
                    ) : (
                      <RefreshCwIcon className="size-3.5" />
                    )}
                    <span>
                      <T>Load datasets</T>
                    </span>
                  </Button>
                </div>

                {datasetsError ? (
                  <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive-foreground">
                    {datasetsError}
                  </div>
                ) : datasets.length > 0 ? (
                  <div className="divide-y divide-border rounded-lg border border-border bg-card">
                    {datasets.map((node) => (
                      <div
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                        key={`${node.kind}:${node.id}`}
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-2">
                            {node.kind === "package" ? (
                              <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" />
                            ) : (
                              <Table2Icon className="size-3.5 shrink-0 text-muted-foreground" />
                            )}
                            <span className="truncate text-xs font-medium text-foreground">
                              {node.name}
                            </span>
                            <Badge size="sm" variant="outline">
                              {node.kind}
                            </Badge>
                          </div>
                          <div className="truncate text-2xs text-muted-foreground">{node.path}</div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {node.kind === "package" ? (
                            <Button
                              onClick={() => {
                                setSelectedPackId(node.id);
                                void handleLoadDatasets({ packId: node.id });
                              }}
                              size="xs"
                              variant="outline"
                            >
                              <T>Open package</T>
                            </Button>
                          ) : (
                            <Button
                              disabled={loadingPreview}
                              onClick={() => void handlePreviewDataset(node)}
                              size="xs"
                              variant="outline"
                            >
                              <T>Preview</T>
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed border-border py-12 text-center text-xs text-muted-foreground">
                    <T>Click Load datasets to browse FineBI public data packages and tables.</T>
                  </div>
                )}

                {datasetPreview ? (
                  <section className="space-y-2.5 rounded-lg border border-border bg-card p-4">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-foreground">
                        {datasetPreview.tableName ?? datasetPreview.tableId}
                      </h3>
                      <span className="font-mono text-2xs text-muted-foreground">
                        <T>
                          <Var>{datasetPreview.fields.length}</Var> cols ·{" "}
                          <Var>{datasetPreview.rows.length}</Var> rows
                        </T>
                      </span>
                    </div>
                    {datasetPreview.fields.length > 0 ? (
                      <div className="overflow-x-auto rounded-md border border-border">
                        <table className="w-full text-left text-2xs">
                          <thead className="border-b border-border bg-muted/40">
                            <tr>
                              {datasetPreview.fields.map((field) => (
                                <th
                                  className="whitespace-nowrap px-2.5 py-1.5 font-medium text-foreground"
                                  key={field.id}
                                >
                                  {field.name}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border">
                            {datasetPreview.rows.map((row, rowIndex) => {
                              const rowKey = `${datasetPreview.tableId}:${rowIndex}:${row.slice(0, 3).join("|")}`;
                              return (
                                <tr key={rowKey}>
                                  {row.map((cell, colIndex) => {
                                    const fieldKey =
                                      datasetPreview.fields[colIndex]?.id ?? `c${colIndex}`;
                                    return (
                                      <td
                                        className="max-w-48 truncate whitespace-nowrap px-2.5 py-1.5 text-muted-foreground"
                                        key={`${rowKey}:${fieldKey}`}
                                      >
                                        {cell ?? ""}
                                      </td>
                                    );
                                  })}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p className="text-2xs text-muted-foreground">
                        <T>No preview rows returned by this FineBI server endpoint.</T>
                      </p>
                    )}
                  </section>
                ) : null}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-64 flex-1">
                    <Input
                      onChange={(event) => setInspectInput(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") void handleInspectDashboard(inspectInput);
                      }}
                      placeholder={gt`Paste a CRM-BI dashboard URL or reportId...`}
                      value={inspectInput}
                    />
                  </div>
                  <Button
                    disabled={loadingInspect || !inspectInput.trim() || !config?.hasToken}
                    onClick={() => void handleInspectDashboard(inspectInput)}
                    size="sm"
                    variant="secondary"
                  >
                    {loadingInspect ? <Loader2Icon className="size-3.5 animate-spin" /> : null}
                    <span>
                      <T>Inspect dashboard</T>
                    </span>
                  </Button>
                </div>

                {inspectError ? (
                  <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive-foreground">
                    {inspectError}
                  </div>
                ) : inspected ? (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-4 py-3">
                      <div className="min-w-0 space-y-0.5">
                        <h3 className="truncate text-sm font-semibold text-foreground">
                          {inspected.reportName}
                        </h3>
                        <div className="truncate font-mono text-2xs text-muted-foreground">
                          {inspected.reportId}
                        </div>
                      </div>
                      <Button
                        onClick={() =>
                          void handlePinDashboard({
                            name: inspected.reportName,
                            reportId: inspected.reportId,
                            url: inspected.viewUrl,
                          })
                        }
                        size="xs"
                        variant="outline"
                      >
                        <PinIcon className="size-3" />
                        <span>
                          <T>Pin dashboard</T>
                        </span>
                      </Button>
                    </div>

                    <section className="rounded-lg border border-border bg-card p-4">
                      <h4 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        <T>Filter controls</T>
                      </h4>
                      {inspected.filters.length > 0 ? (
                        <div className="divide-y divide-border rounded-md border border-border">
                          {inspected.filters.map((filter) => (
                            <div
                              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                              key={filter.widgetId}
                            >
                              <div className="min-w-0">
                                <div className="font-medium text-foreground">{filter.title}</div>
                                {filter.fields.length > 0 ? (
                                  <div className="font-mono text-2xs text-muted-foreground">
                                    {filter.fields.join(", ")}
                                  </div>
                                ) : null}
                              </div>
                              <code className="font-mono text-2xs text-muted-foreground">
                                {filter.widgetId}
                              </code>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-2xs text-muted-foreground">
                          <T>No filter controls detected.</T>
                        </p>
                      )}
                    </section>

                    <section className="rounded-lg border border-border bg-card p-4">
                      <h4 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        <T>Charts & data tables</T>
                      </h4>
                      {inspected.widgets.length > 0 ? (
                        <div className="divide-y divide-border rounded-md border border-border">
                          {inspected.widgets.map((widget) => (
                            <div
                              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                              key={widget.widgetId}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="font-medium text-foreground">{widget.title}</div>
                                <div className="font-mono text-2xs text-muted-foreground">
                                  {widget.realWidgetId
                                    ? `${widget.widgetId} → ${widget.realWidgetId}`
                                    : widget.widgetId}
                                </div>
                              </div>
                              <Badge size="sm" variant="secondary">
                                {widget.kind}
                              </Badge>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-2xs text-muted-foreground">
                          <T>No data widgets detected.</T>
                        </p>
                      )}
                    </section>
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed border-border py-12 text-center text-xs text-muted-foreground">
                    <T>
                      Paste a dashboard URL above or click Inspect from Report directory / Pinned
                      dashboards to inspect its filter controls and widgets.
                    </T>
                  </div>
                )}
              </div>
            )}
          </div>
        </main>
      </div>
    </SidebarInset>
  );
}
