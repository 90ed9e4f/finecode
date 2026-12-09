import { DesktopLocalBuildStateSchema } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as DesktopLocalBuildWatcher from "../../app/DesktopLocalBuildWatcher.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const getLocalBuildState = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.GET_LOCAL_BUILD_STATE_CHANNEL,
  payload: Schema.Void,
  result: DesktopLocalBuildStateSchema,
  handler: Effect.fn("desktop.ipc.localBuild.getState")(function* () {
    const watcher = yield* DesktopLocalBuildWatcher.DesktopLocalBuildWatcher;
    return yield* watcher.getState;
  }),
});
