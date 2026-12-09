import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Electron from "electron";

import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as IpcChannels from "../channels.ts";
import { makeIpcMethod } from "../DesktopIpc.ts";

function parseOriginUrl(input: string): URL | null {
  try {
    const parsed = new URL(input.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed;
  } catch {
    return null;
  }
}

export const captureSsoCookies = makeIpcMethod({
  channel: IpcChannels.CAPTURE_SSO_COOKIES_CHANNEL,
  payload: Schema.Struct({
    baseUrl: Schema.String,
    verifyPath: Schema.optionalKey(Schema.String),
  }),
  result: Schema.NullOr(Schema.Struct({ cookie: Schema.String })),
  handler: Effect.fn("desktop.ipc.ssoCookies.capture")(function* (input, event) {
    const targetUrl = parseOriginUrl(input.baseUrl);
    if (!targetUrl) return null;

    const mainWindow = yield* (yield* ElectronWindow.ElectronWindow).main;
    if (Option.isNone(mainWindow) || event?.sender.id !== mainWindow.value.webContents.id) {
      return null;
    }

    const baseOrigin = targetUrl.origin;
    const baseClean = `${targetUrl.origin}${targetUrl.pathname.replace(/\/+$/u, "")}`;
    const verifyPath = input.verifyPath?.trim() || "/rest/api/2/myself";
    const verifyUrl = `${baseClean}${verifyPath.startsWith("/") ? verifyPath : `/${verifyPath}`}`;

    return yield* Effect.promise(
      () =>
        new Promise<{ readonly cookie: string } | null>((resolve) => {
          let settled = false;
          let probing = false;

          const finish = (value: { readonly cookie: string } | null) => {
            if (settled) return;
            settled = true;
            if (!authWindow.isDestroyed()) {
              authWindow.close();
            }
            resolve(value);
          };

          const partition = `persist:finecode-sso-${targetUrl.hostname.toLowerCase()}`;
          const authWindow = new Electron.BrowserWindow({
            width: 1020,
            height: 740,
            parent: mainWindow.value,
            title: `SSO Sign In: ${targetUrl.hostname}`,
            autoHideMenuBar: true,
            webPreferences: {
              partition,
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true,
            },
          });

          const tryVerifyCookies = async () => {
            if (settled || probing || authWindow.isDestroyed()) return;
            const currentUrl = authWindow.webContents.getURL();
            if (!currentUrl.startsWith(baseOrigin)) return;

            probing = true;
            try {
              const cookies = await authWindow.webContents.session.cookies.get({
                url: baseOrigin,
              });
              if (cookies.length === 0) return;
              const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
              const res = await Electron.net.fetch(verifyUrl, {
                method: "GET",
                headers: {
                  Cookie: cookieHeader,
                  Accept: "application/json",
                },
                redirect: "manual",
                signal: AbortSignal.timeout(10_000),
              });
              const contentType = res.headers.get("content-type")?.toLowerCase() ?? "";
              if (res.status === 200 && contentType.includes("application/json")) {
                finish({ cookie: cookieHeader });
              }
            } catch {
              // Keep window open until SSO completes.
            } finally {
              probing = false;
            }
          };

          authWindow.webContents.on("did-finish-load", () => {
            void tryVerifyCookies();
          });
          authWindow.webContents.on("did-navigate", () => {
            void tryVerifyCookies();
          });
          authWindow.on("closed", () => {
            finish(null);
          });

          void authWindow.loadURL(baseClean);
        }),
    );
  }),
});
