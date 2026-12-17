import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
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

function cookieMatchesHost(cookieDomain: string | undefined, hostname: string): boolean {
  if (!cookieDomain) return false;
  const normalizedDomain = cookieDomain.replace(/^\./u, "").toLowerCase();
  const normalizedHost = hostname.toLowerCase();
  return normalizedHost === normalizedDomain || normalizedHost.endsWith(`.${normalizedDomain}`);
}

function isFineBiAuthFailureBody(bodyText: string): boolean {
  return (
    bodyText.includes('"errorCode":"21300014"') ||
    bodyText.includes('"errorCode":21300014') ||
    bodyText.includes('"invalid_token"') ||
    bodyText.includes("Login info is null")
  );
}

export const captureSsoCookies = makeIpcMethod({
  channel: IpcChannels.CAPTURE_SSO_COOKIES_CHANNEL,
  payload: Schema.Struct({
    baseUrl: Schema.String,
    verifyPath: Schema.optionalKey(Schema.String),
    requiredCookieName: Schema.optionalKey(Schema.String),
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
    const requiredCookieName = input.requiredCookieName?.trim() || null;
    const verifyPath =
      input.verifyPath !== undefined
        ? input.verifyPath.trim()
        : requiredCookieName
          ? ""
          : "/rest/api/2/myself";
    const verifyUrl = verifyPath
      ? `${baseClean}${verifyPath.startsWith("/") ? verifyPath : `/${verifyPath}`}`
      : null;

    let triggerVerify: (() => void) | null = null;
    const pollFiber = yield* Effect.sync(() => {
      triggerVerify?.();
    }).pipe(Effect.repeat(Schedule.spaced("1500 millis")), Effect.forkDetach);

    return yield* Effect.promise(
      () =>
        new Promise<{ readonly cookie: string } | null>((resolve) => {
          let settled = false;
          let probing = false;
          let recheckRequested = false;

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

          const authSession = authWindow.webContents.session;

          const onCookieChanged = (
            _event: Electron.Event,
            cookie: Electron.Cookie,
            _cause: string,
            removed: boolean,
          ) => {
            if (removed) return;
            if (!cookieMatchesHost(cookie.domain, targetUrl.hostname)) return;
            if (requiredCookieName && cookie.name !== requiredCookieName) return;
            void tryVerifyCookies();
          };

          const finish = (value: { readonly cookie: string } | null) => {
            if (settled) return;
            settled = true;
            triggerVerify = null;
            authSession.cookies.removeListener("changed", onCookieChanged);
            if (!authWindow.isDestroyed()) {
              authWindow.close();
            }
            resolve(value);
          };

          const collectCookieMap = async (): Promise<Map<string, string>> => {
            const cookieMap = new Map<string, string>();
            const urlCandidates = Array.from(
              new Set([verifyUrl, baseClean, baseOrigin].filter((u): u is string => Boolean(u))),
            );
            for (const url of urlCandidates) {
              const matched = await authSession.cookies.get({ url });
              for (const c of matched) {
                if (!cookieMap.has(c.name) && c.value.trim().length > 0) {
                  cookieMap.set(c.name, c.value);
                }
              }
            }
            if (requiredCookieName && !cookieMap.has(requiredCookieName)) {
              const byName = await authSession.cookies.get({ name: requiredCookieName });
              for (const c of byName) {
                if (cookieMatchesHost(c.domain, targetUrl.hostname) && c.value.trim().length > 0) {
                  cookieMap.set(c.name, c.value);
                  break;
                }
              }
            }
            if (
              requiredCookieName &&
              !cookieMap.has(requiredCookieName) &&
              !authWindow.isDestroyed() &&
              authWindow.webContents.getURL().startsWith(baseOrigin)
            ) {
              const storageVal: unknown = await authWindow.webContents
                .executeJavaScript(
                  `(() => {
                    const key = ${JSON.stringify(requiredCookieName)};
                    try {
                      return window.localStorage.getItem(key) || window.sessionStorage.getItem(key) || null;
                    } catch {
                      return null;
                    }
                  })()`,
                )
                .catch(() => null);
              if (typeof storageVal === "string" && storageVal.trim().length > 0) {
                cookieMap.set(requiredCookieName, storageVal.trim());
              }
            }
            return cookieMap;
          };

          const verifyResponseOk = async (res: Response): Promise<boolean> => {
            if (res.status !== 200) return false;
            const bodyText = await res.text().catch(() => "");
            const trimmed = bodyText.trim();
            if (!trimmed) return false;
            if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return false;
            if (isFineBiAuthFailureBody(trimmed)) return false;
            return true;
          };

          const tryVerifyCookies = async () => {
            if (settled || authWindow.isDestroyed()) return;
            if (probing) {
              recheckRequested = true;
              return;
            }
            const currentUrl = authWindow.webContents.getURL();
            if (!currentUrl.startsWith(baseOrigin)) return;

            probing = true;
            try {
              const cookieMap = await collectCookieMap();
              if (cookieMap.size === 0) return;
              if (requiredCookieName && !cookieMap.has(requiredCookieName)) {
                return;
              }
              const cookieHeader = Array.from(cookieMap.entries())
                .map(([name, value]) => `${name}=${value}`)
                .join("; ");
              if (!verifyUrl) {
                finish({ cookie: cookieHeader });
                return;
              }
              const requiredValue = requiredCookieName
                ? (cookieMap.get(requiredCookieName) ?? null)
                : null;
              const sessionHeaders: Record<string, string> = {
                Accept: "application/json, text/plain, */*",
                "X-Requested-With": "XMLHttpRequest",
              };
              if (requiredCookieName === "fine_auth_token" && requiredValue) {
                sessionHeaders.Authorization = `Bearer ${requiredValue}`;
              }

              // Use the auth window's own partition session so path-scoped/HttpOnly cookies and system proxy are applied.
              const verifiedViaSession = await authSession
                .fetch(verifyUrl, {
                  method: "GET",
                  headers: sessionHeaders,
                  redirect: "manual",
                  signal: AbortSignal.timeout(10_000),
                })
                .then((res) => verifyResponseOk(res))
                .catch(() => false);
              if (verifiedViaSession) {
                finish({ cookie: cookieHeader });
              }
            } catch {
              // Keep window open until SSO completes.
            } finally {
              probing = false;
              if (recheckRequested && !settled) {
                recheckRequested = false;
                void tryVerifyCookies();
              }
            }
          };

          triggerVerify = () => {
            void tryVerifyCookies();
          };

          authSession.cookies.on("changed", onCookieChanged);
          authWindow.webContents.on("did-finish-load", () => {
            void tryVerifyCookies();
          });
          authWindow.webContents.on("did-frame-finish-load", () => {
            void tryVerifyCookies();
          });
          authWindow.webContents.on("did-navigate", () => {
            void tryVerifyCookies();
          });
          authWindow.webContents.on("did-navigate-in-page", () => {
            void tryVerifyCookies();
          });
          authWindow.webContents.on("did-redirect-navigation", () => {
            void tryVerifyCookies();
          });
          authWindow.on("closed", () => {
            finish(null);
          });

          void authWindow.loadURL(baseClean);
        }),
    ).pipe(Effect.ensuring(Fiber.interrupt(pollFiber)));
  }),
});
