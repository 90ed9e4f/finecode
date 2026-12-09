import { useAtomValue } from "@effect/atom-react";
import type { DesktopBridge, DesktopLocalBuildState } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Atom } from "effect/reactivity";

import { countKeptRunningThreads } from "../components/desktop/localBuildAutoRestart.logic";
import { runningThreadKeepAliveAtom } from "./threads";

type DesktopLocalBuildBridge = Pick<DesktopBridge, "getLocalBuildState" | "onLocalBuildState">;

class DesktopLocalBuildStateReadError extends Schema.TaggedError<DesktopLocalBuildStateReadError>()(
  "DesktopLocalBuildStateReadError",
  {
    cause: Schema.Defect(),
  },
) {}

function getDesktopLocalBuildBridge(): DesktopLocalBuildBridge | undefined {
  return typeof window === "undefined" ? undefined : window.desktopBridge;
}

function createDesktopLocalBuildStateAtom(getBridge: () => DesktopLocalBuildBridge | undefined) {
  const updates = Stream.callback<DesktopLocalBuildState | null>((queue) =>
    Effect.gen(function* () {
      const bridge = getBridge();
      if (!bridge?.getLocalBuildState || !bridge.onLocalBuildState) {
        Queue.offerUnsafe(queue, null);
        return yield* Effect.never;
      }

      const subscribe = bridge.onLocalBuildState;
      const readInitial = bridge.getLocalBuildState;
      let receivedUpdate = false;
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          subscribe((state) => {
            receivedUpdate = true;
            Queue.offerUnsafe(queue, state);
          }),
        ),
        (unsubscribe) => Effect.sync(unsubscribe),
      );

      const initialState = yield* Effect.tryPromise({
        try: () => readInitial(),
        catch: (cause) => new DesktopLocalBuildStateReadError({ cause }),
      }).pipe(Effect.orElseSucceed(() => null));
      if (!receivedUpdate && initialState !== null) {
        Queue.offerUnsafe(queue, initialState);
      }

      return yield* Effect.never;
    }),
  );

  return Atom.make(updates, { initialValue: null }).pipe(
    Atom.keepAlive,
    Atom.withLabel("desktop:local-build-state"),
  );
}

const desktopLocalBuildStateAtom = createDesktopLocalBuildStateAtom(getDesktopLocalBuildBridge);

export const runningThreadCountAtom = Atom.map(runningThreadKeepAliveAtom, (kept) =>
  countKeptRunningThreads(kept),
).pipe(Atom.withLabel("web:running-thread-count"));

export const localBuildDismissedIdAtom = Atom.make<string | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("desktop:local-build-dismissed-id"),
);

export const localBuildCountdownSecondsAtom = Atom.make<number | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("desktop:local-build-countdown-seconds"),
);

export const localBuildRestartingAtom = Atom.make(false).pipe(
  Atom.keepAlive,
  Atom.withLabel("desktop:local-build-restarting"),
);

export function useDesktopLocalBuildState(): DesktopLocalBuildState | null {
  return AsyncResult.getOrElse(useAtomValue(desktopLocalBuildStateAtom), () => null);
}
