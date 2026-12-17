import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { getMessages, msg } from "gt-react";
import { useEffect } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import {
  localBuildCountdownSecondsAtom,
  localBuildDismissedIdAtom,
  localBuildRestartingAtom,
  runningThreadCountAtom,
  useDesktopLocalBuildState,
} from "../../state/localBuild";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  LOCAL_BUILD_AUTO_RESTART_DELAY_SECONDS,
  resolveLocalBuildRestartPhase,
} from "./localBuildAutoRestart.logic";

export async function triggerLocalBuildRelaunch(input: {
  readonly buildId: string;
  readonly setRestarting: (restarting: boolean) => void;
  readonly setDismissedBuildId: (buildId: string | null) => void;
}): Promise<void> {
  const relaunch = window.desktopBridge?.relaunchApp;
  if (typeof relaunch !== "function") return;
  input.setRestarting(true);
  try {
    await relaunch();
  } catch (error) {
    input.setRestarting(false);
    input.setDismissedBuildId(input.buildId);
    const m = await getMessages();
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: m(msg("Could not restart FineCode")),
        description:
          thrownErrorMessage(error, m) ?? m(msg("Use Restart FineCode from the menu to retry.")),
      }),
    );
  }
}

export function LocalBuildAutoRestartCoordinator() {
  const buildState = useDesktopLocalBuildState();
  const autoRestartEnabled = useClientSettings((settings) => settings.autoRestartOnLocalBuild);
  const runningThreadCount = useAtomValue(runningThreadCountAtom);
  const dismissedBuildId = useAtomValue(localBuildDismissedIdAtom);
  const restarting = useAtomValue(localBuildRestartingAtom);
  const setCountdownSeconds = useAtomSet(localBuildCountdownSecondsAtom);
  const setDismissedBuildId = useAtomSet(localBuildDismissedIdAtom);
  const setRestarting = useAtomSet(localBuildRestartingAtom);

  const phase = resolveLocalBuildRestartPhase({
    buildState,
    autoRestartEnabled,
    runningThreadCount,
    dismissedBuildId,
    restarting,
  });
  const countdownBuildId = phase.kind === "countdown" ? phase.buildId : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Drives the external 1s countdown timer and Electron relaunch IPC side effect.
  useEffect(() => {
    if (countdownBuildId === null) {
      setCountdownSeconds(null);
      return;
    }

    let remaining = LOCAL_BUILD_AUTO_RESTART_DELAY_SECONDS;
    setCountdownSeconds(remaining);

    const timer = window.setInterval(() => {
      remaining -= 1;
      if (remaining > 0) {
        setCountdownSeconds(remaining);
        return;
      }
      window.clearInterval(timer);
      setCountdownSeconds(null);
      void triggerLocalBuildRelaunch({
        buildId: countdownBuildId,
        setRestarting,
        setDismissedBuildId,
      });
    }, 1000);

    return () => {
      window.clearInterval(timer);
      setCountdownSeconds(null);
    };
  }, [countdownBuildId, setCountdownSeconds, setDismissedBuildId, setRestarting]);

  return null;
}
