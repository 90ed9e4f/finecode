import { CommandId, type ThreadId } from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";

const LEADING_JIRA_KEY_RE = /^([A-Z][A-Z0-9_]+-\d+)(?:\s*[-:：]\s*|\s+|$)/i;

export function applyJiraKeyPrefixToThreadTitle(currentTitle: string, issueKey: string): string {
  const normalizedKey = issueKey.trim().toUpperCase();
  if (!normalizedKey) return currentTitle;
  const trimmed = currentTitle.trim();
  if (!trimmed) return normalizedKey;
  const withoutOldKey = trimmed.replace(LEADING_JIRA_KEY_RE, "").trim();
  return withoutOldKey ? `${normalizedKey} ${withoutOldKey}` : normalizedKey;
}

export function stripJiraKeyPrefixFromThreadTitle(
  currentTitle: string,
  issueKey?: string | null,
): string {
  const trimmed = currentTitle.trim();
  if (!trimmed) return currentTitle;
  const match = trimmed.match(LEADING_JIRA_KEY_RE);
  if (!match?.[1]) return currentTitle;
  if (issueKey && match[1].toUpperCase() !== issueKey.trim().toUpperCase()) {
    return currentTitle;
  }
  const remainder = trimmed.slice(match[0].length).trim();
  return remainder || currentTitle;
}

export const syncThreadJiraTitlePrefix = Effect.fn("FineJira.syncThreadJiraTitlePrefix")(
  function* (input: {
    readonly threadId: ThreadId;
    readonly issueKey: string | null;
    readonly previousIssueKey?: string | null;
  }) {
    const threadsOpt = yield* Effect.serviceOption(ThreadManagement.ThreadManagementService);
    const randomOpt = yield* Effect.serviceOption(SecureRandom.SecureRandom);
    if (Option.isNone(threadsOpt) || Option.isNone(randomOpt)) return;

    const threads = threadsOpt.value;
    const shell = yield* threads
      .getThreadShell(input.threadId)
      .pipe(Effect.orElseSucceed(() => null));
    if (!shell || shell.deletedAt !== null) return;

    const nextTitle = input.issueKey
      ? applyJiraKeyPrefixToThreadTitle(shell.title, input.issueKey)
      : stripJiraKeyPrefixFromThreadTitle(shell.title, input.previousIssueKey);
    if (nextTitle === shell.title) return;

    const uuid = yield* randomOpt.value
      .uuidV4()
      .pipe(Effect.orElseSucceed(() => `jira-title-${input.threadId}`));
    yield* threads
      .dispatch({
        type: "thread.metadata.update",
        commandId: CommandId.make(uuid),
        threadId: input.threadId,
        title: nextTitle,
      })
      .pipe(Effect.ignore);
  },
);
