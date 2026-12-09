import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import type {
  FineJiraAccount,
  FineJiraCreateIssueResult,
  FineJiraCreateMetaResult,
  FineJiraProjectFeatureProfile,
  FineJiraTaskCategory,
  FineJiraUserOption,
  ProjectId,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  Link2Icon,
  MessageSquareTextIcon,
  PlayIcon,
  RefreshCwIcon,
  SearchIcon,
  SendIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { callJiraAssignableUsers, callJiraCreateIssue, callJiraCreateMeta } from "./finecodeClient";
import {
  extractJiraIssueKey,
  formatStructuredFeatureTitle,
  JIRA_TASK_CATEGORIES,
} from "./fineJiraHelpers";

export type FeatureCreateNextAction = "adopt_current" | "new_thread" | "none";

const TEST_SUBTASK_NAME_RE = /(?:测试|qa|test|bug)/i;

function pickNonTestSubtaskName(names: ReadonlyArray<string>): string | null {
  const nonTest = names.filter((n) => !TEST_SUBTASK_NAME_RE.test(n));
  const pool = nonTest.length > 0 ? nonTest : names;
  const preferred = [
    /^客户定制子任务$/i,
    /^研发子任务$/i,
    /^开发子任务$/i,
    /^子任务$/i,
    /^sub-?task$/i,
  ];
  for (const re of preferred) {
    const hit = pool.find((n) => re.test(n));
    if (hit) return hit;
  }
  return pool[0] ?? null;
}

const STANDARD_CREATE_FIELD_KEYS = new Set([
  "project",
  "issuetype",
  "summary",
  "description",
  "priority",
  "assignee",
  "reporter",
  "parent",
  "labels",
]);

export interface FineJiraCreateIssueDrawerProps {
  readonly prepared: PreparedConnection | null;
  readonly accounts: ReadonlyArray<FineJiraAccount>;
  readonly projectId: ProjectId | null;
  readonly featureProfile: FineJiraProjectFeatureProfile | null;
  readonly currentThreadRef?: ScopedThreadRef | null;
  readonly onRequestChatSummarize?: (() => void) | undefined;
  readonly onCreated: (input: {
    readonly issue: FineJiraCreateIssueResult;
    readonly afterCreate: FeatureCreateNextAction;
    readonly baseBranch: string;
    readonly docDir: string;
  }) => Promise<void>;
  readonly onCancel: () => void;
}

export function FineJiraCreateIssueDrawer({
  prepared,
  accounts,
  projectId,
  featureProfile,
  currentThreadRef = null,
  onRequestChatSummarize,
  onCreated,
  onCancel,
}: FineJiraCreateIssueDrawerProps) {
  const gt = useGT();
  const defaultAccount =
    (featureProfile ? accounts.find((a) => a.id === featureProfile.accountId) : undefined) ??
    accounts.find((a) => a.authType === "cookie") ??
    accounts[0] ??
    null;

  const initialParentKey = featureProfile?.parentIssueKey ?? "";
  const initialProjectKey =
    featureProfile?.projectKey ?? (initialParentKey ? (initialParentKey.split("-")[0] ?? "") : "");
  const initialIssueType =
    featureProfile?.subtaskIssueType && !TEST_SUBTASK_NAME_RE.test(featureProfile.subtaskIssueType)
      ? featureProfile.subtaskIssueType
      : initialParentKey
        ? "子任务"
        : "Task";

  const [accountId, setAccountId] = useState(defaultAccount?.id ?? "");
  const [meta, setMeta] = useState<FineJiraCreateMetaResult | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(false);

  const [asSubtask, setAsSubtask] = useState(Boolean(initialParentKey));
  const [parentKeyInput, setParentKeyInput] = useState(initialParentKey);
  const [projectKey, setProjectKey] = useState(initialProjectKey);
  const [issueType, setIssueType] = useState(initialIssueType);
  const [priority, setPriority] = useState("");
  const [taskCategory, setTaskCategory] = useState<FineJiraTaskCategory>("feature");
  const [topic, setTopic] = useState("");
  const [content, setContent] = useState("");
  const [description, setDescription] = useState("");
  const [extraFields, setExtraFields] = useState<Record<string, string>>({});
  const [assignMode, setAssignMode] = useState<"self" | "colleague">("self");
  const [assigneeQuery, setAssigneeQuery] = useState("");
  const [assignableUsers, setAssignableUsers] = useState<ReadonlyArray<FineJiraUserOption>>([]);
  const [assigneeUsername, setAssigneeUsername] = useState("");
  const [baseBranch, setBaseBranch] = useState(featureProfile?.baseBranch ?? "feature");
  const [docDir, setDocDir] = useState(featureProfile?.docDir ?? "docs/features");
  const [submitting, setSubmitting] = useState(false);

  const parsedParentKey = extractJiraIssueKey(parentKeyInput);
  const effectiveProjectKey =
    (asSubtask && parsedParentKey ? parsedParentKey.split("-")[0] : null) || projectKey.trim();
  const selectedAccount = accounts.find((a) => a.id === accountId) ?? null;
  const selectedCategoryMeta =
    JIRA_TASK_CATEGORIES.find((c) => c.id === taskCategory) ?? JIRA_TASK_CATEGORIES[0]!;
  const selectedMetaProject =
    meta?.projects.find((p) => p.key.toUpperCase() === effectiveProjectKey.toUpperCase()) ?? null;
  const availableIssueTypes = selectedMetaProject
    ? selectedMetaProject.issueTypes.filter((t) =>
        asSubtask ? t.subtask === true : t.subtask !== true,
      )
    : [];
  const selectableIssueTypes =
    availableIssueTypes.length > 0 ? availableIssueTypes : (selectedMetaProject?.issueTypes ?? []);
  const selectedIssueTypeMeta =
    selectableIssueTypes.find((t) => t.name === issueType) ?? selectableIssueTypes[0] ?? null;
  const requiredExtraFields = (selectedIssueTypeMeta?.fields ?? []).filter(
    (f) => f.required && !f.hasDefaultValue && !STANDARD_CREATE_FIELD_KEYS.has(f.key),
  );

  const formattedPreview = formatStructuredFeatureTitle({
    category: taskCategory,
    topic,
    content,
  });
  const recentTopics = featureProfile?.recentTopics ?? [];

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Auto-fetch Jira create metadata on open or site switch so issue types show as a real selector.
  useEffect(() => {
    if (!prepared || !accountId) return;
    let cancelled = false;
    void callJiraCreateMeta(prepared, {
      accountId,
      ...(effectiveProjectKey ? { projectKey: effectiveProjectKey } : {}),
    }).then((outcome) => {
      if (cancelled || !outcome.ok) return;
      setMeta(outcome.value);
      const matchedProj =
        outcome.value.projects.find(
          (p) => p.key.toUpperCase() === effectiveProjectKey.toUpperCase(),
        ) ?? outcome.value.projects[0];
      if (matchedProj) {
        if (!effectiveProjectKey) setProjectKey(matchedProj.key);
        const candidates = matchedProj.issueTypes.filter((t) =>
          asSubtask ? t.subtask === true : t.subtask !== true,
        );
        const pool = candidates.length > 0 ? candidates : matchedProj.issueTypes;
        setIssueType((prev) => {
          const validNonTest =
            pool.some((t) => t.name === prev) && (!asSubtask || !TEST_SUBTASK_NAME_RE.test(prev));
          if (validNonTest) return prev;
          return (
            (asSubtask ? pickNonTestSubtaskName(pool.map((t) => t.name)) : pool[0]?.name) ?? prev
          );
        });
      }
      if (outcome.value.priorities[0]) {
        const defaultPriority = outcome.value.priorities[0].name;
        setPriority((prev) => prev || defaultPriority);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [prepared, accountId, effectiveProjectKey, asSubtask]);

  const handleLoadMeta = async (
    targetAccountId = accountId,
    targetProjectKey = effectiveProjectKey,
  ) => {
    if (!prepared || !targetAccountId) return;
    setLoadingMeta(true);
    const outcome = await callJiraCreateMeta(prepared, {
      accountId: targetAccountId,
      ...(targetProjectKey.trim() ? { projectKey: targetProjectKey.trim() } : {}),
    });
    setLoadingMeta(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Failed to load Jira project metadata"),
        description: outcome.error,
      });
      return;
    }
    setMeta(outcome.value);
    const matchedProj =
      outcome.value.projects.find(
        (p) => p.key.toUpperCase() === targetProjectKey.trim().toUpperCase(),
      ) ?? outcome.value.projects[0];
    if (matchedProj) {
      if (!effectiveProjectKey) setProjectKey(matchedProj.key);
      const candidates = matchedProj.issueTypes.filter((t) =>
        asSubtask ? t.subtask === true : t.subtask !== true,
      );
      const pool = candidates.length > 0 ? candidates : matchedProj.issueTypes;
      const preferredName = asSubtask
        ? pickNonTestSubtaskName(pool.map((t) => t.name))
        : (pool[0]?.name ?? null);
      if (preferredName) {
        setIssueType(preferredName);
      }
    }
    if (!priority && outcome.value.priorities[0]) {
      setPriority(outcome.value.priorities[0].name);
    }
  };

  const handleSearchColleagues = async () => {
    if (!prepared || !accountId || !effectiveProjectKey) {
      toastManager.add({
        type: "warning",
        title: gt("Enter Jira project key or parent issue first"),
      });
      return;
    }
    const outcome = await callJiraAssignableUsers(prepared, {
      accountId,
      projectKey: effectiveProjectKey,
      query: assigneeQuery.trim(),
    });
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Failed to search users"),
        description: outcome.error,
      });
      return;
    }
    setAssignableUsers(outcome.value.users);
  };

  const handleSubmit = async (afterCreate: FeatureCreateNextAction) => {
    if (!prepared || submitting) return;
    if (asSubtask && !parsedParentKey) {
      toastManager.add({
        type: "error",
        title: gt("Please enter a valid parent issue key (for example PROJ-100)"),
      });
      return;
    }
    if (!accountId || !effectiveProjectKey || !issueType.trim() || !content.trim()) {
      toastManager.add({
        type: "error",
        title: gt("Please fill Jira site, project, issue type, and task content"),
      });
      return;
    }
    if (assignMode === "colleague" && !assigneeUsername.trim()) {
      toastManager.add({
        type: "error",
        title: gt("Please select or enter a colleague username"),
      });
      return;
    }

    const customFields: Record<string, unknown> = {};
    for (const field of requiredExtraFields) {
      const val = extraFields[field.key]?.trim();
      if (!val) {
        toastManager.add({
          type: "error",
          title: gt("Required Jira field missing: {field}", { field: field.name }),
        });
        return;
      }
      if (field.allowedValues.length > 0) {
        const opt = field.allowedValues.find((o) => o.id === val || o.name === val);
        customFields[field.key] = opt
          ? field.schemaType === "array"
            ? [{ id: opt.id }]
            : { id: opt.id }
          : val;
      } else {
        customFields[field.key] = val;
      }
    }

    const selectedAccount = accounts.find((a) => a.id === accountId);
    const resolvedAssignee =
      assignMode === "colleague"
        ? assigneeUsername.trim()
        : (selectedAccount?.viewerUsername ?? (selectedAccount?.username || null));

    setSubmitting(true);
    const outcome = await callJiraCreateIssue(prepared, {
      accountId,
      projectKey: effectiveProjectKey,
      issueType: issueType.trim(),
      summary: content.trim(),
      taskCategory,
      ...(topic.trim() ? { topic: topic.trim() } : {}),
      ...(asSubtask && parsedParentKey ? { parentKey: parsedParentKey } : {}),
      ...(description.trim() ? { description: description.trim() } : {}),
      ...(priority.trim() ? { priority: priority.trim() } : {}),
      ...(resolvedAssignee ? { assigneeUsername: resolvedAssignee } : {}),
      ...(Object.keys(customFields).length > 0 ? { customFields } : {}),
      ...(projectId ? { projectId } : {}),
      workflowKind: "feature",
      docDir: docDir.trim() || "docs/features",
    });
    setSubmitting(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Failed to create Jira issue"),
        description: outcome.error,
      });
      return;
    }
    await onCreated({
      issue: outcome.value,
      afterCreate: assignMode === "self" ? afterCreate : "none",
      baseBranch: baseBranch.trim() || "feature",
      docDir: docDir.trim() || "docs/features",
    });
  };

  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-semibold text-foreground">
          <T>New Feature / Refactor Task</T>
        </div>
        <div className="flex items-center gap-1">
          {onRequestChatSummarize ? (
            <Button
              size="xs"
              variant="outline"
              disabled={submitting}
              onClick={onRequestChatSummarize}
            >
              <MessageSquareTextIcon className="size-3" />
              <T>Summarize in chat</T>
            </Button>
          ) : null}
          <Button size="xs" variant="ghost" onClick={onCancel}>
            <T>Cancel</T>
          </Button>
        </div>
      </div>

      <div className="space-y-2.5 rounded-md border border-border bg-card p-2.5">
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <Label>
              <T>Jira site</T>
            </Label>
            <Button
              size="xs"
              variant="ghost"
              disabled={loadingMeta || !prepared || !accountId}
              onClick={() => void handleLoadMeta(accountId, effectiveProjectKey)}
            >
              <RefreshCwIcon className="size-3" />
              <T>Load metadata</T>
            </Button>
          </div>
          <Select
            value={accountId}
            onValueChange={(value) => {
              const next = value ?? "";
              setAccountId(next);
              setMeta(null);
            }}
          >
            <SelectTrigger>
              <SelectValue>{selectedAccount?.name ?? gt("Select Jira site")}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {accounts.map((acc) => (
                <SelectItem key={acc.id} value={acc.id}>
                  {acc.name}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>

        {/* Subtask parent binding toggle */}
        <div className="space-y-1.5 rounded border border-border/70 bg-muted/20 p-2">
          <label className="flex items-center gap-1.5 text-xs">
            <input
              type="checkbox"
              checked={asSubtask}
              onChange={(e) => {
                const checked = e.target.checked;
                setAsSubtask(checked);
                if (checked) {
                  setIssueType(featureProfile?.subtaskIssueType ?? "子任务");
                } else if (issueType === "子任务") {
                  setIssueType("Task");
                }
              }}
            />
            <T>Create as sub-task under project parent issue</T>
          </label>
          {asSubtask ? (
            <div className="space-y-1">
              <Input
                value={parentKeyInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setParentKeyInput(val);
                  const extracted = extractJiraIssueKey(val);
                  if (extracted) {
                    setProjectKey(extracted.split("-")[0] ?? projectKey);
                  }
                }}
                placeholder={gt("Parent key or URL (e.g. PROJ-100)")}
              />
              {featureProfile?.parentIssueKey &&
              parsedParentKey === featureProfile.parentIssueKey &&
              featureProfile.parentIssueSummary ? (
                <div className="truncate text-2xs text-muted-foreground">
                  {featureProfile.parentIssueKey} · {featureProfile.parentIssueSummary}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label>
              <T>Jira project</T>
            </Label>
            {meta && meta.projects.length > 0 && !asSubtask ? (
              <Select
                value={projectKey}
                onValueChange={(value) => {
                  const nextKey = value ?? "";
                  setProjectKey(nextKey);
                  const found = meta.projects.find((p) => p.key === nextKey);
                  if (found?.issueTypes[0]) {
                    setIssueType(found.issueTypes[0].name);
                  }
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder={gt("Project")} />
                </SelectTrigger>
                <SelectPopup>
                  {meta.projects.map((p) => (
                    <SelectItem key={p.key} value={p.key}>
                      {p.key} · {p.name}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            ) : (
              <Input
                value={effectiveProjectKey}
                disabled={asSubtask && parsedParentKey !== null}
                onChange={(e) => setProjectKey(e.target.value)}
                placeholder={gt("e.g. JSD")}
              />
            )}
          </div>

          <div className="space-y-1">
            <Label>{asSubtask ? <T>Sub-task type</T> : <T>Issue type</T>}</Label>
            {selectableIssueTypes.length > 0 ? (
              <Select value={issueType} onValueChange={(value) => setIssueType(value ?? issueType)}>
                <SelectTrigger>
                  <SelectValue placeholder={gt("Issue type")} />
                </SelectTrigger>
                <SelectPopup>
                  {selectableIssueTypes.map((t) => (
                    <SelectItem key={t.id} value={t.name}>
                      {t.name}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            ) : (
              <Input
                value={issueType}
                onChange={(e) => setIssueType(e.target.value)}
                placeholder={gt("Sub-task / Task")}
              />
            )}
          </div>
        </div>

        {/* Standardized 3-part Naming: [Type] Topic：Task content */}
        <div className="grid grid-cols-3 gap-2">
          <div className="space-y-1">
            <Label>
              <T>Category tag</T>
            </Label>
            <Select
              value={taskCategory}
              onValueChange={(value) => {
                if (
                  value === "feature" ||
                  value === "refactor" ||
                  value === "enhancement" ||
                  value === "spike" ||
                  value === "experiment"
                ) {
                  setTaskCategory(value);
                }
              }}
            >
              <SelectTrigger>
                <SelectValue>{selectedCategoryMeta.prefix}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {JIRA_TASK_CATEGORIES.map((cat) => (
                  <SelectItem key={cat.id} value={cat.id}>
                    {cat.prefix}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
          <div className="col-span-2 space-y-1">
            <Label>
              <T>Topic (for grouping)</T>
            </Label>
            <Input
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder={gt("e.g. Permissions / Node Renderer")}
            />
          </div>
        </div>

        {recentTopics.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1">
            {recentTopics.slice(0, 6).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTopic(t)}
                className={`rounded border px-1.5 py-0.5 text-2xs transition-colors ${
                  topic === t
                    ? "border-foreground/40 bg-muted font-medium text-foreground"
                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        ) : null}

        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <Label>
              <T>Task content</T>
            </Label>
            {formattedPreview ? (
              <span
                className={`font-mono text-2xs ${
                  formattedPreview.length > 32
                    ? "text-destructive"
                    : formattedPreview.length > 28
                      ? "text-warning-foreground"
                      : "text-muted-foreground"
                }`}
              >
                {formattedPreview.length}/28
              </span>
            ) : null}
          </div>
          <Input
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder={gt("Deliverable action, e.g. Extract layout calculation")}
          />
          {formattedPreview ? (
            <div className="flex items-center gap-1.5 rounded bg-muted/40 px-2 py-1 text-2xs text-foreground">
              <span className="truncate">{formattedPreview}</span>
              <Badge size="sm" variant="outline" className="ml-auto shrink-0">
                {taskCategory}
              </Badge>
            </div>
          ) : null}
        </div>

        {requiredExtraFields.length > 0 ? (
          <div className="space-y-2 rounded border border-border/70 bg-muted/20 p-2">
            <div className="text-2xs font-medium text-muted-foreground">
              <T>
                Required Jira fields (<Var>{requiredExtraFields.length}</Var>)
              </T>
            </div>
            {requiredExtraFields.map((field) => (
              <div key={field.key} className="space-y-1">
                <Label>{field.name}</Label>
                {field.allowedValues.length > 0 ? (
                  <Select
                    value={extraFields[field.key] ?? ""}
                    onValueChange={(value) =>
                      setExtraFields((prev) => ({ ...prev, [field.key]: value ?? "" }))
                    }
                  >
                    <SelectTrigger>
                      <SelectValue placeholder={field.name} />
                    </SelectTrigger>
                    <SelectPopup>
                      {field.allowedValues.map((opt) => (
                        <SelectItem key={opt.id} value={opt.id}>
                          {opt.name}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                ) : (
                  <Input
                    value={extraFields[field.key] ?? ""}
                    onChange={(e) =>
                      setExtraFields((prev) => ({ ...prev, [field.key]: e.target.value }))
                    }
                    placeholder={field.name}
                  />
                )}
              </div>
            ))}
          </div>
        ) : null}

        <div className="space-y-1">
          <Label>
            <T>Brief goal & doc link / path</T>
          </Label>
          <Textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={gt(
              "One-line goal + KMS design doc URL or repo doc path (e.g. doc/specs/xxx.md)",
            )}
          />
        </div>

        <div className="space-y-1.5">
          <Label>
            <T>Owner</T>
          </Label>
          <div className="inline-flex overflow-hidden rounded-md border border-border">
            <button
              type="button"
              onClick={() => setAssignMode("self")}
              className={`border-r border-border px-2.5 py-1 text-xs ${
                assignMode === "self"
                  ? "bg-muted font-semibold text-foreground"
                  : "bg-background text-muted-foreground hover:text-foreground"
              }`}
            >
              <T>Develop myself</T>
            </button>
            <button
              type="button"
              onClick={() => setAssignMode("colleague")}
              className={`px-2.5 py-1 text-xs ${
                assignMode === "colleague"
                  ? "bg-muted font-semibold text-foreground"
                  : "bg-background text-muted-foreground hover:text-foreground"
              }`}
            >
              <T>Assign colleague</T>
            </button>
          </div>
        </div>

        {assignMode === "colleague" ? (
          <div className="space-y-1.5 rounded border border-border/70 bg-muted/20 p-2">
            <div className="flex items-center gap-1.5">
              <Input
                value={assigneeQuery}
                onChange={(e) => setAssigneeQuery(e.target.value)}
                placeholder={gt("Search colleague name or username...")}
              />
              <Button size="xs" variant="outline" onClick={() => void handleSearchColleagues()}>
                <SearchIcon className="size-3" />
              </Button>
            </div>
            {assignableUsers.length > 0 ? (
              <div className="max-h-28 space-y-0.5 overflow-y-auto">
                {assignableUsers.map((user) => (
                  <button
                    key={user.username}
                    type="button"
                    onClick={() => setAssigneeUsername(user.username)}
                    className={`flex w-full items-center justify-between rounded px-2 py-1 text-left text-xs ${
                      assigneeUsername === user.username
                        ? "bg-primary/15 font-medium text-foreground"
                        : "hover:bg-muted/60 text-foreground/85"
                    }`}
                  >
                    <span>{user.displayName}</span>
                    <span className="font-mono text-2xs text-muted-foreground">
                      {user.username}
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
            <Input
              value={assigneeUsername}
              onChange={(e) => setAssigneeUsername(e.target.value)}
              placeholder={gt("Colleague Jira username")}
            />
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label>
                <T>Base branch</T>
              </Label>
              <Input
                value={baseBranch}
                onChange={(e) => setBaseBranch(e.target.value)}
                placeholder="feature"
              />
            </div>
            <div className="space-y-1">
              <Label>
                <T>Docs directory</T>
              </Label>
              <Input
                value={docDir}
                onChange={(e) => setDocDir(e.target.value)}
                placeholder="docs/features"
              />
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          {assignMode === "self" ? (
            <>
              {currentThreadRef ? (
                <Button
                  size="xs"
                  disabled={submitting || !prepared}
                  onClick={() => void handleSubmit("adopt_current")}
                >
                  <Link2Icon className="size-3" />
                  <T>Create & adopt current chat</T>
                </Button>
              ) : null}
              <Button
                size="xs"
                variant={currentThreadRef ? "outline" : "default"}
                disabled={submitting || !prepared}
                onClick={() => void handleSubmit("new_thread")}
              >
                <PlayIcon className="size-3" />
                <T>Create & start new session</T>
              </Button>
              <Button
                size="xs"
                variant="ghost"
                disabled={submitting || !prepared}
                onClick={() => void handleSubmit("none")}
              >
                <T>Create issue only</T>
              </Button>
            </>
          ) : (
            <Button
              size="xs"
              disabled={submitting || !prepared}
              onClick={() => void handleSubmit("none")}
            >
              <SendIcon className="size-3" />
              <T>Create & assign colleague</T>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
