import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  AuthOrchestrationOperateScope,
  type FinePluginPersistenceKind,
  type FinePluginProductKind,
  type FinePluginTemplateKind,
  type FineToolchainDoctorResult,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { CheckCircle2Icon, PackagePlusIcon, TriangleAlertIcon } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";

import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { useEnvironmentScope, usePreparedConnection } from "~/state/session";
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
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { closeNewPluginWizard, useNewPluginWizardState } from "./finecodeBus";
import { callScaffoldPlugin, callToolchainDoctor } from "./finecodeClient";

const PRODUCT_OPTIONS: ReadonlyArray<{
  readonly id: FinePluginProductKind;
  readonly label: string;
}> = [
  { id: "finebi-7.0", label: msg("FineBI 7.0") },
  { id: "finereport-11.0", label: msg("FineReport 11.0") },
  { id: "fdl-5.0", label: msg("FineDataLink 5.0") },
];

const TEMPLATE_OPTIONS: ReadonlyArray<{
  readonly id: FinePluginTemplateKind;
  readonly label: string;
  readonly description: string;
}> = [
  {
    id: "bi-fullstack",
    label: msg("FineBI Fullstack Plugin"),
    description: msg("Java Controller + WebResourceProvider + FineUI web-code monorepo"),
  },
  {
    id: "bi-chart",
    label: msg("FineBI Custom Component / Chart"),
    description: msg("CustomComponentProvider + config.json + dashboard widget"),
  },
  {
    id: "bi-open-api",
    label: msg("FineBI Open Client API Plugin"),
    description: msg("OpenClientAPIProvider + Loader + Caller endpoint scaffold"),
  },
  {
    id: "backend-spi",
    label: msg("Backend SPI Extension Plugin"),
    description: msg("Pure Java SPI extension + lifecycle monitor + Gradle zip packaging"),
  },
];

function deriveJavaPackage(product: FinePluginProductKind, moduleName: string): string {
  const rootPkg = product === "finebi-7.0" ? "com.finebi.plugin" : "com.fr.plugin";
  const cleaned = moduleName
    .trim()
    .replace(/^plugin[-_]?/i, "")
    .split(/[^a-zA-Z0-9]+/g)
    .filter((seg) => seg.length > 0)
    .map((seg) => seg.toLowerCase())
    .join(".");
  return cleaned.length > 0 ? `${rootPkg}.${cleaned}` : `${rootPkg}.custom`;
}

export function NewPluginWizardDialog() {
  const wizardState = useNewPluginWizardState();
  const primaryEnvId = usePrimaryEnvironmentId();
  const targetEnvId = wizardState.environmentId ?? primaryEnvId;
  const prepared = Option.getOrNull(usePreparedConnection(targetEnvId));
  const canOperate = useEnvironmentScope(targetEnvId, AuthOrchestrationOperateScope);
  const handleNewThread = useNewThreadHandler();
  const gt = useGT();
  const messages = useMessages();

  const [doctor, setDoctor] = useState<FineToolchainDoctorResult | null>(null);
  const [product, setProduct] = useState<FinePluginProductKind>("finebi-7.0");
  const [template, setTemplate] = useState<FinePluginTemplateKind>("bi-fullstack");
  const [displayName, setDisplayName] = useState("");
  const [moduleName, setModuleName] = useState("plugin-bi-custom-feature");
  const [customPackage, setCustomPackage] = useState<string | null>(null);
  const [customPluginId, setCustomPluginId] = useState<string | null>(null);
  const [parentDirectory, setParentDirectory] = useState("");
  const [includeConfigClass, setIncludeConfigClass] = useState(true);
  const [includePersistence, setIncludePersistence] = useState<FinePluginPersistenceKind>("none");
  const [includeLocale, setIncludeLocale] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const derivedPackage = deriveJavaPackage(product, moduleName);
  const effectivePackage = customPackage ?? derivedPackage;
  const effectivePluginId = customPluginId ?? effectivePackage;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Probe local JDK/Gradle/Git toolchain when the wizard dialog opens.
  useEffect(() => {
    if (!wizardState.open || !prepared) return;
    let cancelled = false;
    void callToolchainDoctor(prepared).then((outcome) => {
      if (cancelled || !outcome.ok) return;
      setDoctor(outcome.value);
      setParentDirectory((prev) =>
        prev.trim().length > 0 ? prev : (outcome.value.defaultProjectsRoot ?? ""),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [wizardState.open, prepared]);

  const submitForm = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!prepared || !targetEnvId || !canOperate || submitting) return;
    const trimmedDisplay = displayName.trim() || moduleName.trim();
    if (!trimmedDisplay || !moduleName.trim()) {
      setErrorText(gt("Please enter a plugin name and module folder name."));
      return;
    }

    setSubmitting(true);
    setErrorText(null);
    const outcome = await callScaffoldPlugin(prepared, {
      product,
      template,
      displayName: trimmedDisplay,
      moduleName: moduleName.trim(),
      pluginId: effectivePluginId.trim(),
      javaPackage: effectivePackage.trim(),
      ...(parentDirectory.trim().length > 0 ? { parentDirectory: parentDirectory.trim() } : {}),
      includeConfigClass,
      includePersistence,
      includeLocale,
    });
    setSubmitting(false);

    if (!outcome.ok) {
      setErrorText(outcome.error);
      return;
    }

    toastManager.add({
      type: "success",
      title: gt("FanRuan plugin scaffold created"),
      description: outcome.value.workspaceRoot,
    });
    closeNewPluginWizard();
    void handleNewThread(scopeProjectRef(targetEnvId, outcome.value.projectId));
  };

  const selectedTemplateMeta =
    TEMPLATE_OPTIONS.find((item) => item.id === template) ?? TEMPLATE_OPTIONS[0]!;

  return (
    <Dialog
      open={wizardState.open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) closeNewPluginWizard();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <span className="inline-flex items-center gap-2">
              <PackagePlusIcon className="size-5 text-primary" />
              <T>New FanRuan Plugin Project</T>
            </span>
          </DialogTitle>
          <DialogDescription>
            <T>
              Generate a compilable plugin scaffold pre-wired with FineCode verification gates,
              scoped rules, and host hot-deploy configuration.
            </T>
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(event) => void submitForm(event)}>
          <DialogPanel>
            {doctor ? (
              <div className="rounded-md border border-border/70 bg-muted/30 p-3">
                <div className="mb-2 text-muted-foreground text-xs font-medium">
                  <T>Toolchain check</T>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {doctor.items.map((item) => (
                    <Badge
                      key={item.name}
                      size="sm"
                      variant={item.available ? "success" : "warning"}
                    >
                      {item.available ? (
                        <CheckCircle2Icon className="size-3" />
                      ) : (
                        <TriangleAlertIcon className="size-3" />
                      )}
                      <span>{item.name}</span>
                    </Badge>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label>
                  <T>Target product</T>
                </Label>
                <Select
                  value={product}
                  onValueChange={(val) => {
                    if (val) setProduct(val);
                  }}
                >
                  <SelectTrigger>
                    <SelectValue>
                      {(val: FinePluginProductKind) => {
                        const found = PRODUCT_OPTIONS.find((opt) => opt.id === val);
                        return found ? messages(found.label) : val;
                      }}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {PRODUCT_OPTIONS.map((opt) => (
                      <SelectItem key={opt.id} value={opt.id}>
                        {messages(opt.label)}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>

              <div className="flex flex-col gap-1.5">
                <Label>
                  <T>Scaffold template</T>
                </Label>
                <Select
                  value={template}
                  onValueChange={(val) => {
                    if (val) setTemplate(val);
                  }}
                >
                  <SelectTrigger>
                    <SelectValue>
                      {(val: FinePluginTemplateKind) => {
                        const found = TEMPLATE_OPTIONS.find((opt) => opt.id === val);
                        return found ? messages(found.label) : val;
                      }}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {TEMPLATE_OPTIONS.map((opt) => (
                      <SelectItem key={opt.id} value={opt.id}>
                        {messages(opt.label)}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            </div>

            <div className="text-muted-foreground text-xs">
              {messages(selectedTemplateMeta.description)}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label>
                  <T>Display name</T>
                </Label>
                <Input
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder={gt("e.g. Metric Tree Extension")}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <Label>
                  <T>Module folder name</T>
                </Label>
                <Input
                  value={moduleName}
                  onChange={(e) => setModuleName(e.target.value)}
                  placeholder="plugin-bi-metric-card"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label>
                  <T>Java package</T>
                </Label>
                <Input
                  value={effectivePackage}
                  onChange={(e) => setCustomPackage(e.target.value)}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <Label>
                  <T>Plugin ID (plugin.xml)</T>
                </Label>
                <Input
                  value={effectivePluginId}
                  onChange={(e) => setCustomPluginId(e.target.value)}
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label>
                <T>Parent directory</T>
              </Label>
              <Input
                value={parentDirectory}
                onChange={(e) => setParentDirectory(e.target.value)}
                placeholder="/Users/you/Developer/work"
              />
              {parentDirectory.trim().length > 0 && moduleName.trim().length > 0 ? (
                <span className="truncate text-muted-foreground text-xs">
                  <T>
                    Target path:{" "}
                    <Var>
                      {`${parentDirectory.trim().replace(/\/+$/, "")}/${moduleName.trim()}`}
                    </Var>
                  </T>
                </span>
              ) : null}
            </div>

            <div className="space-y-2.5 rounded-md border border-border/70 p-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm">
                  <T>Generate DefaultConfiguration settings class</T>
                </span>
                <Switch checked={includeConfigClass} onCheckedChange={setIncludeConfigClass} />
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm">
                  <T>Generate LocaleFinder & i18n resource bundle</T>
                </span>
                <Switch checked={includeLocale} onCheckedChange={setIncludeLocale} />
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm">
                  <T>Generate DBAccessProvider (finedb entity persistence)</T>
                </span>
                <Switch
                  checked={includePersistence !== "none"}
                  onCheckedChange={(checked) => setIncludePersistence(checked ? "finedb" : "none")}
                />
              </div>
            </div>

            {errorText ? (
              <div className="rounded-md bg-destructive/10 px-3 py-2 text-destructive text-xs">
                {errorText}
              </div>
            ) : null}
          </DialogPanel>

          <DialogFooter>
            <Button variant="outline" type="button" onClick={() => closeNewPluginWizard()}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={submitting || !canOperate || !prepared}>
              {submitting ? <T>Creating scaffold…</T> : <T>Create plugin project</T>}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
