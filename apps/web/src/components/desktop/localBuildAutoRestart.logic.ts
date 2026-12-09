import type { DesktopLocalBuildState, EnvironmentId, ThreadId } from "@t3tools/contracts";

export const LOCAL_BUILD_AUTO_RESTART_DELAY_SECONDS = 5;

export type LocalBuildRestartPhase =
  | { readonly kind: "hidden" }
  | { readonly kind: "restarting"; readonly buildId: string }
  | {
      readonly kind: "waiting";
      readonly buildId: string;
      readonly runningThreadCount: number;
    }
  | { readonly kind: "countdown"; readonly buildId: string }
  | { readonly kind: "ready-manual"; readonly buildId: string };

export function countKeptRunningThreads(
  kept: ReadonlyMap<EnvironmentId, ReadonlySet<ThreadId>>,
): number {
  let count = 0;
  for (const threadIds of kept.values()) {
    count += threadIds.size;
  }
  return count;
}

export function resolveLocalBuildRestartPhase(input: {
  readonly buildState: DesktopLocalBuildState | null;
  readonly autoRestartEnabled: boolean;
  readonly runningThreadCount: number;
  readonly dismissedBuildId: string | null;
  readonly restarting: boolean;
}): LocalBuildRestartPhase {
  const { buildState, autoRestartEnabled, runningThreadCount, dismissedBuildId, restarting } =
    input;
  if (!buildState?.enabled || !buildState.updateAvailable || !buildState.latestBuildId) {
    return { kind: "hidden" };
  }
  const buildId = buildState.latestBuildId;
  if (restarting) {
    return { kind: "restarting", buildId };
  }
  if (dismissedBuildId === buildId) {
    return { kind: "hidden" };
  }
  if (runningThreadCount > 0) {
    return { kind: "waiting", buildId, runningThreadCount };
  }
  if (autoRestartEnabled) {
    return { kind: "countdown", buildId };
  }
  return { kind: "ready-manual", buildId };
}
