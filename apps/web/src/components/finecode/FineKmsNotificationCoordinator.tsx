import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useGT } from "gt-react";
import { useEffect, useRef } from "react";

import { getClientSettings } from "~/hooks/useSettings";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { usePreparedConnection } from "~/state/session";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  playNotificationSound,
} from "~/threadNotifications";
import { toastManager } from "../ui/toast";
import { openRadarPanel, setKmsUnreadCount, subscribeKmsRefresh } from "./finecodeBus";
import { callKmsOverview } from "./finecodeClient";

const KMS_SYNC_INTERVAL_MS = 60_000;

export function FineKmsNotificationCoordinator() {
  const primaryEnvId = usePrimaryEnvironmentId();

  if (primaryEnvId === null) return null;
  return <FineKmsEnvironmentPoller environmentId={primaryEnvId} />;
}

function FineKmsEnvironmentPoller({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const alertedDigestsRef = useRef<Map<string, string>>(new Map());
  const alertedAuthErrorRef = useRef<boolean>(false);
  const baselineLoadedRef = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Synchronize background KMS daily digest unread count and desktop notifications with server polling state.
  useEffect(() => {
    if (!prepared) return;
    let cancelled = false;

    const syncOverview = async () => {
      const outcome = await callKmsOverview(prepared, {});
      if (cancelled || !outcome.ok) return;
      const data = outcome.value;

      setKmsUnreadCount(data.unreadCount);

      if (data.config.status === "auth_expired") {
        if (!alertedAuthErrorRef.current) {
          alertedAuthErrorRef.current = true;
          toastManager.add({
            type: "warning",
            title: gt("KMS token expired"),
            description:
              data.config.lastError ?? gt("Please update your Confluence Personal Access Token."),
            actionProps: {
              children: gt("Settings"),
              onClick: () => openRadarPanel({ tab: "kms", openKmsConfig: true }),
            },
          });
        }
      } else if (data.config.status === "connected") {
        alertedAuthErrorRef.current = false;
      }

      for (const digest of data.digests) {
        if (!digest.isUnread || digest.totalChanges === 0) continue;
        const signature = `${digest.scannedAt}:${digest.totalChanges}`;
        const prev = alertedDigestsRef.current.get(digest.dateKey);
        if (prev !== signature) {
          alertedDigestsRef.current.set(digest.dateKey, signature);
          if (baselineLoadedRef.current) {
            const activeUsersCount = digest.users.filter((u) => u.changes.length > 0).length;
            const title = gt("KMS daily digest ({date})", { date: digest.dateKey });
            const description = gt("{users} watched users made {changes} updates.", {
              users: String(activeUsersCount),
              changes: String(digest.totalChanges),
            });

            toastManager.add({
              type: "info",
              title,
              description,
              actionProps: {
                children: gt("View"),
                onClick: () => openRadarPanel({ tab: "kms", kmsDateKey: digest.dateKey }),
              },
            });

            const mode = getClientSettings().notificationMode;
            if (hasNotificationSound(mode)) {
              void playNotificationSound("input", () =>
                hasNotificationSound(getClientSettings().notificationMode),
              );
            }
            if (
              hasDesktopNotifications(mode) &&
              typeof Notification !== "undefined" &&
              Notification.permission === "granted"
            ) {
              try {
                const notice = new Notification(title, { body: description });
                notice.onclick = () => {
                  window.focus();
                  openRadarPanel({ tab: "kms", kmsDateKey: digest.dateKey });
                };
              } catch {
                // Ignore Notification errors on restricted contexts.
              }
            }
          }
        }
      }

      baselineLoadedRef.current = true;
    };

    void syncOverview();
    const timer = window.setInterval(() => {
      void syncOverview();
    }, KMS_SYNC_INTERVAL_MS);
    const unsubscribeRefresh = subscribeKmsRefresh(() => {
      void syncOverview();
    });

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      unsubscribeRefresh();
    };
  }, [gt, prepared]);

  return null;
}
