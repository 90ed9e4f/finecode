import type { EnvironmentId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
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
import { setSelfIterationPendingCount, subscribeSelfIterationRefresh } from "./finecodeBus";
import { callSelfIterationOverview } from "./finecodeClient";

const SYNC_INTERVAL_MS = 60_000;

export function FineSelfIterationNotificationCoordinator() {
  const primaryEnvId = usePrimaryEnvironmentId();
  if (primaryEnvId === null) return null;
  return <FineSelfIterationPoller environmentId={primaryEnvId} />;
}

function FineSelfIterationPoller({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const navigate = useNavigate();
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const seenStatesRef = useRef<Map<string, string>>(new Map());
  const baselineLoadedRef = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronizes background self-iteration proposals and completion alerts with server state
  useEffect(() => {
    if (!prepared) return;
    let cancelled = false;

    const openSelfIteration = () => {
      void navigate({ to: "/daily-workflows", search: { view: "self-iteration" } });
    };

    const syncOverview = async () => {
      const outcome = await callSelfIterationOverview(prepared, {});
      if (cancelled || !outcome.ok) return;
      const data = outcome.value;
      setSelfIterationPendingCount(data.pendingCount);

      const newPending: string[] = [];
      const newlyReady: string[] = [];

      for (const proposal of data.proposals) {
        const prevStatus = seenStatesRef.current.get(proposal.id);
        seenStatesRef.current.set(proposal.id, proposal.status);
        if (!baselineLoadedRef.current) continue;

        if (prevStatus === undefined && proposal.status === "pending" && proposal.isUnread) {
          newPending.push(proposal.title);
        } else if (prevStatus !== "ready" && proposal.status === "ready") {
          newlyReady.push(proposal.title);
        }
      }

      if (newPending.length > 0) {
        const title =
          newPending.length === 1
            ? gt`New self-iteration proposal`
            : gt`${{ count: String(newPending.length) }} new self-iteration proposals`;
        const description =
          newPending.length === 1
            ? newPending[0]!
            : `${newPending[0]!} (+${newPending.length - 1})`;

        toastManager.add({
          type: "info",
          title,
          description,
          actionProps: {
            children: gt`Review`,
            onClick: openSelfIteration,
          },
        });
        notifyDesktop(title, description, openSelfIteration);
      }

      if (newlyReady.length > 0) {
        const title = gt`Self-iteration build ready`;
        const description = newlyReady[0]!;
        toastManager.add({
          type: "success",
          title,
          description,
          actionProps: {
            children: gt`View`,
            onClick: openSelfIteration,
          },
        });
        notifyDesktop(title, description, openSelfIteration);
      }

      baselineLoadedRef.current = true;
    };

    void syncOverview();
    const timer = window.setInterval(() => {
      void syncOverview();
    }, SYNC_INTERVAL_MS);
    const unsubscribeRefresh = subscribeSelfIterationRefresh(() => {
      void syncOverview();
    });

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      unsubscribeRefresh();
    };
  }, [gt, navigate, prepared]);

  return null;
}

function notifyDesktop(title: string, body: string, onClick: () => void) {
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
      const notice = new Notification(title, { body });
      notice.onclick = () => {
        window.focus();
        onClick();
      };
    } catch {
      // Ignore Notification errors on restricted contexts.
    }
  }
}
