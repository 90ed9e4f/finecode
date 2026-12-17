import {
  BugIcon,
  CompassIcon,
  FolderGit2Icon,
  GitBranchIcon,
  PanelBottomIcon,
  PanelRightIcon,
  PlugZapIcon,
  SquareMenuIcon,
  Maximize2Icon,
  Minimize2Icon,
} from "lucide-react";
import { useGT } from "gt-react";
import { memo, type ReactNode, useLayoutEffect, useRef } from "react";

import { cn } from "~/lib/utils";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { requestWorkspaceContentFocus } from "~/lib/workspaceFocus";

import type { ThreadPanelPresentation } from "../../rightPanelLayout";
import { PopoverCreateHandle, PopoverTrigger } from "../ui/popover";
import { useMobileSidebarSheetMounted } from "../ui/sidebar";
import { Toggle } from "../ui/toggle";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  closeRadarPanel,
  getRadarDockOffsetCss,
  toggleRadarPanel,
  useFeatureUnreadCount,
  useJiraUnreadCount,
  useKmsUnreadCount,
  useRadarDockState,
} from "../finecode/finecodeBus";
import { preloadThreadTerminalDrawer } from "../PersistentThreadTerminals";

/** Matches the right inset of `ThreadPanelHeaderControl`. */
const THREAD_PANEL_HEADER_INSET_PX = 12;

export interface PanelLayoutControlsProps {
  showThreadPanelControl?: boolean;
  showTerminalControl?: boolean;
  showRightPanelControl?: boolean;
  terminalAvailable: boolean;
  terminalOpen: boolean;
  terminalShortcutLabel: string | null;
  threadPanelOpen: boolean;
  threadPanelPresentation: ThreadPanelPresentation;
  threadPanelPopoverHandle?: ReturnType<typeof PopoverCreateHandle>;
  threadPanelShortcutLabel: string | null;
  rightPanelAvailable: boolean;
  rightPanelOpen: boolean;
  rightPanelShortcutLabel: string | null;
  rightPanelUnavailableLabel?: string;
  jiraPanelOpen?: boolean;
  onToggleJiraPanel?: (() => void) | undefined;
  featureDevPanelOpen?: boolean;
  onToggleFeatureDevPanel?: (() => void) | undefined;
  pluginHostPanelOpen?: boolean;
  onTogglePluginHostPanel?: (() => void) | undefined;
  gitWorkspacePanelOpen?: boolean;
  onToggleGitWorkspacePanel?: (() => void) | undefined;
  onToggleTerminal: () => void;
  onToggleThreadPanel: () => void;
  onToggleRightPanel: () => void;
}

export const PanelLayoutControls = memo(function PanelLayoutControls({
  showThreadPanelControl = true,
  showTerminalControl = true,
  showRightPanelControl = true,
  terminalAvailable,
  terminalOpen,
  terminalShortcutLabel,
  threadPanelOpen,
  threadPanelPresentation,
  threadPanelPopoverHandle,
  threadPanelShortcutLabel,
  rightPanelAvailable,
  rightPanelOpen,
  rightPanelShortcutLabel,
  rightPanelUnavailableLabel,
  jiraPanelOpen = false,
  onToggleJiraPanel,
  featureDevPanelOpen = false,
  onToggleFeatureDevPanel,
  pluginHostPanelOpen = false,
  onTogglePluginHostPanel,
  gitWorkspacePanelOpen = false,
  onToggleGitWorkspacePanel,
  onToggleTerminal,
  onToggleThreadPanel,
  onToggleRightPanel,
}: PanelLayoutControlsProps) {
  const gt = useGT();
  const jiraUnreadCount = useJiraUnreadCount();
  const featureUnreadCount = useFeatureUnreadCount();
  const kmsUnreadCount = useKmsUnreadCount();
  const radarDock = useRadarDockState();
  const anyRightPanelOpen = rightPanelOpen || radarDock.open;
  const rightPanelToggleAvailable = rightPanelAvailable || radarDock.open;
  const ownerDocument = useOwnerWindow().document;
  const closeFromPanelByPointer = useRef(false);
  const threadPanelToggle = (
    <Toggle
      className="relative shrink-0 [-webkit-app-region:no-drag]"
      pressed={threadPanelOpen}
      onPressedChange={threadPanelPresentation === "popover" ? undefined : onToggleThreadPanel}
      aria-label={gt`Toggle thread details panel`}
      variant="ghost"
      size="sm"
    >
      <SquareMenuIcon className="size-4" />
    </Toggle>
  );
  const threadPanelControl = (
    <SharedTooltipTrigger
      render={<span className="flex shrink-0" data-thread-panel-toggle />}
      label={
        threadPanelShortcutLabel
          ? gt`Toggle thread details (${{ shortcut: threadPanelShortcutLabel }})`
          : gt`Toggle thread details`
      }
      side="bottom"
    >
      {threadPanelPresentation === "popover" ? (
        <PopoverTrigger handle={threadPanelPopoverHandle} render={threadPanelToggle} />
      ) : (
        threadPanelToggle
      )}
    </SharedTooltipTrigger>
  );

  return (
    <div
      className="flex h-full shrink-0 items-center gap-1 [-webkit-app-region:no-drag]"
      data-panel-layout-controls
    >
      {showThreadPanelControl ? threadPanelControl : null}
      {showTerminalControl ? (
        <SharedTooltipTrigger
          render={<span className="flex shrink-0" />}
          label={
            terminalAvailable
              ? terminalShortcutLabel
                ? gt`Toggle terminal drawer (${{ shortcut: terminalShortcutLabel }})`
                : gt`Toggle terminal drawer`
              : gt`Terminal drawer is unavailable`
          }
          side="bottom"
        >
          <Toggle
            className="shrink-0 [-webkit-app-region:no-drag]"
            pressed={terminalOpen}
            onPointerEnter={terminalAvailable ? preloadThreadTerminalDrawer : undefined}
            onFocus={terminalAvailable ? preloadThreadTerminalDrawer : undefined}
            onPressedChange={onToggleTerminal}
            aria-label={gt`Toggle terminal drawer`}
            variant="ghost"
            size="sm"
            disabled={!terminalAvailable}
          >
            <PanelBottomIcon className="size-4" />
          </Toggle>
        </SharedTooltipTrigger>
      ) : null}
      {showRightPanelControl && onToggleJiraPanel ? (
        <SharedTooltipTrigger
          render={<span className="flex shrink-0" />}
          label={gt`Bug fix`}
          side="bottom"
        >
          <Toggle
            className="relative shrink-0 [-webkit-app-region:no-drag]"
            pressed={jiraPanelOpen}
            onPressedChange={onToggleJiraPanel}
            aria-label={gt`Bug fix`}
            variant="ghost"
            size="sm"
          >
            <BugIcon className="size-4" />
            {jiraUnreadCount > 0 ? (
              <span className="absolute top-0.5 right-0.5 flex min-w-3.5 items-center justify-center rounded-full bg-destructive px-0.5 text-3xs font-semibold leading-3.5 text-white">
                {jiraUnreadCount > 9 ? "9+" : jiraUnreadCount}
              </span>
            ) : null}
          </Toggle>
        </SharedTooltipTrigger>
      ) : null}
      {showRightPanelControl && onToggleFeatureDevPanel ? (
        <SharedTooltipTrigger
          render={<span className="flex shrink-0" />}
          label={gt`Feature dev`}
          side="bottom"
        >
          <Toggle
            className="relative shrink-0 [-webkit-app-region:no-drag]"
            pressed={featureDevPanelOpen}
            onPressedChange={onToggleFeatureDevPanel}
            aria-label={gt`Feature dev`}
            variant="ghost"
            size="sm"
          >
            <GitBranchIcon className="size-4" />
            {featureUnreadCount > 0 ? (
              <span className="absolute top-0.5 right-0.5 flex min-w-3.5 items-center justify-center rounded-full bg-primary px-0.5 text-3xs font-semibold leading-3.5 text-primary-foreground">
                {featureUnreadCount > 9 ? "9+" : featureUnreadCount}
              </span>
            ) : null}
          </Toggle>
        </SharedTooltipTrigger>
      ) : null}
      {showRightPanelControl && onTogglePluginHostPanel ? (
        <SharedTooltipTrigger
          render={<span className="flex shrink-0" />}
          label={gt`Host debug`}
          side="bottom"
        >
          <Toggle
            className="relative shrink-0 [-webkit-app-region:no-drag]"
            pressed={pluginHostPanelOpen}
            onPressedChange={onTogglePluginHostPanel}
            aria-label={gt`Host debug`}
            variant="ghost"
            size="sm"
          >
            <PlugZapIcon className="size-4" />
          </Toggle>
        </SharedTooltipTrigger>
      ) : null}
      {showRightPanelControl && onToggleGitWorkspacePanel ? (
        <SharedTooltipTrigger
          render={<span className="flex shrink-0" />}
          label={gt`Git branches & worktrees`}
          side="bottom"
        >
          <Toggle
            className="relative shrink-0 [-webkit-app-region:no-drag]"
            pressed={gitWorkspacePanelOpen}
            onPressedChange={onToggleGitWorkspacePanel}
            aria-label={gt`Git branches & worktrees`}
            variant="ghost"
            size="sm"
          >
            <FolderGit2Icon className="size-4" />
          </Toggle>
        </SharedTooltipTrigger>
      ) : null}
      {showRightPanelControl ? (
        <SharedTooltipTrigger
          render={<span className="flex shrink-0" />}
          label={gt`Tech lounge & KMS`}
          side="bottom"
        >
          <Toggle
            className="relative shrink-0 [-webkit-app-region:no-drag]"
            pressed={radarDock.open}
            onPressedChange={toggleRadarPanel}
            aria-label={gt`Tech lounge & KMS`}
            variant="ghost"
            size="sm"
          >
            <CompassIcon className="size-4" />
            {kmsUnreadCount > 0 ? (
              <span className="absolute top-0.5 right-0.5 flex min-w-3.5 items-center justify-center rounded-full bg-primary px-0.5 text-3xs font-semibold leading-3.5 text-primary-foreground">
                {kmsUnreadCount > 9 ? "9+" : kmsUnreadCount}
              </span>
            ) : null}
          </Toggle>
        </SharedTooltipTrigger>
      ) : null}
      {showRightPanelControl ? (
        <SharedTooltipTrigger
          render={<span className="flex shrink-0" />}
          label={
            rightPanelToggleAvailable
              ? rightPanelShortcutLabel
                ? gt`Toggle right panel (${{ shortcut: rightPanelShortcutLabel }})`
                : gt`Toggle right panel`
              : (rightPanelUnavailableLabel ?? gt`Right panel is unavailable`)
          }
          side="bottom"
        >
          <Toggle
            className="shrink-0 [-webkit-app-region:no-drag]"
            pressed={anyRightPanelOpen}
            onPointerDown={() => {
              // The press moves focus onto this button, so read where it was first.
              closeFromPanelByPointer.current =
                rightPanelOpen &&
                ownerDocument.activeElement?.closest('[data-workspace-area="panel"]') != null;
            }}
            onPressedChange={(_pressed, { event }) => {
              // Not `instanceof MouseEvent`: a click in a thread pop-out is that window's event.
              const isPointerClick =
                "detail" in event && typeof event.detail === "number" && event.detail > 0;
              const shouldFocusChat = isPointerClick && closeFromPanelByPointer.current;
              closeFromPanelByPointer.current = false;
              if (radarDock.open && !rightPanelOpen) {
                closeRadarPanel();
              } else {
                onToggleRightPanel();
              }
              if (shouldFocusChat) requestWorkspaceContentFocus(ownerDocument);
            }}
            aria-label={gt`Toggle right panel`}
            data-right-panel-toggle
            variant="ghost"
            size="sm"
            disabled={!rightPanelToggleAvailable}
          >
            <PanelRightIcon className="size-4" />
          </Toggle>
        </SharedTooltipTrigger>
      ) : null}
    </div>
  );
});

export const RightPanelMaximizeControl = memo(function RightPanelMaximizeControl({
  maximized,
  onToggle,
  shortcutLabel,
}: {
  maximized: boolean;
  onToggle: () => void;
  shortcutLabel: string | null;
}) {
  const gt = useGT();
  const label = maximized ? gt`Restore panel size` : gt`Maximize panel`;
  const tooltipLabel = shortcutLabel
    ? maximized
      ? gt`Restore panel size (${{ shortcut: shortcutLabel }})`
      : gt`Maximize panel (${{ shortcut: shortcutLabel }})`
    : label;
  return (
    <SharedTooltipTrigger
      render={
        <Toggle
          className="shrink-0 [-webkit-app-region:no-drag]"
          pressed={maximized}
          onPressedChange={onToggle}
          aria-label={label}
          variant="ghost"
          size="sm"
        >
          {maximized ? <Minimize2Icon className="size-4" /> : <Maximize2Icon className="size-4" />}
        </Toggle>
      }
      label={tooltipLabel}
      side="bottom"
    />
  );
});

/** The thread panel toggle on a header whose right side the inline right panel covers. */
export function ThreadPanelHeaderControl(props: PanelLayoutControlsProps) {
  const mobileSidebarSheetMounted = useMobileSidebarSheetMounted();
  return (
    <div
      className={cn(
        "absolute top-[var(--workspace-controls-top)] right-[calc(env(safe-area-inset-right)+0.75rem)] z-50 flex h-[var(--workspace-topbar-height)] items-center [-webkit-app-region:no-drag]",
        mobileSidebarSheetMounted && "hidden",
      )}
      data-workspace-titlebar-controls
    >
      <PanelLayoutControls {...props} showTerminalControl={false} showRightPanelControl={false} />
    </div>
  );
}

/** The window's top-right panel controls, with the maximize toggle while the panel is open. */
export function WorkspaceTitlebarControls(props: {
  readonly showMaximizeControl: boolean;
  readonly rightPanelOpen: boolean;
  readonly animationsActive: boolean;
  readonly maximized: boolean;
  readonly onToggleMaximized: () => void;
  readonly maximizeShortcutLabel: string | null;
  readonly children: ReactNode;
}) {
  const { rightPanelOpen, maximized } = props;
  const controlsRef = useRef<HTMLDivElement | null>(null);
  const previous = useRef({ rightPanelOpen, maximized });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the toggle's slide before the commit that swapped it in paints; the animation is cancelled on change or unmount.
  useLayoutEffect(() => {
    const { rightPanelOpen: wasOpen, maximized: wasMaximized } = previous.current;
    previous.current = { rightPanelOpen, maximized };
    if (!wasOpen || rightPanelOpen || wasMaximized) return;
    const toggle = controlsRef.current?.querySelector("[data-thread-panel-toggle]");
    const panel = toggle?.ownerDocument.querySelector("[data-preview-panel-mode='inline']");
    const timing = panel?.getAnimations()[0]?.effect?.getTiming();
    if (!toggle || !panel || !timing) return;
    // The header's toggle was just removed, so slide this one in from where it sat.
    const headerRight = panel.getBoundingClientRect().left - THREAD_PANEL_HEADER_INSET_PX;
    const offset = headerRight - toggle.getBoundingClientRect().right;
    const animation = toggle.animate(
      [{ transform: `translateX(${offset}px)` }, { transform: "none" }],
      { ...timing, easing: getComputedStyle(panel).transitionTimingFunction },
    );
    return () => animation.cancel();
  }, [rightPanelOpen, maximized]);

  const mobileSidebarSheetMounted = useMobileSidebarSheetMounted();
  const radarDock = useRadarDockState();
  const hideForMaximizedRadar = radarDock.open && radarDock.maximized;
  const dockOffsetCss = getRadarDockOffsetCss(radarDock);
  return (
    <div
      ref={controlsRef}
      className={cn(
        "pointer-events-none fixed top-[var(--workspace-controls-top)] right-[var(--workspace-controls-right)] z-50 mr-px flex h-[var(--workspace-topbar-height)] items-center gap-1 [-webkit-app-region:no-drag]",
        (mobileSidebarSheetMounted || hideForMaximizedRadar) && "hidden",
      )}
      style={
        dockOffsetCss !== null
          ? { right: `calc(var(--workspace-controls-right) + ${dockOffsetCss})` }
          : undefined
      }
      data-workspace-titlebar-controls
    >
      {props.showMaximizeControl ? (
        <span
          aria-hidden={!props.rightPanelOpen}
          // Fading out on close would show it beside the thread details toggle that replaces it.
          className={cn(
            "flex shrink-0",
            props.rightPanelOpen &&
              props.animationsActive &&
              "motion-safe:transition-opacity motion-safe:duration-(--panel-animation-duration) motion-safe:ease-out",
            props.rightPanelOpen
              ? "pointer-events-auto opacity-100"
              : "pointer-events-none absolute right-full mr-1 opacity-0",
          )}
          inert={!props.rightPanelOpen}
        >
          <RightPanelMaximizeControl
            maximized={props.maximized}
            onToggle={props.onToggleMaximized}
            shortcutLabel={props.maximizeShortcutLabel}
          />
        </span>
      ) : null}
      <div className="pointer-events-auto flex h-full items-center [-webkit-app-region:no-drag]">
        {props.children}
      </div>
    </div>
  );
}

/** Cuts a no-drag cutout in Electron titlebars behind `WorkspaceTitlebarControls`, tracking the Tech Lounge dock offset. */
export const ElectronTitlebarControlsNoDragShield = memo(
  function ElectronTitlebarControlsNoDragShield() {
    const radarDock = useRadarDockState();
    if (radarDock.open && radarDock.maximized) return null;
    const dockOffsetCss = getRadarDockOffsetCss(radarDock);
    return (
      <span
        aria-hidden
        className="pointer-events-none fixed top-[var(--workspace-controls-top)] right-[var(--workspace-controls-right)] h-[var(--workspace-topbar-height)] w-64 [-webkit-app-region:no-drag]"
        style={
          dockOffsetCss !== null
            ? { right: `calc(var(--workspace-controls-right) + ${dockOffsetCss})` }
            : undefined
        }
      />
    );
  },
);
