import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import type {
  EnvironmentId,
  FineJiraAccount,
  FineJiraAuthType,
  FineJiraFavouriteFilter,
  FineJiraOverviewResult,
  FineJiraProjectRule,
  FineJiraRunWorklogResult,
  FineJiraTestJqlResult,
  ProjectId,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  CheckCircle2Icon,
  ClockIcon,
  DownloadIcon,
  GitBranchIcon,
  GlobeIcon,
  KeyRoundIcon,
  Link2Icon,
  PlayIcon,
  PlusIcon,
  PuzzleIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import { useProjects } from "~/state/entities";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import {
  callJiraDeleteAccount,
  callJiraDeleteFeatureProfile,
  callJiraDeleteRule,
  callJiraFavouriteFilters,
  callJiraProbeAccount,
  callJiraRunDailyWorklog,
  callJiraTestJql,
  callJiraUpdateWorklogConfig,
  callJiraUpsertAccount,
  callJiraUpsertFeatureProfile,
  callJiraUpsertRule,
  callProjectStatus,
} from "./finecodeClient";
import {
  buildFanRuanPluginBugJql,
  formatWorklogHoursCompact,
  parsePastedJiraSearchUrl,
} from "./fineJiraHelpers";

export function FineJiraAccountsTab({
  prepared,
  accounts,
  onMutated,
}: {
  readonly prepared: PreparedConnection | null;
  readonly accounts: ReadonlyArray<FineJiraAccount>;
  readonly onMutated: () => Promise<void>;
}) {
  const gt = useGT();
  const [editingId, setEditingId] = useState<string | null>(accounts[0]?.id ?? null);
  const [creatingNew, setCreatingNew] = useState(false);

  const selected = creatingNew
    ? null
    : (accounts.find((a) => a.id === editingId) ?? accounts[0] ?? null);

  const [name, setName] = useState(selected?.name ?? "");
  const [baseUrl, setBaseUrl] = useState(selected?.baseUrl ?? "https://");
  const [authType, setAuthType] = useState<FineJiraAuthType>(selected?.authType ?? "basic");
  const [username, setUsername] = useState(selected?.username ?? "");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState<"save" | "probe" | "sso" | "delete" | null>(null);

  const loadAccountIntoForm = (account: FineJiraAccount | null, isNew: boolean) => {
    setCreatingNew(isNew);
    setEditingId(account?.id ?? null);
    setName(account?.name ?? "");
    setBaseUrl(account?.baseUrl ?? "https://");
    setAuthType(account?.authType ?? "basic");
    setUsername(account?.username ?? "");
    setSecret("");
  };

  const handleSave = async () => {
    if (!prepared) return;
    if (!name.trim() || !baseUrl.trim()) {
      toastManager.add({
        type: "error",
        title: gt`Please enter account name and Jira URL`,
      });
      return;
    }
    setBusy("save");
    const outcome = await callJiraUpsertAccount(prepared, {
      ...(selected ? { id: selected.id } : {}),
      name: name.trim(),
      baseUrl: baseUrl.trim(),
      authType,
      username: username.trim(),
      ...(secret.trim() ? { secret: secret.trim() } : {}),
    });
    setBusy(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Failed to save Jira account`,
        description: outcome.error,
      });
      return;
    }
    setSecret("");
    setCreatingNew(false);
    setEditingId(outcome.value.id);
    await onMutated();
    toastManager.add({
      type: outcome.value.status === "connected" ? "success" : "info",
      title:
        outcome.value.status === "connected" ? gt`Jira account connected` : gt`Jira account saved`,
      description:
        outcome.value.status === "connected"
          ? `${outcome.value.viewerDisplayName ?? outcome.value.viewerUsername ?? ""}`
          : (outcome.value.lastError ?? undefined),
    });
  };

  const handleProbe = async (accountId: string) => {
    if (!prepared) return;
    setBusy("probe");
    const outcome = await callJiraProbeAccount(prepared, { accountId });
    setBusy(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Connection test failed`,
        description: outcome.error,
      });
      return;
    }
    await onMutated();
    toastManager.add({
      type: outcome.value.status === "connected" ? "success" : "warning",
      title:
        outcome.value.status === "connected"
          ? gt`Connection verified`
          : gt`Connection needs attention`,
      description:
        outcome.value.status === "connected"
          ? `${outcome.value.viewerDisplayName ?? outcome.value.viewerUsername ?? ""}`
          : (outcome.value.lastError ?? undefined),
    });
  };

  const handleDesktopSsoLogin = async () => {
    const capture = window.desktopBridge?.captureSsoCookies;
    if (!capture || !prepared) return;
    if (!baseUrl.trim()) return;
    setBusy("sso");
    try {
      const captured = await capture({
        baseUrl: baseUrl.trim(),
        verifyPath: "/rest/api/2/myself",
      });
      if (!captured) {
        setBusy(null);
        return;
      }
      const outcome = await callJiraUpsertAccount(prepared, {
        ...(selected ? { id: selected.id } : {}),
        name: name.trim() || baseUrl.trim(),
        baseUrl: baseUrl.trim(),
        authType: "cookie",
        username: username.trim(),
        secret: captured.cookie,
      });
      setBusy(null);
      if (!outcome.ok) {
        toastManager.add({
          type: "error",
          title: gt`Failed to save SSO session`,
          description: outcome.error,
        });
        return;
      }
      setSecret("");
      setCreatingNew(false);
      setEditingId(outcome.value.id);
      await onMutated();
      toastManager.add({
        type: "success",
        title: gt`SSO sign-in succeeded`,
        description: outcome.value.viewerDisplayName ?? outcome.value.viewerUsername ?? undefined,
      });
    } catch (error) {
      setBusy(null);
      toastManager.add({
        type: "error",
        title: gt`SSO sign-in failed`,
        description: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const handleDelete = async (accountId: string) => {
    if (!prepared) return;
    setBusy("delete");
    const outcome = await callJiraDeleteAccount(prepared, { accountId });
    setBusy(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Failed to remove Jira account`,
        description: outcome.error,
      });
      return;
    }
    await onMutated();
    const next = accounts.find((a) => a.id !== accountId) ?? null;
    loadAccountIntoForm(next, next === null);
  };

  const hasDesktopSso = typeof window.desktopBridge?.captureSsoCookies === "function";

  return (
    <div className="grid grid-cols-1 gap-4 @[720px]:grid-cols-12">
      <div className="space-y-2 @[720px]:col-span-5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted-foreground">
            <T>Configured Jira sites</T>
          </span>
          <Button size="xs" variant="outline" onClick={() => loadAccountIntoForm(null, true)}>
            <PlusIcon className="size-3.5" />
            <T>Add site</T>
          </Button>
        </div>

        <div className="space-y-1.5">
          {accounts.map((acc) => {
            const isSelected = !creatingNew && selected?.id === acc.id;
            return (
              <button
                key={acc.id}
                type="button"
                onClick={() => loadAccountIntoForm(acc, false)}
                className={`flex w-full flex-col gap-1 rounded-md border p-2.5 text-left transition-colors ${
                  isSelected
                    ? "border-primary/60 bg-primary/5"
                    : "border-border/70 bg-background/60 hover:bg-accent/40"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-medium text-foreground">{acc.name}</span>
                  <Badge
                    size="sm"
                    variant={
                      acc.status === "connected"
                        ? "success"
                        : acc.status === "auth_expired"
                          ? "warning"
                          : acc.status === "error"
                            ? "error"
                            : "secondary"
                    }
                  >
                    {acc.status === "connected" ? (
                      <T>Connected</T>
                    ) : acc.status === "auth_expired" ? (
                      <T>Session expired</T>
                    ) : acc.status === "error" ? (
                      <T>Error</T>
                    ) : (
                      <T>Unverified</T>
                    )}
                  </Badge>
                </div>
                <div className="truncate font-mono text-2xs text-muted-foreground">
                  {acc.baseUrl}
                </div>
                <div className="flex items-center justify-between text-2xs text-muted-foreground">
                  <span>
                    {acc.authType === "basic" ? <T>Username & password</T> : <T>SSO Cookie</T>}
                  </span>
                  {acc.viewerDisplayName ? <span>{acc.viewerDisplayName}</span> : null}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-3 rounded-md border border-border/70 bg-muted/20 p-3 @[720px]:col-span-7">
        <div className="flex items-center justify-between">
          <div className="text-sm font-medium">
            {creatingNew ? <T>Add Jira Server site</T> : selected?.name}
          </div>
          {!creatingNew && selected ? (
            <div className="flex items-center gap-1.5">
              <Button
                size="xs"
                variant="outline"
                disabled={busy !== null || !selected.hasSecret}
                onClick={() => void handleProbe(selected.id)}
              >
                <CheckCircle2Icon className="size-3.5" />
                <T>Test connection</T>
              </Button>
              <Button
                size="xs"
                variant="ghost"
                disabled={busy !== null}
                onClick={() => void handleDelete(selected.id)}
              >
                <Trash2Icon className="size-3.5" />
              </Button>
            </div>
          ) : null}
        </div>

        {selected?.lastError ? (
          <div className="rounded-md border border-warning/40 bg-warning/10 px-2.5 py-2 text-xs text-warning-foreground">
            {selected.lastError}
          </div>
        ) : null}

        <div className="grid gap-3">
          <div className="grid gap-1">
            <Label htmlFor="fine-jira-acc-name">
              <T>Display name</T>
            </Label>
            <Input
              id="fine-jira-acc-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={gt`e.g. Team Jira (jira.example.com)`}
            />
          </div>

          <div className="grid gap-1">
            <Label htmlFor="fine-jira-acc-url">
              <T>Jira server URL</T>
            </Label>
            <Input
              id="fine-jira-acc-url"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://jira.example.com"
            />
          </div>

          <div className="grid gap-1">
            <Label>
              <T>Authentication mode</T>
            </Label>
            <div className="flex gap-2">
              <Button
                size="xs"
                variant={authType === "basic" ? "default" : "outline"}
                onClick={() => setAuthType("basic")}
              >
                <KeyRoundIcon className="size-3.5" />
                <T>Username & password</T>
              </Button>
              <Button
                size="xs"
                variant={authType === "cookie" ? "default" : "outline"}
                onClick={() => setAuthType("cookie")}
              >
                <GlobeIcon className="size-3.5" />
                <T>SSO Cookie</T>
              </Button>
            </div>
          </div>

          {authType === "basic" ? (
            <>
              <div className="grid gap-1">
                <Label htmlFor="fine-jira-acc-user">
                  <T>Username</T>
                </Label>
                <Input
                  id="fine-jira-acc-user"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={gt`Jira username`}
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="fine-jira-acc-pass">
                  <T>Password</T>
                </Label>
                <Input
                  id="fine-jira-acc-pass"
                  type="password"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  placeholder={
                    selected?.hasSecret
                      ? gt`Saved (leave blank to keep existing)`
                      : gt`Enter Jira password`
                  }
                />
              </div>
            </>
          ) : (
            <div className="space-y-2">
              {hasDesktopSso ? (
                <div className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-background/70 p-2.5">
                  <div className="text-xs text-muted-foreground">
                    <T>
                      Sign in through the corporate SSO window and FineCode will sync session
                      cookies automatically.
                    </T>
                  </div>
                  <Button
                    size="xs"
                    disabled={busy !== null}
                    onClick={() => void handleDesktopSsoLogin()}
                  >
                    <GlobeIcon className="size-3.5" />
                    <T>Sign in via SSO</T>
                  </Button>
                </div>
              ) : null}
              <div className="grid gap-1">
                <Label htmlFor="fine-jira-acc-cookie">
                  <T>Cookie header (manual fallback)</T>
                </Label>
                <Textarea
                  id="fine-jira-acc-cookie"
                  rows={3}
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  placeholder={
                    selected?.hasSecret
                      ? gt`Saved (leave blank to keep existing, or paste new Cookie header)`
                      : gt`Paste JSESSIONID and SSO Cookie header`
                  }
                />
              </div>
            </div>
          )}

          <div className="flex justify-end pt-1">
            <Button size="sm" disabled={busy !== null} onClick={() => void handleSave()}>
              <T>Save & verify</T>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function FineJiraRulesTab({
  environmentId,
  prepared,
  overview,
  initialProjectId,
  onMutated,
}: {
  readonly environmentId: EnvironmentId;
  readonly prepared: PreparedConnection | null;
  readonly overview: FineJiraOverviewResult | null;
  readonly initialProjectId: ProjectId | null;
  readonly onMutated: () => Promise<void>;
}) {
  const gt = useGT();
  const projects = useProjects().filter((p) => p.environmentId === environmentId && !p.archivedAt);
  const accounts = overview?.accounts ?? [];
  const allRules = (overview?.rules ?? []).filter((rule) => {
    const ruleKind =
      rule.workflowKind ??
      (rule.accountId === "fineres-work" || rule.accountId === "jira-work" ? "feature" : "bug");
    return ruleKind === "bug";
  });
  const defaultAccount = accounts.find((a) => a.id === "fanruan-test") ?? accounts[0];

  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    initialProjectId ?? projects[0]?.id ?? "",
  );
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [accountId, setAccountId] = useState<string>(defaultAccount?.id ?? "");
  const [ruleName, setRuleName] = useState("");
  const [jql, setJql] = useState("");
  const [pollIntervalSeconds, setPollIntervalSeconds] = useState("120");
  const [notifyOnNew, setNotifyOnNew] = useState(true);
  const [enabled, setEnabled] = useState(true);
  const [autoTransitionName, setAutoTransitionName] = useState("");
  const [pasteUrlInput, setPasteUrlInput] = useState("");
  const [favouriteFilters, setFavouriteFilters] = useState<ReadonlyArray<FineJiraFavouriteFilter>>(
    [],
  );
  const [testResult, setTestResult] = useState<FineJiraTestJqlResult | null>(null);
  const [busy, setBusy] = useState<"save" | "test" | "filters" | "preset" | "delete" | null>(null);

  const projectRules = allRules.filter((r) => r.projectId === selectedProjectId);

  const resetForm = () => {
    setEditingRuleId(null);
    setRuleName("");
    setJql("");
    setPollIntervalSeconds("120");
    setNotifyOnNew(true);
    setEnabled(true);
    setAutoTransitionName("");
    setTestResult(null);
  };

  const loadRuleIntoForm = (rule: FineJiraProjectRule) => {
    setEditingRuleId(rule.id);
    setSelectedProjectId(rule.projectId);
    setAccountId(rule.accountId);
    setRuleName(rule.name);
    setJql(rule.jql);
    setPollIntervalSeconds(String(rule.pollIntervalSeconds));
    setNotifyOnNew(rule.notifyOnNew);
    setEnabled(rule.enabled);
    setAutoTransitionName(rule.autoTransitionName ?? "");
    setTestResult(null);
  };

  const handleApplyPastedUrl = () => {
    const parsed = parsePastedJiraSearchUrl(pasteUrlInput);
    if (!parsed) {
      toastManager.add({
        type: "warning",
        title: gt`Could not extract JQL from link`,
        description: gt`Paste a Jira search URL containing ?jql=...`,
      });
      return;
    }
    setJql(parsed.jql);
    const matchingAccount = accounts.find((acc) => {
      try {
        return new URL(acc.baseUrl).origin === parsed.origin;
      } catch {
        return false;
      }
    });
    if (matchingAccount) {
      setAccountId(matchingAccount.id);
    }
    if (!ruleName.trim()) {
      setRuleName(gt`POB plugin BUG queue`);
    }
    setPasteUrlInput("");
    toastManager.add({
      type: "success",
      title: gt`Extracted JQL from Jira URL`,
    });
  };

  const handleGeneratePluginPreset = async () => {
    if (!prepared || !selectedProjectId) return;
    setBusy("preset");
    const outcome = await callProjectStatus(prepared, {
      projectId: selectedProjectId as ProjectId,
    });
    setBusy(null);
    const pluginId = outcome.ok ? outcome.value.manifest.pluginId : null;
    const presetJql = buildFanRuanPluginBugJql(pluginId);
    setJql(presetJql);
    const testAccount = accounts.find((a) => a.authType === "basic") ?? accounts[0];
    if (testAccount) setAccountId(testAccount.id);
    if (!ruleName.trim()) {
      setRuleName(pluginId ? `POB BUG (${pluginId.split(".").at(-1)})` : gt`POB plugin BUG queue`);
    }
    toastManager.add({
      type: "success",
      title: pluginId
        ? gt`Generated preset rule from plugin.xml`
        : gt`Generated default POB BUG template`,
      description: pluginId ?? undefined,
    });
  };

  const handleLoadFavouriteFilters = async () => {
    if (!prepared || !accountId) return;
    setBusy("filters");
    const outcome = await callJiraFavouriteFilters(prepared, { accountId });
    setBusy(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Failed to load Jira favourite filters`,
        description: outcome.error,
      });
      return;
    }
    setFavouriteFilters(outcome.value.filters);
    if (outcome.value.filters.length === 0) {
      toastManager.add({
        type: "info",
        title: gt`No favourite filters found in this Jira account`,
      });
    }
  };

  const handleTestJql = async () => {
    if (!prepared || !accountId || !jql.trim()) return;
    setBusy("test");
    const outcome = await callJiraTestJql(prepared, { accountId, jql: jql.trim(), maxResults: 10 });
    setBusy(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`JQL query failed`,
        description: outcome.error,
      });
      return;
    }
    setTestResult(outcome.value);
  };

  const handleSaveRule = async () => {
    if (!prepared || !selectedProjectId || !accountId || !ruleName.trim() || !jql.trim()) {
      toastManager.add({
        type: "error",
        title: gt`Please select project, Jira site, rule name, and JQL`,
      });
      return;
    }
    setBusy("save");
    const parsedInterval = Number(pollIntervalSeconds);
    const outcome = await callJiraUpsertRule(prepared, {
      ...(editingRuleId ? { id: editingRuleId } : {}),
      projectId: selectedProjectId as ProjectId,
      accountId,
      name: ruleName.trim(),
      jql: jql.trim(),
      enabled,
      pollIntervalSeconds: Number.isFinite(parsedInterval) ? parsedInterval : 120,
      notifyOnNew,
      autoTransitionName: autoTransitionName.trim() || null,
      workflowKind: "bug",
    });
    setBusy(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Failed to save Jira rule`,
        description: outcome.error,
      });
      return;
    }
    await onMutated();
    resetForm();
    toastManager.add({
      type: "success",
      title: gt`Jira filter rule saved`,
    });
  };

  const handleDeleteRule = async (ruleId: string) => {
    if (!prepared) return;
    setBusy("delete");
    const outcome = await callJiraDeleteRule(prepared, { ruleId });
    setBusy(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Failed to delete rule`,
        description: outcome.error,
      });
      return;
    }
    if (editingRuleId === ruleId) resetForm();
    await onMutated();
  };

  return (
    <div className="grid grid-cols-1 gap-4 @[720px]:grid-cols-12">
      <div className="space-y-3 @[720px]:col-span-5">
        <div className="grid gap-1">
          <Label>
            <T>Project</T>
          </Label>
          <Select
            value={selectedProjectId}
            onValueChange={(value) => {
              if (value) {
                setSelectedProjectId(value);
                resetForm();
              }
            }}
          >
            <SelectTrigger>
              <SelectValue placeholder={gt`Select a project`} />
            </SelectTrigger>
            <SelectPopup>
              {projects.map((project) => (
                <SelectItem key={project.id} value={project.id}>
                  {project.title}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted-foreground">
            <T>
              Bound rules (<Var>{projectRules.length}</Var>)
            </T>
          </span>
          <Button size="xs" variant="outline" onClick={resetForm}>
            <PlusIcon className="size-3.5" />
            <T>New rule</T>
          </Button>
        </div>

        {projectRules.length === 0 ? (
          <div className="rounded-md border border-dashed border-border/70 p-3 text-xs text-muted-foreground">
            <T>No BUG filter rules bound to this project yet.</T>
          </div>
        ) : (
          <div className="space-y-1.5">
            {projectRules.map((rule) => {
              const acc = accounts.find((a) => a.id === rule.accountId);
              return (
                <div
                  key={rule.id}
                  className={`rounded-md border p-2.5 transition-colors ${
                    editingRuleId === rule.id
                      ? "border-primary/60 bg-primary/5"
                      : "border-border/70 bg-background/60"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate text-left text-xs font-medium hover:underline"
                      onClick={() => loadRuleIntoForm(rule)}
                    >
                      {rule.name}
                    </button>
                    <Badge size="sm" variant={rule.enabled ? "secondary" : "outline"}>
                      {rule.matchCount}
                    </Badge>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      disabled={busy !== null}
                      onClick={() => void handleDeleteRule(rule.id)}
                    >
                      <Trash2Icon className="size-3" />
                    </Button>
                  </div>
                  <div className="mt-1 truncate text-2xs text-muted-foreground">
                    {acc?.name ?? rule.accountId} · {rule.pollIntervalSeconds}s
                  </div>
                  <div className="mt-1 line-clamp-2 font-mono text-3xs text-muted-foreground">
                    {rule.jql}
                  </div>
                  {rule.lastError ? (
                    <div className="mt-1 text-2xs text-destructive">{rule.lastError}</div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="space-y-3 rounded-md border border-border/70 bg-muted/20 p-3 @[720px]:col-span-7">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium">
            {editingRuleId ? <T>Edit filter rule</T> : <T>Bind Jira filter rule</T>}
          </span>
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="xs"
              variant="outline"
              disabled={busy !== null || !selectedProjectId}
              onClick={() => void handleGeneratePluginPreset()}
            >
              <PuzzleIcon className="size-3.5" />
              <T>Plugin BUG preset</T>
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={busy !== null || !accountId}
              onClick={() => void handleLoadFavouriteFilters()}
            >
              <DownloadIcon className="size-3.5" />
              <T>Import Jira filter</T>
            </Button>
          </div>
        </div>

        <div className="flex gap-1.5">
          <Input
            value={pasteUrlInput}
            onChange={(e) => setPasteUrlInput(e.target.value)}
            placeholder={gt`Paste Jira search URL (https://jira.example.com/issues/?jql=...)`}
          />
          <Button
            size="xs"
            variant="outline"
            disabled={!pasteUrlInput.trim()}
            onClick={handleApplyPastedUrl}
          >
            <Link2Icon className="size-3.5" />
            <T>Extract JQL</T>
          </Button>
        </div>

        {favouriteFilters.length > 0 ? (
          <div className="flex flex-wrap gap-1.5 rounded-md border border-border/70 bg-background/70 p-2">
            {favouriteFilters.map((filter) => (
              <Button
                key={filter.id}
                size="xs"
                variant="secondary"
                onClick={() => {
                  setJql(filter.jql);
                  if (!ruleName.trim()) setRuleName(filter.name);
                  setFavouriteFilters([]);
                }}
              >
                {filter.name}
              </Button>
            ))}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="grid gap-1">
            <Label>
              <T>Jira site</T>
            </Label>
            <Select
              value={accountId}
              onValueChange={(value) => {
                if (value) setAccountId(value);
              }}
            >
              <SelectTrigger>
                <SelectValue placeholder={gt`Select Jira site`} />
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

          <div className="grid gap-1">
            <Label htmlFor="fine-jira-rule-name">
              <T>Rule name</T>
            </Label>
            <Input
              id="fine-jira-rule-name"
              value={ruleName}
              onChange={(e) => setRuleName(e.target.value)}
              placeholder={gt`e.g. POB Plugin BUG Fix`}
            />
          </div>
        </div>

        <div className="grid gap-1">
          <Label htmlFor="fine-jira-rule-jql">
            <T>JQL filter</T>
          </Label>
          <Textarea
            id="fine-jira-rule-jql"
            rows={4}
            value={jql}
            onChange={(e) => setJql(e.target.value)}
            placeholder={gt`Enter JQL filter expression`}
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="grid gap-1">
            <Label htmlFor="fine-jira-rule-interval">
              <T>Poll interval (seconds)</T>
            </Label>
            <Input
              id="fine-jira-rule-interval"
              type="number"
              min={30}
              max={3600}
              value={pollIntervalSeconds}
              onChange={(e) => setPollIntervalSeconds(e.target.value)}
            />
          </div>

          <div className="grid gap-1">
            <Label htmlFor="fine-jira-rule-autotrans">
              <T>Auto-transition when starting work (optional)</T>
            </Label>
            <Input
              id="fine-jira-rule-autotrans"
              value={autoTransitionName}
              onChange={(e) => setAutoTransitionName(e.target.value)}
              placeholder={gt`e.g. In Progress / 处理中`}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            <T>Enable background polling</T>
          </label>
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={notifyOnNew}
              onChange={(e) => setNotifyOnNew(e.target.checked)}
            />
            <T>Notify on new or reopened tasks</T>
          </label>
        </div>

        {testResult ? (
          <div className="space-y-1 rounded-md border border-border/70 bg-background/70 p-2.5 text-xs">
            <div className="font-medium">
              <T>
                Matched <Var>{testResult.total}</Var> issues
              </T>
            </div>
            {testResult.items.slice(0, 5).map((item) => (
              <div key={item.key} className="flex items-center gap-2 truncate text-2xs">
                <span className="font-mono font-medium">{item.key}</span>
                <span className="truncate text-muted-foreground">{item.summary}</span>
                <span className="ml-auto shrink-0 text-muted-foreground">{item.status}</span>
              </div>
            ))}
          </div>
        ) : null}

        <div className="flex justify-end gap-2 pt-1">
          <Button
            size="sm"
            variant="outline"
            disabled={busy !== null || !accountId || !jql.trim()}
            onClick={() => void handleTestJql()}
          >
            <PlayIcon className="size-3.5" />
            <T>Test JQL</T>
          </Button>
          <Button size="sm" disabled={busy !== null} onClick={() => void handleSaveRule()}>
            <T>Save rule</T>
          </Button>
        </div>
      </div>
    </div>
  );
}

export function FineFeatureConfigTab({
  environmentId,
  prepared,
  overview,
  initialProjectId,
  onMutated,
}: {
  readonly environmentId: EnvironmentId;
  readonly prepared: PreparedConnection | null;
  readonly overview: FineJiraOverviewResult | null;
  readonly initialProjectId: ProjectId | null;
  readonly onMutated: () => Promise<void>;
}) {
  const gt = useGT();
  const projects = useProjects().filter((p) => p.environmentId === environmentId && !p.archivedAt);
  const accounts = overview?.accounts ?? [];
  const featureProfiles = overview?.featureProfiles ?? [];
  const featureRules = (overview?.rules ?? []).filter((rule) => {
    const kind =
      rule.workflowKind ??
      (rule.accountId === "fineres-work" || rule.accountId === "jira-work" ? "feature" : "bug");
    return kind === "feature";
  });

  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    initialProjectId ?? projects[0]?.id ?? "",
  );
  const boundFeatureProfile =
    featureProfiles.find((p) => p.projectId === selectedProjectId) ?? null;
  const boundFeatureRule = featureRules.find((r) => r.projectId === selectedProjectId) ?? null;

  const defaultWorkAccountId =
    accounts.find((a) => a.id === "fineres-work" || a.id === "jira-work")?.id ??
    accounts[0]?.id ??
    "jira-work";

  const [fpAccountId, setFpAccountId] = useState(
    boundFeatureProfile?.accountId ?? defaultWorkAccountId,
  );
  const [fpParentKey, setFpParentKey] = useState(boundFeatureProfile?.parentIssueKey ?? "");
  const [fpFallbackKey, setFpFallbackKey] = useState(
    boundFeatureProfile?.fallbackWorklogIssueKey ?? "",
  );
  const [fpBaseBranch, setFpBaseBranch] = useState(boundFeatureProfile?.baseBranch ?? "feature");
  const [fpDocDir, setFpDocDir] = useState(boundFeatureProfile?.docDir ?? "docs/features");
  const [fpSyncedProjectId, setFpSyncedProjectId] = useState<string>(selectedProjectId);
  if (fpSyncedProjectId !== selectedProjectId) {
    setFpSyncedProjectId(selectedProjectId);
    const nextProf = featureProfiles.find((p) => p.projectId === selectedProjectId) ?? null;
    setFpAccountId(nextProf?.accountId ?? defaultWorkAccountId);
    setFpParentKey(nextProf?.parentIssueKey ?? "");
    setFpFallbackKey(nextProf?.fallbackWorklogIssueKey ?? "");
    setFpBaseBranch(nextProf?.baseBranch ?? "feature");
    setFpDocDir(nextProf?.docDir ?? "docs/features");
  }

  const wlStatus = overview?.worklog;
  const [wlEnabled, setWlEnabled] = useState(wlStatus?.config.enabled ?? true);
  const [wlAccountId, setWlAccountId] = useState(
    wlStatus?.config.accountId && accounts.some((a) => a.id === wlStatus.config.accountId)
      ? wlStatus.config.accountId
      : defaultWorkAccountId,
  );
  const [wlTime, setWlTime] = useState(
    `${String(wlStatus?.config.hour ?? 17).padStart(2, "0")}:${String(wlStatus?.config.minute ?? 30).padStart(2, "0")}`,
  );
  const [wlWorkdaysOnly, setWlWorkdaysOnly] = useState(wlStatus?.config.workdaysOnly ?? true);
  const [wlTargetHours, setWlTargetHours] = useState(
    String(wlStatus?.config.targetDailyHours ?? 8),
  );
  const [wlFallbackKey, setWlFallbackKey] = useState(wlStatus?.config.fallbackIssueKey ?? "");
  const [wlPreview, setWlPreview] = useState<FineJiraRunWorklogResult | null>(null);
  const [wlDraftRows, setWlDraftRows] = useState<
    Array<{
      readonly issueKey: string;
      readonly summary: string;
      readonly selected: boolean;
      readonly hoursText: string;
      readonly comment: string;
    }>
  >([]);
  const [busy, setBusy] = useState<
    "fp_save" | "fp_delete" | "wl_save" | "wl_preview" | "wl_run" | null
  >(null);

  const handleSaveFeatureProfile = async () => {
    if (!prepared || !selectedProjectId || !fpAccountId) return;
    setBusy("fp_save");
    const outcome = await callJiraUpsertFeatureProfile(prepared, {
      projectId: selectedProjectId as ProjectId,
      accountId: fpAccountId,
      parentIssueKey: fpParentKey.trim() || null,
      fallbackWorklogIssueKey: fpFallbackKey.trim() || null,
      baseBranch: fpBaseBranch.trim() || "feature",
      docDir: fpDocDir.trim() || "docs/features",
    });
    setBusy(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Failed to save project parent task`,
        description: outcome.error,
      });
      return;
    }
    setFpParentKey(outcome.value.parentIssueKey ?? "");
    setFpFallbackKey(outcome.value.fallbackWorklogIssueKey ?? "");
    await onMutated();
    toastManager.add({
      type: "success",
      title: outcome.value.parentIssueKey
        ? gt`Bound parent task ${{ key: outcome.value.parentIssueKey }}`
        : gt`Project feature defaults saved`,
      description: outcome.value.parentIssueSummary ?? undefined,
    });
  };

  const handleDeleteFeatureProfile = async () => {
    if (!prepared || !selectedProjectId) return;
    setBusy("fp_delete");
    const outcome = await callJiraDeleteFeatureProfile(prepared, {
      projectId: selectedProjectId as ProjectId,
    });
    setBusy(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Failed to remove parent binding`,
        description: outcome.error,
      });
      return;
    }
    setFpParentKey("");
    await onMutated();
    toastManager.add({
      type: "success",
      title: gt`Parent task binding removed`,
    });
  };

  const handleSaveWorklogConfig = async () => {
    if (!prepared || !wlAccountId) return;
    const [hStr, mStr] = wlTime.split(":");
    const hour = Number(hStr);
    const minute = Number(mStr);
    const targetDailyHours = Number(wlTargetHours);
    setBusy("wl_save");
    const outcome = await callJiraUpdateWorklogConfig(prepared, {
      enabled: wlEnabled,
      accountId: wlAccountId,
      hour: Number.isFinite(hour) ? hour : 17,
      minute: Number.isFinite(minute) ? minute : 30,
      workdaysOnly: wlWorkdaysOnly,
      targetDailyHours: Number.isFinite(targetDailyHours) ? targetDailyHours : 8,
      granularityMinutes: 30,
      fallbackIssueKey: wlFallbackKey.trim() || null,
    });
    setBusy(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Failed to save worklog settings`,
        description: outcome.error,
      });
      return;
    }
    setWlFallbackKey(outcome.value.config.fallbackIssueKey ?? "");
    await onMutated();
    toastManager.add({
      type: "success",
      title: gt`Daily worklog settings saved`,
    });
  };

  const handleRunWorklog = async (options: {
    readonly dryRun?: boolean;
    readonly retryPendingDraft?: boolean;
    readonly submitEditedDraft?: boolean;
  }) => {
    if (!prepared) return;
    const overrideItems = options.submitEditedDraft
      ? wlDraftRows
          .filter((row) => row.selected)
          .map((row) => ({
            issueKey: row.issueKey,
            summary: row.summary,
            timeSpentSeconds: Math.max(1800, Math.round((Number(row.hoursText) || 0.5) * 3600)),
            comment: row.comment.trim(),
          }))
          .filter((row) => row.comment.length > 0)
      : undefined;
    if (options.submitEditedDraft && (!overrideItems || overrideItems.length === 0)) {
      toastManager.add({
        type: "warning",
        title: gt`Select at least one worklog entry with a description`,
      });
      return;
    }
    setBusy(options.dryRun ? "wl_preview" : "wl_run");
    const outcome = await callJiraRunDailyWorklog(prepared, {
      accountId: wlAccountId,
      ...(options.dryRun ? { dryRun: true } : {}),
      ...(options.retryPendingDraft ? { retryPendingDraft: true } : {}),
      ...(overrideItems ? { overrideItems } : {}),
    });
    setBusy(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Worklog run failed`,
        description: outcome.error,
      });
      return;
    }
    setWlPreview(outcome.value);
    if (options.dryRun) {
      setWlDraftRows(
        outcome.value.entries.map((entry) => ({
          issueKey: entry.issueKey,
          summary: entry.summary,
          selected: true,
          hoursText: String(Math.round((entry.timeSpentSeconds / 3600) * 10) / 10),
          comment: entry.comment,
        })),
      );
      return;
    }
    if (outcome.value.ok) {
      setWlDraftRows([]);
    }
    await onMutated();
    toastManager.add({
      type: outcome.value.ok ? "success" : "warning",
      title: outcome.value.ok
        ? gt`Worklog updated (${{ hours: formatWorklogHoursCompact(outcome.value.allocatedSeconds) }})`
        : gt`Worklog partially failed`,
      description: outcome.value.error ?? undefined,
    });
  };

  const selectedDraftSeconds = wlDraftRows
    .filter((row) => row.selected)
    .reduce((sum, row) => sum + Math.max(0, Math.round((Number(row.hoursText) || 0) * 3600)), 0);

  return (
    <div className="space-y-4">
      {/* Project Parent Task Binding (single source of truth for subtask creation + auto-polling) */}
      <div className="grid grid-cols-1 gap-4 @[720px]:grid-cols-12">
        <div className="space-y-2 @[720px]:col-span-5">
          <div className="text-xs font-medium text-muted-foreground">
            <T>Projects</T>
          </div>
          {projects.length === 0 ? (
            <div className="rounded-md border border-dashed border-border/70 p-3 text-xs text-muted-foreground">
              <T>No projects available in this environment.</T>
            </div>
          ) : (
            <div className="space-y-1.5">
              {projects.map((project) => {
                const profile = featureProfiles.find((p) => p.projectId === project.id);
                const rule = featureRules.find((r) => r.projectId === project.id);
                const isSelected = project.id === selectedProjectId;
                return (
                  <button
                    key={project.id}
                    type="button"
                    onClick={() => setSelectedProjectId(project.id)}
                    className={`flex w-full flex-col gap-1 rounded-md border p-2.5 text-left transition-colors ${
                      isSelected
                        ? "border-primary/60 bg-primary/5"
                        : "border-border/70 bg-background/60 hover:bg-accent/40"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-medium text-foreground">
                        {project.title}
                      </span>
                      {profile?.parentIssueKey ? (
                        <Badge size="sm" variant="secondary">
                          {profile.parentIssueKey}
                        </Badge>
                      ) : (
                        <Badge size="sm" variant="outline">
                          <T>Unbound</T>
                        </Badge>
                      )}
                    </div>
                    {profile?.parentIssueKey ? (
                      <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
                        <span className="truncate">
                          {profile.parentIssueSummary ?? profile.baseBranch}
                        </span>
                        {rule ? (
                          <span className="shrink-0 font-mono">
                            <T>
                              <Var>{rule.matchCount}</Var> subtasks
                            </T>
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                    {rule?.lastError ? (
                      <div className="truncate text-2xs text-destructive">{rule.lastError}</div>
                    ) : null}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="space-y-3 rounded-md border border-border/70 bg-muted/20 p-3 @[720px]:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-sm font-medium">
              <GitBranchIcon className="size-3.5 text-muted-foreground" />
              <T>Project Parent Task Binding</T>
            </div>
            {boundFeatureProfile?.parentIssueKey ? (
              <span className="font-mono text-2xs text-muted-foreground">
                {boundFeatureProfile.parentIssueKey}
                {boundFeatureProfile.parentIssueSummary
                  ? ` · ${boundFeatureProfile.parentIssueSummary}`
                  : ""}
                {boundFeatureProfile.subtaskIssueType
                  ? ` · ${boundFeatureProfile.subtaskIssueType}`
                  : ""}
              </span>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="grid gap-1">
              <Label>
                <T>Feature Jira site</T>
              </Label>
              <Select
                value={fpAccountId}
                onValueChange={(value) => {
                  if (value) setFpAccountId(value);
                }}
              >
                <SelectTrigger>
                  <SelectValue>
                    {accounts.find((a) => a.id === fpAccountId)?.name ?? fpAccountId}
                  </SelectValue>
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

            <div className="grid gap-1">
              <Label htmlFor="fine-jira-fp-parent">
                <T>Parent issue key or URL</T>
              </Label>
              <Input
                id="fine-jira-fp-parent"
                value={fpParentKey}
                onChange={(e) => setFpParentKey(e.target.value)}
                placeholder={gt`e.g. PROJ-100 or https://work.example.com/browse/PROJ-100`}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="grid gap-1">
              <Label htmlFor="fine-jira-fp-fallback">
                <T>Fallback worklog issue</T>
              </Label>
              <Input
                id="fine-jira-fp-fallback"
                value={fpFallbackKey}
                onChange={(e) => setFpFallbackKey(e.target.value)}
                placeholder={gt`e.g. PROJ-200`}
              />
            </div>

            <div className="grid gap-1">
              <Label htmlFor="fine-jira-fp-branch">
                <T>Base branch</T>
              </Label>
              <Input
                id="fine-jira-fp-branch"
                value={fpBaseBranch}
                onChange={(e) => setFpBaseBranch(e.target.value)}
                placeholder="feature"
              />
            </div>

            <div className="grid gap-1">
              <Label htmlFor="fine-jira-fp-docdir">
                <T>Repo docs directory</T>
              </Label>
              <Input
                id="fine-jira-fp-docdir"
                value={fpDocDir}
                onChange={(e) => setFpDocDir(e.target.value)}
                placeholder="docs/features"
              />
            </div>
          </div>

          {boundFeatureRule?.lastError ? (
            <div className="rounded border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-2xs text-destructive">
              {boundFeatureRule.lastError}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-2xs text-muted-foreground">
              {boundFeatureRule ? (
                <T>
                  Auto-listening for your subtasks under{" "}
                  <Var>{boundFeatureProfile?.parentIssueKey ?? ""}</Var> (
                  <Var>{boundFeatureRule.matchCount}</Var> matched)
                </T>
              ) : (
                <T>
                  Binding a parent task automatically listens for subtasks assigned to you under it.
                </T>
              )}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {boundFeatureProfile?.parentIssueKey ? (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy !== null || !prepared}
                  onClick={() => void handleDeleteFeatureProfile()}
                >
                  <Trash2Icon className="size-3.5" />
                  <T>Unbind</T>
                </Button>
              ) : null}
              <Button
                size="xs"
                disabled={busy !== null || !prepared || !selectedProjectId}
                onClick={() => void handleSaveFeatureProfile()}
              >
                <T>Save binding</T>
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* Daily Silent Auto-Worklog (17:30 · ~8h) */}
      <div className="space-y-3 rounded-md border border-border/70 bg-muted/20 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-sm font-medium">
            <ClockIcon className="size-3.5 text-muted-foreground" />
            <T>Daily Auto-Worklog</T>
          </div>
          <span className="font-mono text-2xs text-muted-foreground">
            {gt`Today: ${{ logged: formatWorklogHoursCompact(wlStatus?.loggedTodaySeconds ?? 0) }} / ${{ target: wlStatus?.config.targetDailyHours ?? 8 }}h`}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <div className="grid gap-1">
            <Label>
              <T>Worklog Jira site</T>
            </Label>
            <Select
              value={wlAccountId}
              onValueChange={(value) => {
                if (value) setWlAccountId(value);
              }}
            >
              <SelectTrigger>
                <SelectValue>
                  {accounts.find((a) => a.id === wlAccountId)?.name ?? wlAccountId}
                </SelectValue>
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

          <div className="grid gap-1">
            <Label htmlFor="fine-jira-wl-time">
              <T>Trigger time</T>
            </Label>
            <Input
              id="fine-jira-wl-time"
              type="time"
              value={wlTime}
              onChange={(e) => setWlTime(e.target.value)}
            />
          </div>

          <div className="grid gap-1">
            <Label htmlFor="fine-jira-wl-hours">
              <T>Target daily hours</T>
            </Label>
            <Input
              id="fine-jira-wl-hours"
              type="number"
              min={1}
              max={24}
              step={0.5}
              value={wlTargetHours}
              onChange={(e) => setWlTargetHours(e.target.value)}
            />
          </div>

          <div className="grid gap-1">
            <Label htmlFor="fine-jira-wl-fallback">
              <T>Default fallback issue</T>
            </Label>
            <Input
              id="fine-jira-wl-fallback"
              value={wlFallbackKey}
              onChange={(e) => setWlFallbackKey(e.target.value)}
              placeholder={gt`e.g. PROJ-1001`}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={wlEnabled}
              onChange={(e) => setWlEnabled(e.target.checked)}
            />
            <T>Silent auto-log daily</T>
          </label>
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={wlWorkdaysOnly}
              onChange={(e) => setWlWorkdaysOnly(e.target.checked)}
            />
            <T>Workdays only (Mon–Fri)</T>
          </label>
        </div>

        {wlStatus?.lastRunSummary ? (
          <div className="text-2xs text-muted-foreground">
            {wlStatus.lastRunDate ? `${wlStatus.lastRunDate} · ` : ""}
            {wlStatus.lastRunSummary}
          </div>
        ) : null}

        {wlStatus?.pendingDraft ? (
          <div className="space-y-1.5 rounded border border-warning/40 bg-warning/10 p-2 text-xs">
            <div className="font-medium text-warning-foreground">
              <T>
                Pending worklog draft (<Var>{wlStatus.pendingDraft.dateKey}</Var>)
              </T>
            </div>
            {wlStatus.pendingDraft.error ? (
              <div className="text-2xs text-muted-foreground">{wlStatus.pendingDraft.error}</div>
            ) : null}
            {wlStatus.pendingDraft.items.map((item) => (
              <div key={item.issueKey} className="flex items-center gap-2 font-mono text-2xs">
                <span>{item.issueKey}</span>
                <span>{formatWorklogHoursCompact(item.timeSpentSeconds)}</span>
                <span className="truncate font-sans text-muted-foreground">{item.comment}</span>
              </div>
            ))}
          </div>
        ) : null}

        {wlPreview ? (
          <div className="space-y-2 rounded border border-border/70 bg-background/70 p-2.5 text-xs">
            <div className="flex items-center justify-between text-2xs font-medium">
              <span>
                {wlPreview.dryRun ? (
                  <T>Preview & edit today&apos;s worklog</T>
                ) : (
                  <T>Worklog result</T>
                )}
              </span>
              <span className="font-mono text-muted-foreground">
                {formatWorklogHoursCompact(wlPreview.loggedBeforeSeconds)} +{" "}
                {formatWorklogHoursCompact(
                  wlPreview.dryRun && wlDraftRows.length > 0
                    ? selectedDraftSeconds
                    : wlPreview.allocatedSeconds,
                )}
              </span>
            </div>
            {wlPreview.dryRun && wlDraftRows.length > 0 ? (
              <div className="space-y-2">
                {wlDraftRows.map((row, idx) => (
                  <div
                    key={row.issueKey}
                    className="space-y-1.5 rounded border border-border/60 bg-card p-2"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={row.selected}
                          onChange={(e) =>
                            setWlDraftRows((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, selected: e.target.checked } : item,
                              ),
                            )
                          }
                        />
                        <Badge size="sm" variant="secondary">
                          {row.issueKey}
                        </Badge>
                      </label>
                      <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground">
                        {row.summary}
                      </span>
                      <div className="flex w-20 items-center gap-1">
                        <Input
                          size="sm"
                          type="number"
                          min={0.5}
                          max={24}
                          step={0.5}
                          value={row.hoursText}
                          disabled={!row.selected}
                          onChange={(e) =>
                            setWlDraftRows((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, hoursText: e.target.value } : item,
                              ),
                            )
                          }
                        />
                        <span className="text-2xs text-muted-foreground">h</span>
                      </div>
                    </div>
                    <Textarea
                      size="sm"
                      rows={2}
                      value={row.comment}
                      disabled={!row.selected}
                      onChange={(e) =>
                        setWlDraftRows((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, comment: e.target.value } : item,
                          ),
                        )
                      }
                    />
                  </div>
                ))}
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="text-2xs text-muted-foreground">
                    <T>Add-only: existing Jira worklogs today are skipped automatically.</T>
                  </span>
                  <Button
                    size="xs"
                    disabled={busy !== null || !prepared || selectedDraftSeconds <= 0}
                    onClick={() => void handleRunWorklog({ submitEditedDraft: true })}
                  >
                    <T>Submit selected</T>
                  </Button>
                </div>
              </div>
            ) : wlPreview.entries.length === 0 ? (
              <div className="text-2xs text-muted-foreground">
                <T>No additional worklog needed today.</T>
              </div>
            ) : (
              wlPreview.entries.map((entry) => (
                <div key={entry.issueKey} className="flex items-center gap-2 text-2xs">
                  <span className="font-mono font-medium">{entry.issueKey}</span>
                  <span className="font-mono text-muted-foreground">
                    {formatWorklogHoursCompact(entry.timeSpentSeconds)}
                  </span>
                  <Badge
                    size="sm"
                    variant={
                      entry.status === "posted"
                        ? "success"
                        : entry.status === "failed"
                          ? "error"
                          : "outline"
                    }
                  >
                    {entry.status}
                  </Badge>
                  <span className="truncate text-muted-foreground">{entry.comment}</span>
                </div>
              ))
            )}
          </div>
        ) : null}

        <div className="flex flex-wrap justify-end gap-2">
          <Button
            size="xs"
            variant="outline"
            disabled={busy !== null || !prepared}
            onClick={() => void handleRunWorklog({ dryRun: true })}
          >
            <T>Preview & edit</T>
          </Button>
          {wlStatus?.pendingDraft ? (
            <Button
              size="xs"
              variant="outline"
              disabled={busy !== null || !prepared}
              onClick={() => void handleRunWorklog({ retryPendingDraft: true })}
            >
              <T>Retry draft</T>
            </Button>
          ) : null}
          <Button
            size="xs"
            variant="outline"
            disabled={busy !== null || !prepared}
            onClick={() => void handleRunWorklog({})}
          >
            <T>Log now</T>
          </Button>
          <Button
            size="xs"
            disabled={busy !== null || !prepared}
            onClick={() => void handleSaveWorklogConfig()}
          >
            <T>Save worklog</T>
          </Button>
        </div>
      </div>
    </div>
  );
}
