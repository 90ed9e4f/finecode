import type {
  FineDockerUpgradeDoraResult,
  FineDockerUpgradeJarsResult,
  FineHostEnvironment,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { ArrowUpCircleIcon, BotIcon, CheckCircle2Icon, PackageCheckIcon } from "lucide-react";
import { useState } from "react";

import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { callDockerUpgradeDora, callDockerUpgradeJars } from "./finecodeClient";

export function UpgradeProductJarsDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly prepared: PreparedConnection | null;
  readonly projectId: ProjectId;
  readonly threadId?: ThreadId | undefined;
  readonly environment: FineHostEnvironment;
  readonly onCompleted?: () => void;
}) {
  const gt = useGT();
  const [sourceJarDir, setSourceJarDir] = useState("");
  const [allowExtra, setAllowExtra] = useState(false);
  const [restartAfter, setRestartAfter] = useState(true);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<FineDockerUpgradeJarsResult | null>(null);

  const handleRun = async () => {
    if (!props.prepared || !sourceJarDir.trim()) return;
    setRunning(true);
    setResult(null);
    const outcome = await callDockerUpgradeJars(props.prepared, {
      projectId: props.projectId,
      environmentId: props.environment.id,
      ...(props.threadId ? { threadId: props.threadId } : {}),
      sourceJarDir: sourceJarDir.trim(),
      allowExtra,
      restartAfter,
    });
    setRunning(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("FineBI JAR upgrade failed"),
        description: outcome.error,
      });
      return;
    }
    setResult(outcome.value);
    toastManager.add({
      type: outcome.value.ok ? "success" : "warning",
      title: outcome.value.ok
        ? gt("FineBI product JARs upgraded")
        : gt("FineBI JAR upgrade did not complete"),
      description:
        outcome.value.errorMessage ??
        gt("{count} JARs replaced with SHA-256 verified.", {
          count: String(outcome.value.jarCount),
        }),
    });
    if (outcome.value.ok) {
      props.onCompleted?.();
    }
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <span className="inline-flex items-center gap-2">
              <PackageCheckIcon className="size-5 text-primary" />
              <T>Upgrade FineBI Product JARs</T>
            </span>
          </DialogTitle>
          <DialogDescription>
            <T>
              Target environment: <Var>{props.environment.name}</Var> (volume:{" "}
              <Var>{props.environment.docker.webrootVolumeName || "-"}</Var>). Backs up existing{" "}
              <code>fine-*.jar</code> outside <code>WEB-INF/lib</code>, replaces product JARs, and
              verifies SHA-256 checksums.
            </T>
          </DialogDescription>
        </DialogHeader>

        <DialogPanel>
          <div className="space-y-3">
            <div className="flex flex-col gap-1.5">
              <Label>
                <T>Local build JAR directory</T>
              </Label>
              <Input
                value={sourceJarDir}
                onChange={(e) => setSourceJarDir(e.target.value)}
                placeholder="/Users/you/Documents/FanruanBuildRepository/finebi/7.0/..."
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-md border border-border/70 bg-muted/25 px-3 py-2">
              <div className="text-xs">
                <div className="font-medium">
                  <T>Incremental patch mode (keep extra fine-*.jar)</T>
                </div>
                <div className="text-muted-foreground">
                  <T>
                    Enable only when overlaying partial patch JARs. Disable for full build upgrades
                    so stale product JARs are removed cleanly.
                  </T>
                </div>
              </div>
              <Switch checked={allowExtra} onCheckedChange={(v) => setAllowExtra(Boolean(v))} />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-md border border-border/70 bg-muted/25 px-3 py-2">
              <div className="text-xs">
                <div className="font-medium">
                  <T>Restart FineBI container after SHA-256 verification</T>
                </div>
                <div className="text-muted-foreground">
                  <T>
                    Automatically runs docker compose up -d --pull never for the FineBI service.
                  </T>
                </div>
              </div>
              <Switch checked={restartAfter} onCheckedChange={(v) => setRestartAfter(Boolean(v))} />
            </div>

            {result ? (
              <div className="space-y-2 rounded-md border border-border/70 bg-muted/25 p-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge size="sm" variant={result.ok ? "success" : "error"}>
                    {result.ok ? <T>Upgrade Succeeded</T> : <T>Upgrade Failed</T>}
                  </Badge>
                  <Badge size="sm" variant={result.sha256Verified ? "success" : "warning"}>
                    {result.sha256Verified ? <T>SHA-256 Verified</T> : <T>SHA-256 Unverified</T>}
                  </Badge>
                  {result.versionBi ? (
                    <span className="font-mono text-2xs text-muted-foreground">
                      version-bi: {result.versionBi}
                    </span>
                  ) : null}
                </div>
                {result.backupDir ? (
                  <div className="text-2xs text-muted-foreground">
                    <T>
                      Backup path: <Var>{result.backupDir}</Var>
                    </T>
                  </div>
                ) : null}
                {result.errorMessage ? (
                  <div className="text-destructive">{result.errorMessage}</div>
                ) : null}
                <ul className="space-y-1 text-2xs text-muted-foreground">
                  {result.steps.map((step) => (
                    <li key={step} className="flex items-start gap-1.5">
                      <CheckCircle2Icon className="mt-0.5 size-3 shrink-0 text-primary" />
                      <span>{step}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </DialogPanel>

        <DialogFooter>
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            <T>Close</T>
          </Button>
          <Button
            onClick={() => void handleRun()}
            disabled={running || !props.prepared || !sourceJarDir.trim()}
          >
            <ArrowUpCircleIcon className="size-4" />
            {running ? <T>Upgrading JARs…</T> : <T>Start JAR Upgrade</T>}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function UpgradeDoraDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly prepared: PreparedConnection | null;
  readonly projectId: ProjectId;
  readonly threadId?: ThreadId | undefined;
  readonly environment: FineHostEnvironment;
  readonly onCompleted?: () => void;
}) {
  const gt = useGT();
  const [aiImage, setAiImage] = useState(props.environment.docker.aiImage);
  const [parserImage, setParserImage] = useState(props.environment.docker.parserImage);
  const [aiArchivePath, setAiArchivePath] = useState("");
  const [parserArchivePath, setParserArchivePath] = useState("");
  const [dataAgentPluginZipPath, setDataAgentPluginZipPath] = useState("");
  const [verifyCallback, setVerifyCallback] = useState(true);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<FineDockerUpgradeDoraResult | null>(null);

  const canSubmit =
    Boolean(props.prepared) &&
    (aiImage.trim().length > 0 ||
      parserImage.trim().length > 0 ||
      aiArchivePath.trim().length > 0 ||
      parserArchivePath.trim().length > 0 ||
      dataAgentPluginZipPath.trim().length > 0);

  const handleRun = async () => {
    if (!props.prepared || !canSubmit) return;
    setRunning(true);
    setResult(null);
    const outcome = await callDockerUpgradeDora(props.prepared, {
      projectId: props.projectId,
      environmentId: props.environment.id,
      ...(props.threadId ? { threadId: props.threadId } : {}),
      ...(aiImage.trim() ? { aiImage: aiImage.trim() } : {}),
      ...(parserImage.trim() ? { parserImage: parserImage.trim() } : {}),
      ...(aiArchivePath.trim() ? { aiArchivePath: aiArchivePath.trim() } : {}),
      ...(parserArchivePath.trim() ? { parserArchivePath: parserArchivePath.trim() } : {}),
      ...(dataAgentPluginZipPath.trim()
        ? { dataAgentPluginZipPath: dataAgentPluginZipPath.trim() }
        : {}),
      verifyCallback,
    });
    setRunning(false);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt("Dora upgrade failed"),
        description: outcome.error,
      });
      return;
    }
    setResult(outcome.value);
    toastManager.add({
      type: outcome.value.ok ? "success" : "warning",
      title: outcome.value.ok
        ? gt("Dora stack upgrade completed")
        : gt("Dora upgrade did not complete"),
      description: outcome.value.errorMessage ?? outcome.value.steps.at(-1) ?? "",
    });
    if (outcome.value.ok) {
      props.onCompleted?.();
    }
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <span className="inline-flex items-center gap-2">
              <BotIcon className="size-5 text-primary" />
              <T>Upgrade Dora (FineAI & Parser)</T>
            </span>
          </DialogTitle>
          <DialogDescription>
            <T>
              Target environment: <Var>{props.environment.name}</Var>. Backs up{" "}
              <code>compose.yaml</code>, updates FineAI/Parser images, optionally hot-updates the
              Data Agent plugin, and verifies FineBI callback connectivity.
            </T>
          </DialogDescription>
        </DialogHeader>

        <DialogPanel>
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label>
                  <T>Target FineAI image</T>
                </Label>
                <Input
                  value={aiImage}
                  onChange={(e) => setAiImage(e.target.value)}
                  placeholder="fine-ai-bi7:v2026.1.7.1-arm64"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>
                  <T>Target Parser image</T>
                </Label>
                <Input
                  value={parserImage}
                  onChange={(e) => setParserImage(e.target.value)}
                  placeholder="fine-chat-bi-parser-bi7:v2026.1.7.1-arm64"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label>
                  <T>FineAI .tar archive (optional, runs docker load)</T>
                </Label>
                <Input
                  value={aiArchivePath}
                  onChange={(e) => setAiArchivePath(e.target.value)}
                  placeholder="/path/to/fine-ai.tar"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>
                  <T>Parser .tar archive (optional, runs docker load)</T>
                </Label>
                <Input
                  value={parserArchivePath}
                  onChange={(e) => setParserArchivePath(e.target.value)}
                  placeholder="/path/to/fine-chat-bi-parser.tar"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label>
                <T>Data Agent plugin .zip (optional, in-place PUT hot-update)</T>
              </Label>
              <Input
                value={dataAgentPluginZipPath}
                onChange={(e) => setDataAgentPluginZipPath(e.target.value)}
                placeholder="/path/to/fine-plugin-com.fanruan.plugin.data.agent.zip"
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-md border border-border/70 bg-muted/25 px-3 py-2">
              <div className="text-xs">
                <div className="font-medium">
                  <T>Verify FineBI ↔ FineAI callback after restart</T>
                </div>
                <div className="text-muted-foreground">
                  <T>
                    Calls <code>/dora/config/finebi/address/test</code> against{" "}
                    <Var>
                      {props.environment.docker.doraCallbackAddress ||
                        "http://finebi:8080/webroot/decision"}
                    </Var>{" "}
                    to confirm plugin and FineAI version match.
                  </T>
                </div>
              </div>
              <Switch
                checked={verifyCallback}
                onCheckedChange={(v) => setVerifyCallback(Boolean(v))}
              />
            </div>

            {result ? (
              <div className="space-y-2 rounded-md border border-border/70 bg-muted/25 p-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge size="sm" variant={result.ok ? "success" : "error"}>
                    {result.ok ? <T>Upgrade Succeeded</T> : <T>Upgrade Failed</T>}
                  </Badge>
                  {result.versionMatched !== null ? (
                    <Badge size="sm" variant={result.versionMatched ? "success" : "warning"}>
                      {result.versionMatched ? (
                        <T>Callback Version Matched</T>
                      ) : (
                        <T>Callback Version Mismatch</T>
                      )}
                    </Badge>
                  ) : null}
                  {result.pluginVersion || result.fineAiVersion ? (
                    <span className="font-mono text-2xs text-muted-foreground">
                      plugin: {result.pluginVersion ?? "-"} / fine_ai: {result.fineAiVersion ?? "-"}
                    </span>
                  ) : null}
                </div>
                {result.backupComposePath ? (
                  <div className="text-2xs text-muted-foreground">
                    <T>
                      Compose backup: <Var>{result.backupComposePath}</Var>
                    </T>
                  </div>
                ) : null}
                {result.errorMessage ? (
                  <div className="text-destructive">{result.errorMessage}</div>
                ) : null}
                <ul className="space-y-1 text-2xs text-muted-foreground">
                  {result.steps.map((step) => (
                    <li key={step} className="flex items-start gap-1.5">
                      <CheckCircle2Icon className="mt-0.5 size-3 shrink-0 text-primary" />
                      <span>{step}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </DialogPanel>

        <DialogFooter>
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            <T>Close</T>
          </Button>
          <Button onClick={() => void handleRun()} disabled={running || !canSubmit}>
            <BotIcon className="size-4" />
            {running ? <T>Upgrading Dora…</T> : <T>Start Dora Upgrade</T>}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
