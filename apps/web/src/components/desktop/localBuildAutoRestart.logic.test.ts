import { EnvironmentId, ThreadId, type DesktopLocalBuildState } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  countKeptRunningThreads,
  resolveLocalBuildRestartPhase,
} from "./localBuildAutoRestart.logic";

const readyBuild: DesktopLocalBuildState = {
  enabled: true,
  initialBuildId: "build-1",
  latestBuildId: "build-2",
  latestBuiltAt: "2026-12-08T09:15:00.000Z",
  updateAvailable: true,
};

describe("localBuildAutoRestart.logic", () => {
  it("counts running threads across environments", () => {
    const kept = new Map<EnvironmentId, ReadonlySet<ThreadId>>([
      [EnvironmentId.make("env-1"), new Set([ThreadId.make("t-1"), ThreadId.make("t-2")])],
      [EnvironmentId.make("env-2"), new Set([ThreadId.make("t-3")])],
    ]);
    expect(countKeptRunningThreads(kept)).toBe(3);
    expect(countKeptRunningThreads(new Map())).toBe(0);
  });

  it("stays hidden when disabled, up-to-date, or dismissed for the current build", () => {
    expect(
      resolveLocalBuildRestartPhase({
        buildState: null,
        autoRestartEnabled: true,
        runningThreadCount: 0,
        dismissedBuildId: null,
        restarting: false,
      }),
    ).toEqual({ kind: "hidden" });

    expect(
      resolveLocalBuildRestartPhase({
        buildState: { ...readyBuild, updateAvailable: false },
        autoRestartEnabled: true,
        runningThreadCount: 0,
        dismissedBuildId: null,
        restarting: false,
      }),
    ).toEqual({ kind: "hidden" });

    expect(
      resolveLocalBuildRestartPhase({
        buildState: readyBuild,
        autoRestartEnabled: true,
        runningThreadCount: 0,
        dismissedBuildId: "build-2",
        restarting: false,
      }),
    ).toEqual({ kind: "hidden" });
  });

  it("waits while any thread is running and enters countdown once all running threads stop", () => {
    expect(
      resolveLocalBuildRestartPhase({
        buildState: readyBuild,
        autoRestartEnabled: true,
        runningThreadCount: 2,
        dismissedBuildId: null,
        restarting: false,
      }),
    ).toEqual({ kind: "waiting", buildId: "build-2", runningThreadCount: 2 });

    expect(
      resolveLocalBuildRestartPhase({
        buildState: readyBuild,
        autoRestartEnabled: true,
        runningThreadCount: 0,
        dismissedBuildId: null,
        restarting: false,
      }),
    ).toEqual({ kind: "countdown", buildId: "build-2" });
  });

  it("stays manual when auto-restart is disabled and re-arms on a newer build", () => {
    expect(
      resolveLocalBuildRestartPhase({
        buildState: readyBuild,
        autoRestartEnabled: false,
        runningThreadCount: 0,
        dismissedBuildId: null,
        restarting: false,
      }),
    ).toEqual({ kind: "ready-manual", buildId: "build-2" });

    expect(
      resolveLocalBuildRestartPhase({
        buildState: { ...readyBuild, latestBuildId: "build-3" },
        autoRestartEnabled: true,
        runningThreadCount: 0,
        dismissedBuildId: "build-2",
        restarting: false,
      }),
    ).toEqual({ kind: "countdown", buildId: "build-3" });
  });

  it("reports restarting once relaunch begins", () => {
    expect(
      resolveLocalBuildRestartPhase({
        buildState: readyBuild,
        autoRestartEnabled: true,
        runningThreadCount: 0,
        dismissedBuildId: null,
        restarting: true,
      }),
    ).toEqual({ kind: "restarting", buildId: "build-2" });
  });
});
