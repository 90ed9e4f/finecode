import type {
  EnvironmentId,
  FineJiraThreadBinding,
  ProjectId,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

export interface NewPluginWizardOpenState {
  readonly open: boolean;
  readonly environmentId: EnvironmentId | null;
}

let state: NewPluginWizardOpenState = {
  open: false,
  environmentId: null,
};

const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

export function openNewPluginWizard(environmentId: EnvironmentId | null = null): void {
  state = { open: true, environmentId };
  emit();
}

export function closeNewPluginWizard(): void {
  if (!state.open) return;
  state = { open: false, environmentId: null };
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): NewPluginWizardOpenState {
  return state;
}

export function useNewPluginWizardState(): NewPluginWizardOpenState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export type JiraWorkbenchTab = "tasks" | "rules" | "accounts";
export type JiraWorkbenchMode = "bug" | "feature";

export interface JiraWorkbenchOpenOptions {
  readonly mode?: JiraWorkbenchMode;
  readonly tab?: JiraWorkbenchTab;
  readonly environmentId?: EnvironmentId | null;
  readonly projectId?: ProjectId | null;
  readonly selectedIssue?: { readonly accountId: string; readonly issueKey: string } | null;
  readonly openCreateFromChat?: boolean;
  readonly sourceThreadRef?: ScopedThreadRef | null;
}

export interface JiraWorkbenchOpenState {
  readonly open: boolean;
  readonly mode: JiraWorkbenchMode;
  readonly tab: JiraWorkbenchTab;
  readonly environmentId: EnvironmentId | null;
  readonly projectId: ProjectId | null;
  readonly selectedIssue: { readonly accountId: string; readonly issueKey: string } | null;
}

export interface JiraPanelFocusRequest {
  readonly requestId: number;
  readonly mode: JiraWorkbenchMode;
  readonly tab: JiraWorkbenchTab;
  readonly projectId: ProjectId | null;
  readonly selectedIssue: { readonly accountId: string; readonly issueKey: string } | null;
  readonly openCreateFromChat?: boolean;
  readonly sourceThreadRef?: ScopedThreadRef | null;
}

let jiraState: JiraWorkbenchOpenState = {
  open: false,
  mode: "bug",
  tab: "tasks",
  environmentId: null,
  projectId: null,
  selectedIssue: null,
};

let jiraPanelFocus: JiraPanelFocusRequest | null = null;
let jiraFocusCounter = 0;
let jiraUnreadCount = 0;
let featureUnreadCount = 0;

const jiraListeners = new Set<() => void>();
const jiraRefreshListeners = new Set<() => void>();
const jiraPanelHosts = new Set<(options: JiraPanelFocusRequest) => boolean>();

function emitJira() {
  for (const listener of jiraListeners) {
    listener();
  }
}

/**
 * Registers an active chat view as the right-panel host for the Jira tab.
 * While mounted, `openJiraWorkbench` opens the right-side "Bug fix" tab instead of a modal dialog.
 */
export function registerJiraPanelHost(
  handler: (request: JiraPanelFocusRequest) => boolean,
): () => void {
  jiraPanelHosts.add(handler);
  return () => {
    jiraPanelHosts.delete(handler);
  };
}

export function openJiraWorkbench(options?: JiraWorkbenchOpenOptions): void {
  const focusRequest: JiraPanelFocusRequest = {
    requestId: ++jiraFocusCounter,
    mode: options?.mode ?? "bug",
    tab: options?.tab ?? "tasks",
    projectId: options?.projectId ?? null,
    selectedIssue: options?.selectedIssue ?? null,
    ...(options?.openCreateFromChat ? { openCreateFromChat: true } : {}),
    ...(options?.sourceThreadRef ? { sourceThreadRef: options.sourceThreadRef } : {}),
  };
  jiraPanelFocus = focusRequest;

  let handledByPanel = false;
  for (const host of jiraPanelHosts) {
    if (host(focusRequest)) {
      handledByPanel = true;
      break;
    }
  }
  if (handledByPanel) {
    if (jiraState.open) {
      jiraState = {
        open: false,
        mode: jiraState.mode,
        tab: jiraState.tab,
        environmentId: jiraState.environmentId,
        projectId: jiraState.projectId,
        selectedIssue: jiraState.selectedIssue,
      };
    }
    emitJira();
    return;
  }

  jiraState = {
    open: true,
    mode: focusRequest.mode,
    tab: focusRequest.tab,
    environmentId: options?.environmentId ?? null,
    projectId: focusRequest.projectId,
    selectedIssue: focusRequest.selectedIssue,
  };
  emitJira();
}

export function openFeatureDevWorkbench(options?: Omit<JiraWorkbenchOpenOptions, "mode">): void {
  openJiraWorkbench({ ...options, mode: "feature" });
}

export function openFeatureCreateFromChat(
  options?: Omit<JiraWorkbenchOpenOptions, "mode" | "tab" | "openCreateFromChat">,
): void {
  openJiraWorkbench({
    ...options,
    mode: "feature",
    tab: "tasks",
    openCreateFromChat: true,
  });
}

/**
 * Atomically consumes a one-shot `openCreateFromChat` request so remounts or thread switches
 * can never replay the composer auto-fill into other threads.
 */
export function consumeJiraCreateFromChatRequest(requestId: number): boolean {
  if (
    !jiraPanelFocus ||
    jiraPanelFocus.requestId !== requestId ||
    !jiraPanelFocus.openCreateFromChat
  ) {
    return false;
  }
  jiraPanelFocus = {
    ...jiraPanelFocus,
    openCreateFromChat: false,
  };
  emitJira();
  return true;
}

export function closeJiraWorkbench(): void {
  if (!jiraState.open) return;
  jiraState = { ...jiraState, open: false };
  emitJira();
}

export function setJiraUnreadCount(count: number): void {
  const normalized = Math.max(0, Math.floor(count));
  if (normalized === jiraUnreadCount) return;
  jiraUnreadCount = normalized;
  emitJira();
}

export function setFeatureUnreadCount(count: number): void {
  const normalized = Math.max(0, Math.floor(count));
  if (normalized === featureUnreadCount) return;
  featureUnreadCount = normalized;
  emitJira();
}

export function bumpJiraRefreshVersion(): void {
  for (const listener of jiraRefreshListeners) {
    listener();
  }
}

export function subscribeJiraRefresh(listener: () => void): () => void {
  jiraRefreshListeners.add(listener);
  return () => {
    jiraRefreshListeners.delete(listener);
  };
}

function subscribeJira(listener: () => void): () => void {
  jiraListeners.add(listener);
  return () => {
    jiraListeners.delete(listener);
  };
}

export function useJiraWorkbenchState(): JiraWorkbenchOpenState {
  return useSyncExternalStore(
    subscribeJira,
    () => jiraState,
    () => jiraState,
  );
}

export function useJiraPanelFocusRequest(): JiraPanelFocusRequest | null {
  return useSyncExternalStore(
    subscribeJira,
    () => jiraPanelFocus,
    () => jiraPanelFocus,
  );
}

export function useJiraUnreadCount(): number {
  return useSyncExternalStore(
    subscribeJira,
    () => jiraUnreadCount,
    () => jiraUnreadCount,
  );
}

export function useFeatureUnreadCount(): number {
  return useSyncExternalStore(
    subscribeJira,
    () => featureUnreadCount,
    () => featureUnreadCount,
  );
}

let jiraThreadBindingsByThreadId: ReadonlyMap<ThreadId, FineJiraThreadBinding> = new Map();
let jiraThreadBindingsSignature = "";
const jiraThreadBindingsListeners = new Set<() => void>();

function emitJiraThreadBindings() {
  for (const listener of jiraThreadBindingsListeners) {
    listener();
  }
}

function subscribeJiraThreadBindings(listener: () => void): () => void {
  jiraThreadBindingsListeners.add(listener);
  return () => {
    jiraThreadBindingsListeners.delete(listener);
  };
}

export function setJiraThreadBindings(bindings: ReadonlyArray<FineJiraThreadBinding>): void {
  const signature = bindings
    .map(
      (b) =>
        `${b.threadId}:${b.accountId}:${b.issueKey}:${b.summary ?? ""}:${b.workflowKind ?? ""}`,
    )
    .toSorted()
    .join("|");
  if (signature === jiraThreadBindingsSignature) return;
  jiraThreadBindingsSignature = signature;
  const next = new Map<ThreadId, FineJiraThreadBinding>();
  for (const binding of bindings) {
    next.set(binding.threadId, binding);
  }
  jiraThreadBindingsByThreadId = next;
  emitJiraThreadBindings();
}

export function getThreadJiraBinding(
  threadId: ThreadId | null | undefined,
): FineJiraThreadBinding | null {
  if (!threadId) return null;
  return jiraThreadBindingsByThreadId.get(threadId) ?? null;
}

export function useThreadJiraBinding(
  threadId: ThreadId | null | undefined,
): FineJiraThreadBinding | null {
  return useSyncExternalStore(
    subscribeJiraThreadBindings,
    () => (threadId ? (jiraThreadBindingsByThreadId.get(threadId) ?? null) : null),
    () => (threadId ? (jiraThreadBindingsByThreadId.get(threadId) ?? null) : null),
  );
}

export interface BindJiraThreadDialogState {
  readonly open: boolean;
  readonly environmentId: EnvironmentId | null;
  readonly threadId: ThreadId | null;
  readonly projectId: ProjectId | null;
}

let bindJiraDialogState: BindJiraThreadDialogState = {
  open: false,
  environmentId: null,
  threadId: null,
  projectId: null,
};
const bindJiraDialogListeners = new Set<() => void>();

function emitBindJiraDialog() {
  for (const listener of bindJiraDialogListeners) {
    listener();
  }
}

function subscribeBindJiraDialog(listener: () => void): () => void {
  bindJiraDialogListeners.add(listener);
  return () => {
    bindJiraDialogListeners.delete(listener);
  };
}

export function openBindJiraThreadDialog(options: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectId?: ProjectId | null;
}): void {
  bindJiraDialogState = {
    open: true,
    environmentId: options.environmentId,
    threadId: options.threadId,
    projectId: options.projectId ?? null,
  };
  emitBindJiraDialog();
}

export function closeBindJiraThreadDialog(): void {
  if (!bindJiraDialogState.open) return;
  bindJiraDialogState = {
    open: false,
    environmentId: null,
    threadId: null,
    projectId: null,
  };
  emitBindJiraDialog();
}

export function useBindJiraThreadDialogState(): BindJiraThreadDialogState {
  return useSyncExternalStore(
    subscribeBindJiraDialog,
    () => bindJiraDialogState,
    () => bindJiraDialogState,
  );
}

export type RadarPanelTab = "forums" | "kms";

export interface RadarPanelOpenOptions {
  readonly tab?: RadarPanelTab;
  readonly kmsDateKey?: string | null;
  readonly openKmsConfig?: boolean;
}

export interface RadarPanelFocusRequest {
  readonly requestId: number;
  readonly tab: RadarPanelTab;
  readonly kmsDateKey: string | null;
  readonly openKmsConfig: boolean;
}

const RADAR_DOCK_WIDTH_STORAGE_KEY = "finecode:radar:dock-width:v1";
const DEFAULT_RADAR_DOCK_WIDTH = 520;
const MIN_RADAR_DOCK_WIDTH = 360;
const MIN_RADAR_MAIN_CONTENT_WIDTH = 360;

export function getRadarDockWidthCss(width: number): string {
  const normalized = Math.max(MIN_RADAR_DOCK_WIDTH, Math.round(width));
  return `clamp(${MIN_RADAR_DOCK_WIDTH}px, ${normalized}px, max(${MIN_RADAR_DOCK_WIDTH}px, calc(100vw - ${MIN_RADAR_MAIN_CONTENT_WIDTH}px)))`;
}

export function getRadarDockOffsetCss(dock: RadarDockState): string | null {
  if (!dock.open || dock.maximized) return null;
  return getRadarDockWidthCss(dock.width);
}

function readInitialRadarDockWidth(): number {
  if (typeof window === "undefined") return DEFAULT_RADAR_DOCK_WIDTH;
  try {
    const raw = window.localStorage.getItem(RADAR_DOCK_WIDTH_STORAGE_KEY);
    if (!raw) return DEFAULT_RADAR_DOCK_WIDTH;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= MIN_RADAR_DOCK_WIDTH
      ? Math.round(parsed)
      : DEFAULT_RADAR_DOCK_WIDTH;
  } catch {
    return DEFAULT_RADAR_DOCK_WIDTH;
  }
}

export interface RadarDockState {
  readonly open: boolean;
  readonly mounted: boolean;
  readonly maximized: boolean;
  readonly width: number;
}

let radarDockState: RadarDockState = {
  open: false,
  mounted: false,
  maximized: false,
  width: readInitialRadarDockWidth(),
};
let radarPanelFocus: RadarPanelFocusRequest | null = null;
let radarFocusCounter = 0;
let kmsUnreadCount = 0;

const radarListeners = new Set<() => void>();
const radarOpenListeners = new Set<() => void>();
const kmsRefreshListeners = new Set<() => void>();

function emitRadar() {
  for (const listener of radarListeners) {
    listener();
  }
}

export function isRadarPanelOpen(): boolean {
  return radarDockState.open;
}

export function registerOnRadarPanelOpen(listener: () => void): () => void {
  radarOpenListeners.add(listener);
  return () => {
    radarOpenListeners.delete(listener);
  };
}

export function openRadarPanel(options?: RadarPanelOpenOptions): void {
  if (options?.tab !== undefined || options?.kmsDateKey !== undefined || options?.openKmsConfig) {
    radarPanelFocus = {
      requestId: ++radarFocusCounter,
      tab: options.tab ?? "forums",
      kmsDateKey: options.kmsDateKey ?? null,
      openKmsConfig: options.openKmsConfig ?? false,
    };
  }
  for (const listener of radarOpenListeners) {
    listener();
  }
  radarDockState = {
    ...radarDockState,
    open: true,
    mounted: true,
  };
  emitRadar();
}

export function setRadarDockWidth(width: number, persist = false): void {
  const normalized = Math.max(MIN_RADAR_DOCK_WIDTH, Math.round(width));
  if (persist && typeof window !== "undefined") {
    try {
      window.localStorage.setItem(RADAR_DOCK_WIDTH_STORAGE_KEY, String(normalized));
    } catch {
      // Ignore storage errors.
    }
  }
  if (normalized === radarDockState.width) return;
  radarDockState = {
    ...radarDockState,
    width: normalized,
  };
  emitRadar();
}

export function closeRadarPanel(): void {
  if (!radarDockState.open) return;
  radarDockState = {
    ...radarDockState,
    open: false,
    maximized: false,
  };
  emitRadar();
}

export function toggleRadarPanel(): void {
  if (radarDockState.open) {
    closeRadarPanel();
    return;
  }
  openRadarPanel();
}

export function toggleRadarPanelMaximized(): void {
  if (!radarDockState.open) return;
  radarDockState = {
    ...radarDockState,
    maximized: !radarDockState.maximized,
  };
  emitRadar();
}

export function setKmsUnreadCount(count: number): void {
  const normalized = Math.max(0, Math.floor(count));
  if (normalized === kmsUnreadCount) return;
  kmsUnreadCount = normalized;
  emitRadar();
}

export function bumpKmsRefreshVersion(): void {
  for (const listener of kmsRefreshListeners) {
    listener();
  }
}

export function subscribeKmsRefresh(listener: () => void): () => void {
  kmsRefreshListeners.add(listener);
  return () => {
    kmsRefreshListeners.delete(listener);
  };
}

function subscribeRadar(listener: () => void): () => void {
  radarListeners.add(listener);
  return () => {
    radarListeners.delete(listener);
  };
}

export function useRadarDockState(): RadarDockState {
  return useSyncExternalStore(
    subscribeRadar,
    () => radarDockState,
    () => radarDockState,
  );
}

export function useRadarPanelFocusRequest(): RadarPanelFocusRequest | null {
  return useSyncExternalStore(
    subscribeRadar,
    () => radarPanelFocus,
    () => radarPanelFocus,
  );
}

export function useKmsUnreadCount(): number {
  return useSyncExternalStore(
    subscribeRadar,
    () => kmsUnreadCount,
    () => kmsUnreadCount,
  );
}

const pluginHostPanelHosts = new Set<() => boolean>();

/**
 * Registers an active chat view as the right-panel host for the Host debug tab.
 */
export function registerPluginHostPanelHost(handler: () => boolean): () => void {
  pluginHostPanelHosts.add(handler);
  return () => {
    pluginHostPanelHosts.delete(handler);
  };
}

export function openPluginHostPanel(): boolean {
  for (const host of pluginHostPanelHosts) {
    if (host()) return true;
  }
  return false;
}

let selfIterationPendingCount = 0;
const selfIterationListeners = new Set<() => void>();
const selfIterationRefreshListeners = new Set<() => void>();

function emitSelfIteration(): void {
  for (const listener of selfIterationListeners) {
    listener();
  }
}

export function setSelfIterationPendingCount(count: number): void {
  const normalized = Math.max(0, Math.floor(count));
  if (normalized === selfIterationPendingCount) return;
  selfIterationPendingCount = normalized;
  emitSelfIteration();
}

export function useSelfIterationPendingCount(): number {
  return useSyncExternalStore(
    (listener) => {
      selfIterationListeners.add(listener);
      return () => {
        selfIterationListeners.delete(listener);
      };
    },
    () => selfIterationPendingCount,
    () => selfIterationPendingCount,
  );
}

export function bumpSelfIterationRefreshVersion(): void {
  for (const listener of selfIterationRefreshListeners) {
    listener();
  }
}

export function subscribeSelfIterationRefresh(listener: () => void): () => void {
  selfIterationRefreshListeners.add(listener);
  return () => {
    selfIterationRefreshListeners.delete(listener);
  };
}
