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
import {
  openJiraWorkbench,
  setFeatureUnreadCount,
  setJiraThreadBindings,
  setJiraUnreadCount,
  subscribeJiraRefresh,
} from "./finecodeBus";
import { callJiraOverview } from "./finecodeClient";
import { getLatestJiraRound, resolveJiraWorkflowKind } from "./fineJiraHelpers";

const OVERVIEW_SYNC_INTERVAL_MS = 30_000;

export function FineJiraNotificationCoordinator() {
  const primaryEnvId = usePrimaryEnvironmentId();

  if (primaryEnvId === null) return null;
  return <FineJiraEnvironmentPoller environmentId={primaryEnvId} />;
}

function FineJiraEnvironmentPoller({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const alertedIssuesRef = useRef<Map<string, string>>(new Map());
  const alertedExpiredAccountsRef = useRef<Set<string>>(new Set());
  const alertedWorklogDraftRef = useRef<string | null>(null);
  const baselineLoadedRef = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Synchronize background Jira inbox unread count and desktop notifications with server polling state.
  useEffect(() => {
    if (!prepared) return;
    let cancelled = false;

    const syncOverview = async () => {
      const outcome = await callJiraOverview(prepared, {});
      if (cancelled || !outcome.ok) return;
      const data = outcome.value;
      let bugUnread = 0;
      let featureUnread = 0;
      for (const item of data.items) {
        if (!item.isUnread) continue;
        const kind = resolveJiraWorkflowKind({ item, round: getLatestJiraRound(item.rounds) });
        if (kind === "feature") featureUnread += 1;
        else bugUnread += 1;
      }
      setJiraUnreadCount(bugUnread);
      setFeatureUnreadCount(featureUnread + (data.worklog?.pendingDraft ? 1 : 0));
      setJiraThreadBindings(data.threadBindings ?? []);

      for (const account of data.accounts) {
        if (
          account.status === "auth_expired" &&
          !alertedExpiredAccountsRef.current.has(account.id)
        ) {
          alertedExpiredAccountsRef.current.add(account.id);
          toastManager.add({
            type: "warning",
            title: gt("Jira session expired"),
            description: `${account.name}: ${account.lastError ?? gt("Please sign in again.")}`,
            actionProps: {
              children: gt("Sign in"),
              onClick: () =>
                openJiraWorkbench({
                  tab: "accounts",
                  environmentId,
                }),
            },
          });
        } else if (account.status === "connected") {
          alertedExpiredAccountsRef.current.delete(account.id);
        }
      }

      const pendingDraft = data.worklog?.pendingDraft ?? null;
      if (pendingDraft) {
        const draftSig = `${pendingDraft.dateKey}:${pendingDraft.createdAt}`;
        if (alertedWorklogDraftRef.current !== draftSig) {
          alertedWorklogDraftRef.current = draftSig;
          toastManager.add({
            type: "warning",
            title: gt("Auto worklog failed ({date})", { date: pendingDraft.dateKey }),
            description:
              pendingDraft.error ?? gt("Refresh Jira session and retry the saved draft."),
            actionProps: {
              children: gt("Review"),
              onClick: () =>
                openJiraWorkbench({
                  mode: "feature",
                  tab: "rules",
                  environmentId,
                }),
            },
          });
        }
      } else {
        alertedWorklogDraftRef.current = null;
      }

      const freshToNotify = [];
      for (const item of data.items) {
        if (!item.isUnread) continue;
        const compositeKey = `${item.accountId}::${item.key}`;
        const signature = `${item.unreadReason ?? "new"}:${item.updated}`;
        const prevSig = alertedIssuesRef.current.get(compositeKey);
        if (prevSig !== signature) {
          alertedIssuesRef.current.set(compositeKey, signature);
          if (baselineLoadedRef.current) {
            freshToNotify.push(item);
          }
        }
      }
      baselineLoadedRef.current = true;

      if (freshToNotify.length === 0) return;

      const mode = getClientSettings().notificationMode;
      if (hasNotificationSound(mode)) {
        void playNotificationSound("input", () =>
          hasNotificationSound(getClientSettings().notificationMode),
        );
      }

      const top = freshToNotify[0]!;
      const topMode = resolveJiraWorkflowKind({
        item: top,
        round: getLatestJiraRound(top.rounds),
      });
      const title =
        freshToNotify.length === 1
          ? `${top.unreadReason === "updated" ? gt("Jira updated") : gt("New Jira task")}: ${top.key}`
          : gt("New Jira tasks arrived");
      const body =
        freshToNotify.length === 1
          ? `${top.priority ? `[${top.priority}] ` : ""}${top.summary}`
          : `${top.key} ${top.summary} (+${freshToNotify.length - 1})`;

      toastManager.add({
        type: "info",
        title,
        description: body,
        actionProps: {
          children: gt("Inspect"),
          onClick: () =>
            openJiraWorkbench({
              mode: topMode,
              tab: "tasks",
              environmentId,
              projectId: top.projectId,
              selectedIssue: { accountId: top.accountId, issueKey: top.key },
            }),
        },
      });

      if (
        hasDesktopNotifications(mode) &&
        typeof Notification !== "undefined" &&
        Notification.permission === "granted"
      ) {
        try {
          const notification = new Notification(title, {
            body,
            tag: `finecode-jira-${top.accountId}-${top.key}`,
          });
          notification.onclick = () => {
            window.focus();
            openJiraWorkbench({
              mode: topMode,
              tab: "tasks",
              environmentId,
              projectId: top.projectId,
              selectedIssue: { accountId: top.accountId, issueKey: top.key },
            });
          };
        } catch {
          // Ignore environments that block desktop Notification constructor.
        }
      }
    };

    void syncOverview();
    const timer = window.setInterval(() => {
      void syncOverview();
    }, OVERVIEW_SYNC_INTERVAL_MS);
    const onFocus = () => {
      void syncOverview();
    };
    const unsubscribeRefresh = subscribeJiraRefresh(() => {
      void syncOverview();
    });
    window.addEventListener("focus", onFocus);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      unsubscribeRefresh();
      window.removeEventListener("focus", onFocus);
    };
  }, [environmentId, gt, prepared]);

  return null;
}
