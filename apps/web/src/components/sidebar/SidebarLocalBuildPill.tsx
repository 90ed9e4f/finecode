import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react";
import { RotateCwIcon, XIcon } from "lucide-react";
import { memo } from "react";

import { isElectron } from "../../env";
import { useClientSettings } from "../../hooks/useSettings";
import {
  localBuildCountdownSecondsAtom,
  localBuildDismissedIdAtom,
  localBuildRestartingAtom,
  runningThreadCountAtom,
  useDesktopLocalBuildState,
} from "../../state/localBuild";
import { triggerLocalBuildRelaunch } from "../desktop/LocalBuildAutoRestartCoordinator";
import {
  LOCAL_BUILD_AUTO_RESTART_DELAY_SECONDS,
  resolveLocalBuildRestartPhase,
} from "../desktop/localBuildAutoRestart.logic";
import { Button } from "../ui/button";

export function SidebarLocalBuildPill() {
  return isElectron ? <SidebarLocalBuildPillContent /> : null;
}

const SidebarLocalBuildPillContent = memo(function SidebarLocalBuildPillContent() {
  const gt = useGT();
  const buildState = useDesktopLocalBuildState();
  const autoRestartEnabled = useClientSettings((settings) => settings.autoRestartOnLocalBuild);
  const runningThreadCount = useAtomValue(runningThreadCountAtom);
  const dismissedBuildId = useAtomValue(localBuildDismissedIdAtom);
  const countdownSeconds = useAtomValue(localBuildCountdownSecondsAtom);
  const restarting = useAtomValue(localBuildRestartingAtom);
  const setDismissedBuildId = useAtomSet(localBuildDismissedIdAtom);
  const setRestarting = useAtomSet(localBuildRestartingAtom);

  const phase = resolveLocalBuildRestartPhase({
    buildState,
    autoRestartEnabled,
    runningThreadCount,
    dismissedBuildId,
    restarting,
  });

  if (phase.kind === "hidden") return null;

  const seconds = countdownSeconds ?? LOCAL_BUILD_AUTO_RESTART_DELAY_SECONDS;
  const label =
    phase.kind === "restarting"
      ? gt("Restarting…")
      : phase.kind === "waiting"
        ? gt("New build ready · {count} running", { count: phase.runningThreadCount })
        : phase.kind === "countdown"
          ? gt("New build · restarting in {seconds}s", { seconds })
          : gt("New build ready");

  const handleRestartNow = () => {
    void triggerLocalBuildRelaunch({
      buildId: phase.buildId,
      setRestarting,
      setDismissedBuildId,
    });
  };

  const handleDismiss = () => {
    setDismissedBuildId(phase.buildId);
  };

  return (
    <div
      className="flex items-center gap-1.5 rounded-md border border-border/70 bg-muted/40 px-2 py-1.5 text-xs text-foreground"
      role="status"
      aria-live="polite"
    >
      <RotateCwIcon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {phase.kind !== "restarting" ? (
        <div className="flex shrink-0 items-center gap-1">
          <Button size="xs" variant="outline" onClick={handleRestartNow}>
            {gt("Restart")}
          </Button>
          <Button
            size="icon-tiny"
            variant="ghost"
            aria-label={phase.kind === "countdown" ? gt("Cancel auto-restart") : gt("Dismiss")}
            title={phase.kind === "countdown" ? gt("Cancel auto-restart") : gt("Dismiss")}
            onClick={handleDismiss}
          >
            <XIcon className="size-3" />
          </Button>
        </div>
      ) : null}
    </div>
  );
});
