import type {
  EnvironmentId,
  FineKmsChangeItem,
  FineKmsDailyDigest,
  FineKmsOverviewResult,
  FineKmsWatchedUser,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useGT } from "gt-react";
import {
  AlertCircleIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckCheckIcon,
  CheckCircle2Icon,
  ClockIcon,
  CompassIcon,
  ExternalLinkIcon,
  FileEditIcon,
  FilePlus2Icon,
  GitCompareIcon,
  GlobeIcon,
  HomeIcon,
  KeyRoundIcon,
  Loader2Icon,
  Maximize2Icon,
  MessageSquareIcon,
  Minimize2Icon,
  PlusIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SearchIcon,
  Settings2Icon,
  Trash2Icon,
  UserPlusIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { type FormEvent, useEffect, useEffectEvent, useRef, useState } from "react";

import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { usePreparedConnection } from "~/state/session";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import {
  bumpKmsRefreshVersion,
  type RadarPanelTab,
  setKmsUnreadCount,
  subscribeKmsRefresh,
  useKmsUnreadCount,
  useRadarPanelFocusRequest,
} from "./finecodeBus";
import {
  callKmsMarkRead,
  callKmsOverview,
  callKmsProbe,
  callKmsScanNow,
  callKmsSearchUsers,
  callKmsUpdateConfig,
} from "./finecodeClient";

const RADAR_WEBVIEW_PARTITION = "persist:t3code-preview-finecode-radar";
const RADAR_SITES_STORAGE_KEY = "finecode:radar:sites:v1";
const RADAR_ACTIVE_SITE_STORAGE_KEY = "finecode:radar:active-site:v1";
const RADAR_ACTIVE_TAB_STORAGE_KEY = "finecode:radar:active-tab:v1";

interface ForumSite {
  readonly id: string;
  readonly name: string;
  readonly url: string;
}

const DEFAULT_FORUM_SITES: ReadonlyArray<ForumSite> = [
  { id: "v2ex", name: "V2EX", url: "https://www.v2ex.com" },
  { id: "linuxdo", name: "LINUX DO", url: "https://linux.do" },
  { id: "github-trending", name: "GitHub Trending", url: "https://github.com/trending" },
  { id: "hacker-news", name: "Hacker News", url: "https://news.ycombinator.com" },
];

interface RadarWebviewHandle extends HTMLElement {
  src: string;
  partition: string;
  canGoBack?: () => boolean;
  canGoForward?: () => boolean;
  goBack?: () => void;
  goForward?: () => void;
  reload?: () => void;
  loadURL?: (url: string) => Promise<void> | void;
  getURL?: () => string;
}

interface SiteNavState {
  readonly url: string;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly loading: boolean;
}

function normalizeSiteUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function loadSavedSites(): ForumSite[] {
  try {
    const raw = window.localStorage.getItem(RADAR_SITES_STORAGE_KEY);
    if (!raw) return [...DEFAULT_FORUM_SITES];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [...DEFAULT_FORUM_SITES];
    const valid = parsed.filter(
      (item): item is ForumSite =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as ForumSite).id === "string" &&
        typeof (item as ForumSite).name === "string" &&
        typeof (item as ForumSite).url === "string" &&
        (item as ForumSite).url.trim().length > 0,
    );
    return valid.length > 0 ? valid : [...DEFAULT_FORUM_SITES];
  } catch {
    return [...DEFAULT_FORUM_SITES];
  }
}

function loadSavedTab(): RadarPanelTab {
  try {
    const raw = window.localStorage.getItem(RADAR_ACTIVE_TAB_STORAGE_KEY);
    return raw === "kms" ? "kms" : "forums";
  } catch {
    return "forums";
  }
}

function openExternalLink(url: string): void {
  if (!url) return;
  const openExternal = window.desktopBridge?.openExternal;
  if (typeof openExternal === "function") {
    void openExternal(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return dateKey;
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + deltaDays);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatDateTimeShort(iso: string | null): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms);
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hour = String(d.getHours()).padStart(2, "0");
  const minute = String(d.getMinutes()).padStart(2, "0");
  return `${month}-${day} ${hour}:${minute}`;
}

export interface FineRadarRightPanelProps {
  readonly environmentId: EnvironmentId | null;
  readonly maximized?: boolean;
  readonly onToggleMaximized?: (() => void) | undefined;
  readonly onClose?: (() => void) | undefined;
}

export function FineRadarRightPanel({
  environmentId,
  maximized = false,
  onToggleMaximized,
  onClose,
}: FineRadarRightPanelProps) {
  const gt = useGT();
  const kmsUnreadCount = useKmsUnreadCount();
  const focusRequest = useRadarPanelFocusRequest();

  const [manualTab, setManualTab] = useState<{
    readonly tab: RadarPanelTab;
    readonly afterRequestId: number;
  }>(() => ({
    tab: loadSavedTab(),
    afterRequestId: focusRequest?.requestId ?? 0,
  }));

  const activeTab: RadarPanelTab =
    focusRequest && focusRequest.requestId > manualTab.afterRequestId
      ? focusRequest.tab
      : manualTab.tab;

  const handleTabChange = (next: RadarPanelTab) => {
    setManualTab({ tab: next, afterRequestId: focusRequest?.requestId ?? 0 });
    try {
      window.localStorage.setItem(RADAR_ACTIVE_TAB_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors.
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border/70 px-2.5">
        <div className="inline-flex items-center rounded-md bg-muted/60 p-0.5">
          <button
            type="button"
            onClick={() => handleTabChange("forums")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors",
              activeTab === "forums"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <GlobeIcon className="size-3.5" />
            <span>{gt("Forums")}</span>
          </button>
          <button
            type="button"
            onClick={() => handleTabChange("kms")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors",
              activeTab === "kms"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <CompassIcon className="size-3.5" />
            <span>{gt("KMS digest")}</span>
            {kmsUnreadCount > 0 ? (
              <span className="flex min-w-4 items-center justify-center rounded-full bg-primary px-1 text-3xs font-semibold leading-4 text-primary-foreground">
                {kmsUnreadCount > 9 ? "9+" : kmsUnreadCount}
              </span>
            ) : null}
          </button>
        </div>

        {onToggleMaximized || onClose ? (
          <div className="flex shrink-0 items-center gap-1">
            {onToggleMaximized ? (
              <SharedTooltipTrigger
                render={<span className="inline-flex" />}
                label={maximized ? gt("Restore panel") : gt("Maximize panel")}
                side="bottom"
              >
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={onToggleMaximized}
                  aria-label={maximized ? gt("Restore panel") : gt("Maximize panel")}
                >
                  {maximized ? (
                    <Minimize2Icon className="size-3.5" />
                  ) : (
                    <Maximize2Icon className="size-3.5" />
                  )}
                </Button>
              </SharedTooltipTrigger>
            ) : null}
            {onClose ? (
              <SharedTooltipTrigger
                render={<span className="inline-flex" />}
                label={gt("Close panel")}
                side="bottom"
              >
                <Button size="xs" variant="ghost" onClick={onClose} aria-label={gt("Close panel")}>
                  <XIcon className="size-3.5" />
                </Button>
              </SharedTooltipTrigger>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden">
        {/* Park inactive Forums layer off-screen with visibility:visible so Electron macOS webviews neither blank nor intercept clicks. */}
        <div
          className="flex flex-col bg-background"
          style={
            activeTab === "forums"
              ? {
                  position: "absolute",
                  inset: 0,
                  zIndex: 10,
                  visibility: "visible",
                  pointerEvents: "auto",
                }
              : {
                  position: "absolute",
                  left: -100_000,
                  top: -100_000,
                  width: "100%",
                  height: "100%",
                  zIndex: 0,
                  visibility: "visible",
                  pointerEvents: "none",
                }
          }
          aria-hidden={activeTab !== "forums"}
        >
          <RadarForumsView active={activeTab === "forums"} />
        </div>

        {activeTab === "kms" ? (
          <div className="absolute inset-0 z-20 flex flex-col bg-background">
            <RadarKmsDigestView environmentId={environmentId} focusRequest={focusRequest} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function RadarForumsView({ active }: { readonly active: boolean }) {
  const gt = useGT();
  const [sites, setSites] = useState<ForumSite[]>(loadSavedSites);
  const [activeSiteId, setActiveSiteId] = useState<string>(() => {
    const initialSites = loadSavedSites();
    try {
      const saved = window.localStorage.getItem(RADAR_ACTIVE_SITE_STORAGE_KEY);
      if (saved && initialSites.some((s) => s.id === saved)) return saved;
    } catch {
      // Ignore storage errors.
    }
    return initialSites[0]?.id ?? "v2ex";
  });
  const [mountedSiteIds, setMountedSiteIds] = useState<string[]>(() => [activeSiteId]);
  const [navBySite, setNavBySite] = useState<Record<string, SiteNavState>>({});
  const [addressEdit, setAddressEdit] = useState<{
    readonly baseUrl: string;
    readonly value: string;
  } | null>(null);
  const [addingSite, setAddingSite] = useState(false);
  const [newSiteName, setNewSiteName] = useState("");
  const [newSiteUrl, setNewSiteUrl] = useState("");
  const webviewRefs = useRef<Record<string, RadarWebviewHandle | null>>({});

  const activeSite = sites.find((s) => s.id === activeSiteId) ?? sites[0] ?? null;
  const activeNav = activeSite ? navBySite[activeSite.id] : undefined;
  const activeDisplayUrl = activeNav?.url || activeSite?.url || "";
  const addressValue =
    addressEdit && addressEdit.baseUrl === activeDisplayUrl ? addressEdit.value : activeDisplayUrl;

  const persistSites = (nextSites: ForumSite[]) => {
    setSites(nextSites);
    try {
      window.localStorage.setItem(RADAR_SITES_STORAGE_KEY, JSON.stringify(nextSites));
    } catch {
      // Ignore storage errors.
    }
  };

  const selectSite = (siteId: string) => {
    setActiveSiteId(siteId);
    setAddressEdit(null);
    setMountedSiteIds((prev) => (prev.includes(siteId) ? prev : [...prev, siteId]));
    try {
      window.localStorage.setItem(RADAR_ACTIVE_SITE_STORAGE_KEY, siteId);
    } catch {
      // Ignore storage errors.
    }
  };

  const handleAddSite = (event: FormEvent) => {
    event.preventDefault();
    const url = normalizeSiteUrl(newSiteUrl);
    if (!url) return;
    let fallbackName = url;
    try {
      fallbackName = new URL(url).hostname.replace(/^www\./, "");
    } catch {
      // Keep raw string
    }
    const name = newSiteName.trim() || fallbackName;
    const id = `custom-${Date.now()}`;
    const nextSites = [...sites, { id, name, url }];
    persistSites(nextSites);
    setNewSiteName("");
    setNewSiteUrl("");
    setAddingSite(false);
    selectSite(id);
  };

  const handleRemoveSite = (siteId: string) => {
    if (sites.length <= 1) {
      toastManager.add({
        type: "info",
        title: gt("Keep at least one site"),
      });
      return;
    }
    const nextSites = sites.filter((s) => s.id !== siteId);
    persistSites(nextSites);
    setMountedSiteIds((prev) => prev.filter((id) => id !== siteId));
    delete webviewRefs.current[siteId];
    if (activeSiteId === siteId && nextSites[0]) {
      selectSite(nextSites[0].id);
    }
  };

  const handleResetSites = () => {
    const defaults = [...DEFAULT_FORUM_SITES];
    persistSites(defaults);
    const firstId = defaults[0]!.id;
    setMountedSiteIds([firstId]);
    selectSite(firstId);
  };

  const handleNavigateSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!activeSite) return;
    const url = normalizeSiteUrl(addressValue);
    if (!url) return;
    setAddressEdit(null);
    const wv = webviewRefs.current[activeSite.id];
    if (wv?.loadURL) {
      void wv.loadURL(url);
    } else if (wv) {
      wv.src = url;
    }
  };

  const handleBack = () => {
    if (!activeSite) return;
    webviewRefs.current[activeSite.id]?.goBack?.();
  };

  const handleForward = () => {
    if (!activeSite) return;
    webviewRefs.current[activeSite.id]?.goForward?.();
  };

  const handleReload = () => {
    if (!activeSite) return;
    webviewRefs.current[activeSite.id]?.reload?.();
  };

  const handleHome = () => {
    if (!activeSite) return;
    const wv = webviewRefs.current[activeSite.id];
    if (wv?.loadURL) {
      void wv.loadURL(activeSite.url);
    } else if (wv) {
      wv.src = activeSite.url;
    }
  };

  const updateSiteNav = (siteId: string, patch: Partial<SiteNavState>) => {
    setNavBySite((prev) => {
      const existing = prev[siteId] ?? {
        url: "",
        canGoBack: false,
        canGoForward: false,
        loading: false,
      };
      return {
        ...prev,
        [siteId]: { ...existing, ...patch },
      };
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-border/60 px-2 py-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {sites.map((site) => {
            const isSelected = activeSite?.id === site.id;
            return (
              <div
                key={site.id}
                className={cn(
                  "group inline-flex shrink-0 items-center rounded-md border text-xs transition-colors",
                  isSelected
                    ? "border-primary/40 bg-primary/10 text-foreground"
                    : "border-transparent bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <button
                  type="button"
                  onClick={() => selectSite(site.id)}
                  className="px-2 py-1 font-medium whitespace-nowrap"
                >
                  {site.name}
                </button>
                {sites.length > 1 ? (
                  <button
                    type="button"
                    onClick={() => handleRemoveSite(site.id)}
                    aria-label={gt("Remove {name}", { name: site.name })}
                    className="mr-1 rounded p-0.5 text-muted-foreground/60 opacity-0 transition-opacity hover:text-foreground group-hover:opacity-100"
                  >
                    <XIcon className="size-3" />
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
        <SharedTooltipTrigger
          render={<span className="inline-flex" />}
          label={gt("Add forum site")}
        >
          <Button
            size="xs"
            variant="ghost"
            onClick={() => setAddingSite((prev) => !prev)}
            aria-label={gt("Add forum site")}
          >
            <PlusIcon className="size-3.5" />
          </Button>
        </SharedTooltipTrigger>
      </div>

      {addingSite ? (
        <form
          onSubmit={handleAddSite}
          className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border/60 bg-muted/25 px-2.5 py-2"
        >
          <Input
            size="sm"
            placeholder={gt("Name (e.g. V2EX)")}
            value={newSiteName}
            onChange={(e) => setNewSiteName(e.target.value)}
            className="w-28"
          />
          <Input
            size="sm"
            placeholder="https://..."
            value={newSiteUrl}
            onChange={(e) => setNewSiteUrl(e.target.value)}
            className="min-w-36 flex-1"
            autoFocus
          />
          <Button type="submit" size="xs">
            {gt("Add")}
          </Button>
          <SharedTooltipTrigger
            render={<span className="inline-flex" />}
            label={gt("Reset default sites")}
          >
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={handleResetSites}
              aria-label={gt("Reset default sites")}
            >
              <RotateCcwIcon className="size-3" />
            </Button>
          </SharedTooltipTrigger>
        </form>
      ) : null}

      {isElectron && activeSite ? (
        <div className="flex shrink-0 items-center gap-1 border-b border-border/60 bg-muted/15 px-2 py-1">
          <Button
            size="xs"
            variant="ghost"
            disabled={!activeNav?.canGoBack}
            onClick={handleBack}
            aria-label={gt("Back")}
          >
            <ArrowLeftIcon className="size-3.5" />
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={!activeNav?.canGoForward}
            onClick={handleForward}
            aria-label={gt("Forward")}
          >
            <ArrowRightIcon className="size-3.5" />
          </Button>
          <Button size="xs" variant="ghost" onClick={handleReload} aria-label={gt("Reload")}>
            <RefreshCwIcon className={cn("size-3.5", activeNav?.loading && "animate-spin")} />
          </Button>
          <Button size="xs" variant="ghost" onClick={handleHome} aria-label={gt("Site home")}>
            <HomeIcon className="size-3.5" />
          </Button>
          <form onSubmit={handleNavigateSubmit} className="min-w-0 flex-1">
            <Input
              size="sm"
              value={addressValue}
              onChange={(e) => setAddressEdit({ baseUrl: activeDisplayUrl, value: e.target.value })}
              aria-label={gt("Address")}
            />
          </form>
          <SharedTooltipTrigger
            render={<span className="inline-flex" />}
            label={gt("Open in external browser")}
          >
            <Button
              size="xs"
              variant="ghost"
              onClick={() => openExternalLink(activeDisplayUrl)}
              aria-label={gt("Open in external browser")}
            >
              <ExternalLinkIcon className="size-3.5" />
            </Button>
          </SharedTooltipTrigger>
        </div>
      ) : null}

      {isElectron ? (
        <div className="relative min-h-0 flex-1 overflow-hidden bg-background">
          {sites
            .filter((site) => mountedSiteIds.includes(site.id))
            .map((site) => (
              <RadarSiteWebview
                key={site.id}
                site={site}
                active={active && activeSite?.id === site.id}
                onRef={(node) => {
                  webviewRefs.current[site.id] = node;
                }}
                onNavChange={(patch) => updateSiteNav(site.id, patch)}
              />
            ))}
        </div>
      ) : (
        <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
          <p className="text-xs text-muted-foreground">
            {gt(
              "Embedded logged-in browsing is available in the FineCode desktop app. Open a site in your browser below:",
            )}
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {sites.map((site) => (
              <button
                key={site.id}
                type="button"
                onClick={() => openExternalLink(site.url)}
                className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2.5 text-left transition-colors hover:bg-muted/50"
              >
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium">{site.name}</div>
                  <div className="truncate text-xs text-muted-foreground">{site.url}</div>
                </div>
                <ExternalLinkIcon className="size-3.5 shrink-0 text-muted-foreground" />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function RadarSiteWebview({
  site,
  active,
  onRef,
  onNavChange,
}: {
  readonly site: ForumSite;
  readonly active: boolean;
  readonly onRef: (node: RadarWebviewHandle | null) => void;
  readonly onNavChange: (patch: Partial<SiteNavState>) => void;
}) {
  const localRef = useRef<RadarWebviewHandle | null>(null);
  const handleNavChangeEvent = useEffectEvent(onNavChange);

  const setRef = (node: HTMLElement | null) => {
    const handle = node as RadarWebviewHandle | null;
    localRef.current = handle;
    onRef(handle);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribe to Electron webview navigation and loading lifecycle events.
  useEffect(() => {
    const wv = localRef.current;
    if (!wv) return;

    const syncNav = (overrideUrl?: string) => {
      let currentUrl = overrideUrl;
      if (!currentUrl) {
        try {
          currentUrl = wv.getURL?.();
        } catch {
          currentUrl = undefined;
        }
      }
      let canGoBack = false;
      let canGoForward = false;
      try {
        canGoBack = wv.canGoBack?.() ?? false;
        canGoForward = wv.canGoForward?.() ?? false;
      } catch {
        // Guest not ready yet.
      }
      handleNavChangeEvent({
        ...(currentUrl ? { url: currentUrl } : {}),
        canGoBack,
        canGoForward,
      });
    };

    const handleStartLoading = () => {
      handleNavChangeEvent({ loading: true });
    };
    const handleStopLoading = () => {
      handleNavChangeEvent({ loading: false });
      syncNav();
    };
    const handleNavigate = (event: Event) => {
      const navUrl = (event as Event & { readonly url?: string }).url;
      syncNav(navUrl);
    };

    wv.addEventListener("did-start-loading", handleStartLoading);
    wv.addEventListener("did-stop-loading", handleStopLoading);
    wv.addEventListener("did-navigate", handleNavigate);
    wv.addEventListener("did-navigate-in-page", handleNavigate);
    wv.addEventListener("dom-ready", handleStopLoading);

    return () => {
      wv.removeEventListener("did-start-loading", handleStartLoading);
      wv.removeEventListener("did-stop-loading", handleStopLoading);
      wv.removeEventListener("did-navigate", handleNavigate);
      wv.removeEventListener("did-navigate-in-page", handleNavigate);
      wv.removeEventListener("dom-ready", handleStopLoading);
    };
  }, []);

  return (
    <div
      className="bg-background"
      style={
        active
          ? {
              position: "absolute",
              inset: 0,
              zIndex: 10,
              visibility: "visible",
              pointerEvents: "auto",
            }
          : {
              position: "absolute",
              left: -100_000,
              top: -100_000,
              width: "100%",
              height: "100%",
              zIndex: 0,
              visibility: "visible",
              pointerEvents: "none",
            }
      }
      aria-hidden={!active}
    >
      <webview
        ref={setRef}
        src={site.url}
        partition={RADAR_WEBVIEW_PARTITION}
        // Electron requires string "true" for allowpopups on webview elements in React.
        {...({ allowpopups: "true" } as unknown as { readonly allowpopups?: boolean })}
        className="h-full w-full"
        style={{ width: "100%", height: "100%", display: "flex" }}
      />
    </div>
  );
}

function RadarKmsDigestView({
  environmentId,
  focusRequest,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly focusRequest: ReturnType<typeof useRadarPanelFocusRequest>;
}) {
  const gt = useGT();
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));

  const [overview, setOverview] = useState<FineKmsOverviewResult | null>(null);
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [probing, setProbing] = useState(false);
  const [searchingUsers, setSearchingUsers] = useState(false);
  const [manualConfigOverride, setManualConfigOverride] = useState<{
    readonly open: boolean;
    readonly afterRequestId: number;
  } | null>(null);
  const [manualDateSelection, setManualDateSelection] = useState<{
    readonly dateKey: string;
    readonly afterRequestId: number;
  } | null>(null);

  const [baseUrl, setBaseUrl] = useState("");
  const [tokenInput, setTokenInput] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [scanTime, setScanTime] = useState("09:30");
  const [includeComments, setIncludeComments] = useState(true);
  const [watchedUsers, setWatchedUsers] = useState<FineKmsWatchedUser[]>([]);
  const [userSearchQuery, setUserSearchQuery] = useState("");
  const [userSearchResults, setUserSearchResults] = useState<FineKmsWatchedUser[]>([]);
  const [probeMessage, setProbeMessage] = useState<{
    readonly ok: boolean;
    readonly text: string;
  } | null>(null);

  const focusRequestId = focusRequest?.requestId ?? 0;

  const showConfig =
    focusRequest &&
    focusRequest.openKmsConfig &&
    focusRequestId > (manualConfigOverride?.afterRequestId ?? 0)
      ? true
      : manualConfigOverride !== null
        ? manualConfigOverride.open
        : overview !== null && (!overview.config.baseUrl || !overview.config.hasToken);

  const activeDateKey =
    focusRequest &&
    focusRequest.kmsDateKey &&
    focusRequestId > (manualDateSelection?.afterRequestId ?? 0)
      ? focusRequest.kmsDateKey
      : manualDateSelection?.dateKey ||
        overview?.digests[0]?.dateKey ||
        overview?.yesterdayDateKey ||
        "";

  const setShowConfigOpen = (open: boolean) => {
    setManualConfigOverride({ open, afterRequestId: focusRequestId });
  };

  const selectDateKey = (dateKey: string) => {
    setManualDateSelection({ dateKey, afterRequestId: focusRequestId });
  };

  const applyOverview = (data: FineKmsOverviewResult, syncForm: boolean) => {
    setOverview(data);
    setKmsUnreadCount(data.unreadCount);
    if (syncForm) {
      setBaseUrl(data.config.baseUrl);
      setEnabled(data.config.enabled);
      setScanTime(data.config.scanTime);
      setIncludeComments(data.config.includeComments);
      setWatchedUsers([...data.config.watchedUsers]);
    }
  };

  const applyOverviewEvent = useEffectEvent((data: FineKmsOverviewResult, syncForm: boolean) => {
    applyOverview(data, syncForm);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fetch initial KMS overview and subscribe to server-side refresh events.
  useEffect(() => {
    if (!prepared) return;
    let cancelled = false;

    const run = async (syncForm: boolean) => {
      const outcome = await callKmsOverview(prepared, {});
      if (cancelled) return;
      if (!outcome.ok) {
        toastManager.add({
          type: "error",
          title: gt("Failed to load KMS digest"),
          description: outcome.error,
        });
        return;
      }
      applyOverviewEvent(outcome.value, syncForm);
    };

    void run(true);
    return () => {
      cancelled = true;
    };
  }, [gt, prepared]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribe to server-side KMS refresh bus events.
  useEffect(() => {
    if (!prepared) return;
    let cancelled = false;
    return subscribeKmsRefresh(() => {
      void callKmsOverview(prepared, {}).then((outcome) => {
        if (!cancelled && outcome.ok) {
          applyOverviewEvent(outcome.value, false);
        }
      });
    });
  }, [prepared]);

  const activeDigest: FineKmsDailyDigest | null =
    overview && activeDateKey
      ? (overview.digests.find(
          (d) => d.dateKey === activeDateKey && (d.endDateKey ?? null) !== null,
        ) ??
        overview.digests.find((d) => d.dateKey === activeDateKey) ??
        null)
      : null;

  const handleSaveConfig = async (andScanYesterday = false) => {
    if (!prepared) return;
    setSaving(true);
    const outcome = await callKmsUpdateConfig(prepared, {
      baseUrl: baseUrl.trim(),
      ...(tokenInput.trim().length > 0 ? { token: tokenInput.trim() } : {}),
      enabled,
      scanTime: scanTime.trim() || "09:30",
      includeComments,
      watchedUsers,
    });
    setSaving(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Failed to save KMS settings"),
        description: outcome.error,
      });
      return;
    }
    setTokenInput("");
    applyOverview(outcome.value, true);
    bumpKmsRefreshVersion();
    toastManager.add({
      type: "success",
      title: gt("KMS settings saved"),
    });

    if (andScanYesterday && outcome.value.config.watchedUsers.length > 0) {
      setShowConfigOpen(false);
      await handleScanDate(outcome.value.yesterdayDateKey);
    }
  };

  const handleClearToken = async () => {
    if (!prepared) return;
    setSaving(true);
    const outcome = await callKmsUpdateConfig(prepared, { clearToken: true });
    setSaving(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Failed to clear token"),
        description: outcome.error,
      });
      return;
    }
    setTokenInput("");
    applyOverview(outcome.value, true);
    bumpKmsRefreshVersion();
  };

  const handleProbe = async () => {
    if (!prepared) return;
    setProbing(true);
    setProbeMessage(null);
    const outcome = await callKmsProbe(prepared, {
      ...(baseUrl.trim() ? { baseUrl: baseUrl.trim() } : {}),
      ...(tokenInput.trim() ? { token: tokenInput.trim() } : {}),
    });
    setProbing(false);
    if (!outcome.ok) {
      setProbeMessage({ ok: false, text: outcome.error });
      return;
    }
    const res = outcome.value;
    if (res.ok) {
      setProbeMessage({
        ok: true,
        text: gt("Connected as {name} (@{user})", {
          name: res.viewerDisplayName ?? res.viewerUsername ?? "",
          user: res.viewerUsername ?? "",
        }),
      });
    } else {
      setProbeMessage({
        ok: false,
        text: res.message ?? gt("Connection failed"),
      });
    }
  };

  const handleSearchUsers = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!prepared) return;
    const query = userSearchQuery.trim();
    if (!query) return;
    setSearchingUsers(true);
    const outcome = await callKmsSearchUsers(prepared, { query });
    setSearchingUsers(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("User search failed"),
        description: outcome.error,
      });
      return;
    }
    setUserSearchResults([...outcome.value.users]);
    if (outcome.value.users.length === 0) {
      toastManager.add({
        type: "info",
        title: gt("No matching Confluence users found"),
      });
    }
  };

  const addWatchedUser = (user: FineKmsWatchedUser) => {
    setWatchedUsers((prev) => {
      if (prev.some((u) => u.username.toLowerCase() === user.username.toLowerCase())) {
        return prev;
      }
      return [...prev, user];
    });
  };

  const handleAddManualUsername = () => {
    const raw = userSearchQuery.trim();
    if (!raw) return;
    const names = raw
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const username of names) {
      addWatchedUser({ username, userKey: null, displayName: username });
    }
    setUserSearchQuery("");
    setUserSearchResults([]);
  };

  const removeWatchedUser = (username: string) => {
    setWatchedUsers((prev) =>
      prev.filter((u) => u.username.toLowerCase() !== username.toLowerCase()),
    );
  };

  const handleScanDate = async (dateKey?: string) => {
    if (!prepared) return;
    const targetDate = dateKey || activeDateKey || overview?.yesterdayDateKey;
    if (targetDate) {
      selectDateKey(targetDate);
    }
    setScanning(true);
    const outcome = await callKmsScanNow(
      prepared,
      targetDate ? { dateKey: targetDate, toNow: true } : { toNow: true },
    );
    setScanning(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("KMS scan failed"),
        description: outcome.error,
      });
      return;
    }
    applyOverview(outcome.value, false);
    const resolvedStart = targetDate ?? outcome.value.yesterdayDateKey;
    selectDateKey(resolvedStart);
    bumpKmsRefreshVersion();
    const scanned =
      outcome.value.digests.find(
        (d) => d.dateKey === resolvedStart && (d.endDateKey ?? null) !== null,
      ) ?? outcome.value.digests.find((d) => d.dateKey === resolvedStart);
    toastManager.add({
      type: "success",
      title: gt("Scan complete ({date})", {
        date: scanned?.endDateKey
          ? `${scanned.dateKey} ~ ${gt("now")}`
          : (scanned?.dateKey ?? resolvedStart),
      }),
      description: gt("{count} changes found.", { count: String(scanned?.totalChanges ?? 0) }),
    });
  };

  const handleMarkAllRead = async () => {
    if (!prepared) return;
    const outcome = await callKmsMarkRead(prepared, { markAll: true });
    if (!outcome.ok) return;
    applyOverview(outcome.value, false);
    bumpKmsRefreshVersion();
  };

  const todayDateKey = overview?.todayDateKey ?? "";
  const canScan =
    !scanning &&
    Boolean(overview?.config.baseUrl) &&
    Boolean(overview?.config.hasToken) &&
    (overview?.config.watchedUsers.length ?? 0) > 0;

  const quickRangePresets = todayDateKey
    ? [
        { label: gt("Since yesterday"), dateKey: overview!.yesterdayDateKey },
        { label: gt("Last 3 days"), dateKey: shiftDateKey(todayDateKey, -2) },
        { label: gt("Last 7 days"), dateKey: shiftDateKey(todayDateKey, -6) },
        { label: gt("Last 30 days"), dateKey: shiftDateKey(todayDateKey, -29) },
      ]
    : [];

  const sortedUserDigests = activeDigest
    ? [...activeDigest.users].sort((a, b) => {
        if (a.changes.length === 0 && b.changes.length > 0) return 1;
        if (a.changes.length > 0 && b.changes.length === 0) return -1;
        return b.changes.length - a.changes.length;
      })
    : [];

  if (!prepared) {
    return (
      <div className="flex flex-1 items-center justify-center p-4 text-xs text-muted-foreground">
        {gt("Connect to an environment to view KMS daily digests.")}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 border-b border-border/60">
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <div className="flex min-w-0 items-center gap-1.5">
            {!showConfig ? (
              <div className="inline-flex items-center gap-1.5">
                <span className="shrink-0 text-xs text-muted-foreground">{gt("From")}</span>
                <input
                  type="date"
                  value={activeDateKey}
                  max={todayDateKey || undefined}
                  onChange={(e) => {
                    if (e.target.value) selectDateKey(e.target.value);
                  }}
                  aria-label={gt("Start date")}
                  className="h-7 rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground focus:outline-none focus:ring-1 focus:ring-inset focus:ring-ring"
                />
                <span className="shrink-0 text-xs text-muted-foreground">{gt("to now")}</span>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 text-xs font-medium">
                <Settings2Icon className="size-3.5 text-muted-foreground" />
                <span>{gt("Confluence KMS settings")}</span>
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {!showConfig && (overview?.unreadCount ?? 0) > 0 ? (
              <SharedTooltipTrigger
                render={<span className="inline-flex" />}
                label={gt("Mark all read")}
              >
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={handleMarkAllRead}
                  aria-label={gt("Mark all read")}
                >
                  <CheckCheckIcon className="size-3.5" />
                </Button>
              </SharedTooltipTrigger>
            ) : null}
            {!showConfig ? (
              <Button
                size="xs"
                variant="outline"
                disabled={!canScan}
                onClick={() => void handleScanDate(activeDateKey)}
              >
                {scanning ? (
                  <Loader2Icon className="size-3.5 animate-spin" />
                ) : (
                  <RefreshCwIcon className="size-3.5" />
                )}
                <span>{gt("Scan")}</span>
              </Button>
            ) : null}
            <SharedTooltipTrigger
              render={<span className="inline-flex" />}
              label={gt("KMS settings")}
            >
              <Button
                size="xs"
                variant={showConfig ? "secondary" : "ghost"}
                onClick={() => setShowConfigOpen(!showConfig)}
                aria-label={gt("KMS settings")}
              >
                <Settings2Icon className="size-3.5" />
              </Button>
            </SharedTooltipTrigger>
          </div>
        </div>

        {!showConfig && quickRangePresets.length > 0 && canScan ? (
          <div className="flex items-center gap-1 overflow-x-auto px-3 pb-2">
            {quickRangePresets.map((preset) => {
              const isSelected = activeDateKey === preset.dateKey;
              return (
                <button
                  key={preset.dateKey}
                  type="button"
                  disabled={scanning}
                  onClick={() => void handleScanDate(preset.dateKey)}
                  className={cn(
                    "shrink-0 rounded-md border px-2 py-0.5 text-2xs font-medium transition-colors",
                    isSelected
                      ? "border-primary/40 bg-primary/10 text-foreground"
                      : "border-transparent bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {showConfig ? (
        <div className="flex-1 space-y-4 overflow-y-auto p-3">
          <div className="space-y-3 rounded-lg border border-border/70 bg-card/50 p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <KeyRoundIcon className="size-3.5 text-muted-foreground" />
                <span>{gt("Confluence 7.19 connection")}</span>
              </div>
              {overview?.config.status === "connected" ? (
                <Badge variant="outline">
                  <CheckCircle2Icon className="size-3 text-success" />
                  <span>{overview.config.viewerDisplayName ?? gt("Connected")}</span>
                </Badge>
              ) : overview?.config.status === "auth_expired" ? (
                <Badge variant="destructive">{gt("Token expired")}</Badge>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="kms-base-url">{gt("Confluence URL")}</Label>
              <Input
                id="kms-base-url"
                size="sm"
                placeholder="https://kms.yourcompany.com"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="kms-pat-token">{gt("Personal Access Token (PAT)")}</Label>
                {overview?.config.hasToken ? (
                  <button
                    type="button"
                    onClick={() => void handleClearToken()}
                    className="text-2xs text-muted-foreground hover:text-destructive"
                  >
                    {gt("Clear saved token")}
                  </button>
                ) : null}
              </div>
              <Input
                id="kms-pat-token"
                type="password"
                size="sm"
                placeholder={
                  overview?.config.hasToken
                    ? gt("Token saved (leave blank to keep current)")
                    : gt("Paste Confluence Personal Access Token")
                }
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
              />
            </div>

            {probeMessage ? (
              <div
                className={cn(
                  "flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs",
                  probeMessage.ok
                    ? "bg-success/10 text-success"
                    : "bg-destructive/10 text-destructive",
                )}
              >
                {probeMessage.ok ? (
                  <CheckCircle2Icon className="size-3.5 shrink-0" />
                ) : (
                  <AlertCircleIcon className="size-3.5 shrink-0" />
                )}
                <span className="break-all">{probeMessage.text}</span>
              </div>
            ) : null}

            <div className="flex items-center gap-2">
              <Button
                size="xs"
                variant="outline"
                disabled={probing}
                onClick={() => void handleProbe()}
              >
                {probing ? <Loader2Icon className="size-3.5 animate-spin" /> : null}
                <span>{gt("Test connection")}</span>
              </Button>
            </div>
          </div>

          <div className="space-y-2.5 rounded-lg border border-border/70 bg-card/50 p-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <ClockIcon className="size-3.5 text-muted-foreground" />
              <span>{gt("Daily scan schedule")}</span>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="rounded border-border"
                />
                <span>{gt("Auto-scan yesterday's changes daily")}</span>
              </label>

              <div className="inline-flex items-center gap-1.5">
                <span className="text-muted-foreground">{gt("At")}</span>
                <input
                  type="time"
                  value={scanTime}
                  onChange={(e) => setScanTime(e.target.value)}
                  className="h-7 rounded-md border border-border bg-background px-2 text-xs text-foreground"
                />
              </div>
            </div>

            <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs">
              <input
                type="checkbox"
                checked={includeComments}
                onChange={(e) => setIncludeComments(e.target.checked)}
                className="rounded border-border"
              />
              <span>{gt("Include page comments authored by watched users")}</span>
            </label>
          </div>

          <div className="space-y-2.5 rounded-lg border border-border/70 bg-card/50 p-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <UsersIcon className="size-3.5 text-muted-foreground" />
                <span>{gt("Watched users ({count})", { count: String(watchedUsers.length) })}</span>
              </div>
            </div>

            <form onSubmit={(e) => void handleSearchUsers(e)} className="flex items-center gap-1.5">
              <Input
                size="sm"
                placeholder={gt("Search name or type username...")}
                value={userSearchQuery}
                onChange={(e) => setUserSearchQuery(e.target.value)}
                className="flex-1"
              />
              <Button
                type="submit"
                size="xs"
                variant="outline"
                disabled={
                  searchingUsers ||
                  !userSearchQuery.trim() ||
                  !overview?.config.baseUrl ||
                  !overview?.config.hasToken
                }
              >
                {searchingUsers ? (
                  <Loader2Icon className="size-3.5 animate-spin" />
                ) : (
                  <SearchIcon className="size-3.5" />
                )}
                <span>{gt("Search")}</span>
              </Button>
              <SharedTooltipTrigger
                render={<span className="inline-flex" />}
                label={gt("Add directly as username")}
              >
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={!userSearchQuery.trim()}
                  onClick={handleAddManualUsername}
                  aria-label={gt("Add directly as username")}
                >
                  <UserPlusIcon className="size-3.5" />
                </Button>
              </SharedTooltipTrigger>
            </form>

            {userSearchResults.length > 0 ? (
              <div className="max-h-36 space-y-1 overflow-y-auto rounded-md border border-border/60 bg-background p-1.5">
                {userSearchResults.map((candidate) => {
                  const alreadyAdded = watchedUsers.some(
                    (u) => u.username.toLowerCase() === candidate.username.toLowerCase(),
                  );
                  return (
                    <button
                      key={candidate.username}
                      type="button"
                      disabled={alreadyAdded}
                      onClick={() => addWatchedUser(candidate)}
                      className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-xs hover:bg-muted disabled:opacity-50"
                    >
                      <span className="truncate font-medium">
                        {candidate.displayName}{" "}
                        <span className="font-normal text-muted-foreground">
                          @{candidate.username}
                        </span>
                      </span>
                      <span className="text-2xs text-primary">
                        {alreadyAdded ? gt("Added") : gt("Follow")}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}

            {watchedUsers.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {watchedUsers.map((user) => (
                  <span
                    key={user.username}
                    className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2.5 py-0.5 text-xs"
                  >
                    <span className="font-medium">{user.displayName}</span>
                    {user.displayName !== user.username ? (
                      <span className="text-muted-foreground">@{user.username}</span>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => removeWatchedUser(user.username)}
                      aria-label={gt("Remove {name}", { name: user.displayName })}
                      className="ml-0.5 rounded-full p-0.5 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2Icon className="size-3" />
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                {gt("No watched users yet. Search by name or enter usernames directly.")}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button size="xs" variant="ghost" onClick={() => setShowConfigOpen(false)}>
              {gt("Cancel")}
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={saving}
              onClick={() => void handleSaveConfig(false)}
            >
              {saving ? <Loader2Icon className="size-3.5 animate-spin" /> : null}
              <span>{gt("Save")}</span>
            </Button>
            <Button
              size="xs"
              disabled={saving || scanning || watchedUsers.length === 0 || !baseUrl.trim()}
              onClick={() => void handleSaveConfig(true)}
            >
              {saving || scanning ? <Loader2Icon className="size-3.5 animate-spin" /> : null}
              <span>{gt("Save & scan yesterday")}</span>
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-3">
          {overview?.config.lastError ? (
            <div className="mb-3 flex items-start justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <div className="flex items-start gap-1.5">
                <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" />
                <span className="break-all">{overview.config.lastError}</span>
              </div>
              <Button size="xs" variant="ghost" onClick={() => setShowConfigOpen(true)}>
                {gt("Settings")}
              </Button>
            </div>
          ) : null}

          {!overview ? (
            <div className="flex items-center justify-center py-10 text-xs text-muted-foreground">
              <Loader2Icon className="mr-1.5 size-4 animate-spin" />
              <span>{gt("Loading...")}</span>
            </div>
          ) : !overview.config.baseUrl || !overview.config.hasToken ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
              <CompassIcon className="size-8 text-muted-foreground/50" />
              <div className="text-sm font-medium">{gt("Configure Confluence KMS")}</div>
              <p className="max-w-xs text-xs text-muted-foreground">
                {gt(
                  "Enter your Confluence 7.19 URL, PAT token, and watched users to receive daily change digests.",
                )}
              </p>
              <Button size="xs" onClick={() => setShowConfigOpen(true)}>
                <Settings2Icon className="size-3.5" />
                <span>{gt("Open settings")}</span>
              </Button>
            </div>
          ) : overview.config.watchedUsers.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
              <UsersIcon className="size-8 text-muted-foreground/50" />
              <div className="text-sm font-medium">{gt("No watched users yet")}</div>
              <p className="max-w-xs text-xs text-muted-foreground">
                {gt("Add teammates in settings to track their daily Confluence edits.")}
              </p>
              <Button size="xs" onClick={() => setShowConfigOpen(true)}>
                <UserPlusIcon className="size-3.5" />
                <span>{gt("Add watched users")}</span>
              </Button>
            </div>
          ) : !activeDigest ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
              <ClockIcon className="size-8 text-muted-foreground/50" />
              <div className="text-sm font-medium">
                {gt("No report yet for {date}", { date: activeDateKey })}
              </div>
              <p className="max-w-xs text-xs text-muted-foreground">
                {overview.config.enabled
                  ? gt("Auto-scans daily at {time}. You can also trigger a scan right now.", {
                      time: overview.config.scanTime,
                    })
                  : gt("Auto-scan is disabled. Click Scan to check this date.")}
              </p>
              <Button
                size="xs"
                disabled={scanning}
                onClick={() => void handleScanDate(activeDateKey)}
              >
                {scanning ? (
                  <Loader2Icon className="size-3.5 animate-spin" />
                ) : (
                  <RefreshCwIcon className="size-3.5" />
                )}
                <span>{gt("Scan {date}", { date: activeDateKey })}</span>
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/25 px-3 py-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">
                    {activeDigest.endDateKey
                      ? `${activeDigest.dateKey} ~ ${gt("now")}`
                      : activeDigest.dateKey}
                  </span>
                  <span className="text-muted-foreground">
                    {gt("{count} changes", { count: String(activeDigest.totalChanges) })}
                  </span>
                  {activeDigest.pageCreatedCount > 0 ? (
                    <Badge variant="outline">
                      {gt("Created {n}", { n: String(activeDigest.pageCreatedCount) })}
                    </Badge>
                  ) : null}
                  {activeDigest.pageUpdatedCount > 0 ? (
                    <Badge variant="outline">
                      {gt("Updated {n}", { n: String(activeDigest.pageUpdatedCount) })}
                    </Badge>
                  ) : null}
                  {activeDigest.commentCount > 0 ? (
                    <Badge variant="outline">
                      {gt("Comments {n}", { n: String(activeDigest.commentCount) })}
                    </Badge>
                  ) : null}
                </div>
                <span className="text-2xs text-muted-foreground">
                  {gt("Scanned {time}", { time: formatDateTimeShort(activeDigest.scannedAt) })}
                </span>
              </div>

              {sortedUserDigests.map((userDigest) => (
                <div
                  key={userDigest.username}
                  className="overflow-hidden rounded-lg border border-border/70 bg-card/40"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-border/50 bg-muted/20 px-3 py-1.5">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-2xs font-semibold text-primary">
                        {userDigest.displayName.slice(0, 1).toUpperCase()}
                      </span>
                      <span className="truncate text-xs font-semibold">
                        {userDigest.displayName}
                      </span>
                      {userDigest.displayName !== userDigest.username ? (
                        <span className="truncate text-2xs text-muted-foreground">
                          @{userDigest.username}
                        </span>
                      ) : null}
                    </div>
                    <span className="shrink-0 text-2xs text-muted-foreground">
                      {userDigest.changes.length > 0
                        ? gt("{count} updates", { count: String(userDigest.changes.length) })
                        : gt("No updates")}
                    </span>
                  </div>

                  {userDigest.changes.length > 0 ? (
                    <div className="divide-y divide-border/40">
                      {userDigest.changes.map((item) => (
                        <KmsChangeRow key={item.id} item={item} />
                      ))}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function KmsChangeRow({ item }: { readonly item: FineKmsChangeItem }) {
  const gt = useGT();
  const versionBadge =
    item.kind === "created"
      ? gt("Created")
      : item.kind === "commented"
        ? gt("Comment")
        : item.fromVersion !== null && item.toVersion !== null
          ? `v${item.fromVersion}→v${item.toVersion}`
          : gt("Updated");

  const Icon =
    item.kind === "created"
      ? FilePlus2Icon
      : item.kind === "commented"
        ? MessageSquareIcon
        : FileEditIcon;

  const badgeTone =
    item.kind === "created"
      ? "bg-success/12 text-success"
      : item.kind === "commented"
        ? "bg-warning/12 text-warning"
        : "bg-info/12 text-info";

  return (
    <div className="space-y-1 px-3 py-2 transition-colors hover:bg-muted/20">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-start gap-1.5">
          <span
            className={cn(
              "mt-0.5 inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-3xs font-medium",
              badgeTone,
            )}
          >
            <Icon className="size-3" />
            <span>{versionBadge}</span>
            {item.kind === "updated" && item.editCount > 1 ? <span>({item.editCount})</span> : null}
          </span>
          <button
            type="button"
            onClick={() => openExternalLink(item.pageUrl)}
            className="min-w-0 text-left text-xs font-medium text-foreground hover:text-primary hover:underline"
          >
            {item.title}
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <span className="text-3xs tabular-nums text-muted-foreground">
            {formatDateTimeShort(item.lastEditedAt)}
          </span>
          {item.diffUrl ? (
            <SharedTooltipTrigger
              render={<span className="inline-flex" />}
              label={gt("View version comparison in Confluence")}
            >
              <button
                type="button"
                onClick={() => openExternalLink(item.diffUrl!)}
                className="inline-flex items-center gap-0.5 rounded border border-border/70 px-1.5 py-0.5 text-3xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
              >
                <GitCompareIcon className="size-3" />
                <span>{gt("Diff")}</span>
              </button>
            </SharedTooltipTrigger>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pl-0.5 text-2xs text-muted-foreground">
        {item.spaceName ? (
          <span className="rounded bg-muted/60 px-1.5 py-0.25">{item.spaceName}</span>
        ) : null}
        {item.versionMessages.length > 0 ? (
          <span className="truncate">
            {gt("Note: {note}", { note: item.versionMessages.join(" / ") })}
          </span>
        ) : null}
      </div>

      {item.commentExcerpt ? (
        <p className="line-clamp-2 rounded bg-muted/35 px-2 py-1 text-2xs text-muted-foreground">
          {item.commentExcerpt}
        </p>
      ) : null}
    </div>
  );
}
