/* oxlint-disable effecttsgo/node-builtin-import -- Local build stamp polling uses statSync/readFileSync so recreated dist directories are always observed. */
import * as NodeFS from "node:fs";

import type { DesktopLocalBuildState } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";

import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as IpcChannels from "../ipc/channels.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import { makeComponentLogger } from "./DesktopObservability.ts";

const LOCAL_BUILD_STAMP_FILENAME = ".build-ready.json";
const LOCAL_BUILD_POLL_INTERVAL = Duration.seconds(2);

export interface LocalBuildStamp {
  readonly buildId: string;
  readonly builtAt: string;
}

const DISABLED_LOCAL_BUILD_STATE: DesktopLocalBuildState = {
  enabled: false,
  initialBuildId: null,
  latestBuildId: null,
  latestBuiltAt: null,
  updateAvailable: false,
};

const { logInfo: logLocalBuildInfo } = makeComponentLogger("desktop-local-build");

export function parseLocalBuildStamp(raw: string): LocalBuildStamp | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const { buildId, builtAt } = parsed as { buildId?: unknown; builtAt?: unknown };
    if (typeof buildId !== "string" || buildId.trim().length === 0) return null;
    if (typeof builtAt !== "string" || builtAt.trim().length === 0) return null;
    return { buildId: buildId.trim(), builtAt: builtAt.trim() };
  } catch {
    return null;
  }
}

export function buildLocalBuildState(input: {
  readonly enabled: boolean;
  readonly initialBuildId: string | null;
  readonly latestStamp: LocalBuildStamp | null;
}): DesktopLocalBuildState {
  if (!input.enabled) return DISABLED_LOCAL_BUILD_STATE;
  const latestBuildId = input.latestStamp?.buildId ?? input.initialBuildId;
  const latestBuiltAt = input.latestStamp?.builtAt ?? null;
  const updateAvailable = latestBuildId !== null && latestBuildId !== input.initialBuildId;
  return {
    enabled: true,
    initialBuildId: input.initialBuildId,
    latestBuildId,
    latestBuiltAt,
    updateAvailable,
  };
}

function readLocalBuildStampSync(stampPath: string): {
  readonly stamp: LocalBuildStamp | null;
  readonly signature: string | null;
} {
  try {
    const stat = NodeFS.statSync(stampPath);
    const signature = `${stat.mtimeMs}:${stat.size}`;
    const raw = NodeFS.readFileSync(stampPath, "utf8");
    return { stamp: parseLocalBuildStamp(raw), signature };
  } catch {
    return { stamp: null, signature: null };
  }
}

function statLocalBuildSignatureSync(stampPath: string): string | null {
  try {
    const stat = NodeFS.statSync(stampPath);
    return `${stat.mtimeMs}:${stat.size}`;
  } catch {
    return null;
  }
}

export class DesktopLocalBuildWatcher extends Context.Service<
  DesktopLocalBuildWatcher,
  {
    readonly getState: Effect.Effect<DesktopLocalBuildState>;
    readonly start: Effect.Effect<void, never, Scope.Scope>;
  }
>()("@t3tools/desktop/app/DesktopLocalBuildWatcher") {}

const make = Effect.fn("desktop.localBuildWatcher.make")(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const electronWindow = yield* ElectronWindow.ElectronWindow;

  const enabled = !environment.isPackaged && !environment.isDevelopment;
  const stampPath = environment.path.join(environment.dirname, LOCAL_BUILD_STAMP_FILENAME);
  const initialRead = enabled
    ? readLocalBuildStampSync(stampPath)
    : { stamp: null, signature: null };
  const initialBuildId = initialRead.stamp?.buildId ?? null;
  const stateRef = yield* Ref.make<DesktopLocalBuildState>(
    buildLocalBuildState({
      enabled,
      initialBuildId,
      latestStamp: initialRead.stamp,
    }),
  );
  const signatureRef = yield* Ref.make<string | null>(initialRead.signature);
  const startedRef = yield* Ref.make(false);

  const checkForNewBuild = Effect.fn("desktop.localBuildWatcher.checkForNewBuild")(function* () {
    if (!enabled) return;
    const nextSignature = statLocalBuildSignatureSync(stampPath);
    const previousSignature = yield* Ref.get(signatureRef);
    if (nextSignature === null || nextSignature === previousSignature) return;

    const { stamp, signature } = readLocalBuildStampSync(stampPath);
    if (signature !== null) {
      yield* Ref.set(signatureRef, signature);
    }
    if (stamp === null) return;

    const current = yield* Ref.get(stateRef);
    if (stamp.buildId === current.latestBuildId) return;

    const nextState = buildLocalBuildState({
      enabled: true,
      initialBuildId,
      latestStamp: stamp,
    });
    yield* Ref.set(stateRef, nextState);
    yield* logLocalBuildInfo("detected local desktop build", {
      initialBuildId,
      latestBuildId: nextState.latestBuildId,
      latestBuiltAt: nextState.latestBuiltAt,
      updateAvailable: nextState.updateAvailable,
    });
    yield* electronWindow.sendAll(IpcChannels.LOCAL_BUILD_STATE_CHANNEL, nextState);
  });

  return DesktopLocalBuildWatcher.of({
    getState: Ref.get(stateRef),
    start: Effect.gen(function* () {
      if (!enabled) return;
      const alreadyStarted = yield* Ref.getAndSet(startedRef, true);
      if (alreadyStarted) return;

      yield* Effect.forkScoped(
        checkForNewBuild().pipe(
          Effect.repeat(Schedule.spaced(LOCAL_BUILD_POLL_INTERVAL)),
          Effect.asVoid,
        ),
      );
    }).pipe(Effect.withSpan("desktop.localBuildWatcher.start")),
  });
});

export const layer = Layer.effect(DesktopLocalBuildWatcher, make());
