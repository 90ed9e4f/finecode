import { describe, expect, it } from "vite-plus/test";

import { buildLocalBuildState, parseLocalBuildStamp } from "./DesktopLocalBuildWatcher.ts";

describe("DesktopLocalBuildWatcher", () => {
  it("parses valid stamp payloads and rejects malformed payloads", () => {
    expect(
      parseLocalBuildStamp(
        JSON.stringify({ buildId: "build-1", builtAt: "2026-12-08T09:00:00.000Z" }),
      ),
    ).toEqual({
      buildId: "build-1",
      builtAt: "2026-12-08T09:00:00.000Z",
    });

    expect(parseLocalBuildStamp("{not-json")).toBeNull();
    expect(parseLocalBuildStamp(JSON.stringify({ buildId: "", builtAt: "now" }))).toBeNull();
    expect(parseLocalBuildStamp(JSON.stringify({ buildId: "build-1" }))).toBeNull();
  });

  it("stays disabled when watching is inactive", () => {
    expect(
      buildLocalBuildState({
        enabled: false,
        initialBuildId: "build-1",
        latestStamp: { buildId: "build-2", builtAt: "2026-12-08T09:05:00.000Z" },
      }),
    ).toEqual({
      enabled: false,
      initialBuildId: null,
      latestBuildId: null,
      latestBuiltAt: null,
      updateAvailable: false,
    });
  });

  it("does not trigger an update when latest matches initial build", () => {
    expect(
      buildLocalBuildState({
        enabled: true,
        initialBuildId: "build-1",
        latestStamp: { buildId: "build-1", builtAt: "2026-12-08T09:00:00.000Z" },
      }),
    ).toEqual({
      enabled: true,
      initialBuildId: "build-1",
      latestBuildId: "build-1",
      latestBuiltAt: "2026-12-08T09:00:00.000Z",
      updateAvailable: false,
    });
  });

  it("marks updateAvailable when a newer build stamp arrives or when initial stamp was absent", () => {
    expect(
      buildLocalBuildState({
        enabled: true,
        initialBuildId: "build-1",
        latestStamp: { buildId: "build-2", builtAt: "2026-12-08T09:10:00.000Z" },
      }),
    ).toEqual({
      enabled: true,
      initialBuildId: "build-1",
      latestBuildId: "build-2",
      latestBuiltAt: "2026-12-08T09:10:00.000Z",
      updateAvailable: true,
    });

    expect(
      buildLocalBuildState({
        enabled: true,
        initialBuildId: null,
        latestStamp: { buildId: "build-1", builtAt: "2026-12-08T09:00:00.000Z" },
      }),
    ).toEqual({
      enabled: true,
      initialBuildId: null,
      latestBuildId: "build-1",
      latestBuiltAt: "2026-12-08T09:00:00.000Z",
      updateAvailable: true,
    });
  });
});
