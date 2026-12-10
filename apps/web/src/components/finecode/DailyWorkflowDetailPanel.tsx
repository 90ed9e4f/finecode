import type {
  EnvironmentId,
  FineDailyWorkflowDetailResult,
  FineDailyWorkflowSourceKind,
  FineDailyWorkflowStatus,
  FineDailyWorkflowSummary,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  Code2Icon,
  ExternalLinkIcon,
  FileCode2Icon,
  FileTextIcon,
  GitBranchIcon,
  Maximize2Icon,
  NetworkIcon,
  ServerIcon,
  WrenchIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "lucide-react";
import { useState } from "react";

import ChatMarkdown from "../ChatMarkdown";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";

export type DailyWorkflowDetailTab = "flowchart" | "doc" | "meta";

interface DailyWorkflowDetailPanelProps {
  readonly environmentId: EnvironmentId;
  readonly workflow: FineDailyWorkflowSummary;
  readonly detail: FineDailyWorkflowDetailResult | null;
  readonly detailLoading: boolean;
  readonly activeTab: DailyWorkflowDetailTab;
  readonly onTabChange: (tab: DailyWorkflowDetailTab) => void;
  readonly onOpenPath: (path: string) => void;
  readonly repoRootPath: string | null;
}

export function dailyWorkflowStatusVariant(
  status: FineDailyWorkflowStatus,
): "success" | "info" | "warning" | "secondary" {
  switch (status) {
    case "implemented":
      return "success";
    case "self-iterating":
      return "success";
    case "designed":
      return "info";
    case "draft":
      return "warning";
  }
}

export function DailyWorkflowStatusLabel({ status }: { readonly status: FineDailyWorkflowStatus }) {
  switch (status) {
    case "implemented":
      return <T>Implemented</T>;
    case "self-iterating":
      return <T>Self-iterating</T>;
    case "designed":
      return <T>Designed</T>;
    case "draft":
      return <T>Draft</T>;
  }
}

function DailyWorkflowSourceLabel({
  sourceKind,
}: {
  readonly sourceKind: FineDailyWorkflowSourceKind;
}) {
  switch (sourceKind) {
    case "env":
      return <T>Custom directory</T>;
    case "user":
      return <T>User directory</T>;
    case "workspace":
      return <T>Workspace</T>;
    case "bundled":
      return <T>Built-in</T>;
  }
}

function resolveModuleOpenPath(repoRootPath: string | null, modulePath: string): string | null {
  if (!repoRootPath) return null;
  const trimmedRoot = repoRootPath.replace(/\/+$/, "");
  const trimmedModule = modulePath.replace(/^\/+/, "");
  if (!trimmedRoot || !trimmedModule) return null;
  return `${trimmedRoot}/${trimmedModule}`;
}

function formatFileSize(sizeBytes: number): string {
  if (sizeBytes >= 1024) {
    return `${(sizeBytes / 1024).toFixed(1)} KB`;
  }
  return `${sizeBytes} B`;
}

const ZOOM_STEPS = [75, 100, 125, 150, 175, 200] as const;

export function DailyWorkflowDetailPanel({
  environmentId,
  workflow,
  detail,
  detailLoading,
  activeTab,
  onTabChange,
  onOpenPath,
  repoRootPath,
}: DailyWorkflowDetailPanelProps) {
  const gt = useGT();
  const [zoomMode, setZoomMode] = useState<"fit" | number>("fit");
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const [rawDocMode, setRawDocMode] = useState(false);

  const svgDataUrl = detail?.flowchartSvg
    ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(detail.flowchartSvg)}`
    : null;

  const effectiveTab: DailyWorkflowDetailTab =
    activeTab === "flowchart" && !workflow.hasFlowchart ? "doc" : activeTab;

  const currentZoomPercent = zoomMode === "fit" ? 100 : zoomMode;

  const handleZoomOut = () => {
    if (zoomMode === "fit") {
      setZoomMode(75);
      return;
    }
    const lower = [...ZOOM_STEPS].reverse().find((step) => step < zoomMode);
    setZoomMode(lower ?? ZOOM_STEPS[0]);
  };

  const handleZoomIn = () => {
    if (zoomMode === "fit") {
      setZoomMode(125);
      return;
    }
    const higher = ZOOM_STEPS.find((step) => step > zoomMode);
    setZoomMode(higher ?? ZOOM_STEPS[5]);
  };

  const tabClass = (selected: boolean) =>
    `inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition-colors ${
      selected
        ? "border-primary text-foreground"
        : "border-transparent text-muted-foreground hover:text-foreground"
    }`;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <div className="shrink-0 space-y-3 border-b border-border px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              {workflow.order ? (
                <span className="inline-flex h-5 min-w-6 items-center justify-center rounded bg-muted px-1.5 font-mono text-2xs font-semibold text-muted-foreground">
                  {workflow.order}
                </span>
              ) : null}
              <h2 className="truncate text-base font-semibold text-foreground">{workflow.name}</h2>
              <Badge size="sm" variant={dailyWorkflowStatusVariant(workflow.status)}>
                <DailyWorkflowStatusLabel status={workflow.status} />
              </Badge>
              {workflow.version !== null ? (
                <Badge size="sm" variant="outline">
                  {`v${workflow.version}`}
                </Badge>
              ) : null}
              {workflow.category ? (
                <Badge size="sm" variant="secondary">
                  {workflow.category}
                </Badge>
              ) : null}
              <Badge size="sm" variant="outline">
                <DailyWorkflowSourceLabel sourceKind={workflow.sourceKind} />
              </Badge>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-2xs text-foreground">
                {workflow.id}
              </code>
              {workflow.baseBranch ? (
                <span className="inline-flex items-center gap-1 font-mono text-2xs">
                  <GitBranchIcon className="size-3" />
                  {workflow.baseBranch}
                </span>
              ) : null}
              {workflow.deployTarget ? (
                <span className="inline-flex items-center gap-1 font-mono text-2xs">
                  <ServerIcon className="size-3" />
                  {workflow.deployTarget}
                </span>
              ) : null}
            </div>
            {workflow.summary ? (
              <p className="max-w-3xl text-xs leading-relaxed text-muted-foreground">
                {workflow.summary}
              </p>
            ) : null}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <Button
              onClick={() => onOpenPath(workflow.workflowFilePath)}
              size="xs"
              variant="outline"
            >
              <ExternalLinkIcon className="size-3.5" />
              <span>
                <T>Open workflow.md</T>
              </span>
            </Button>
            {workflow.flowchartFilePath ? (
              <Button
                onClick={() => {
                  if (workflow.flowchartFilePath) {
                    onOpenPath(workflow.flowchartFilePath);
                  }
                }}
                size="xs"
                variant="outline"
              >
                <FileCode2Icon className="size-3.5" />
                <span>
                  <T>Open SVG</T>
                </span>
              </Button>
            ) : null}
          </div>
        </div>

        {workflow.triggers.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-2xs font-medium text-muted-foreground">
              <T>Triggers:</T>
            </span>
            {workflow.triggers.map((trigger) => (
              <code
                className="rounded border border-border bg-muted/50 px-1.5 py-0.5 font-mono text-2xs text-foreground"
                key={trigger}
              >
                {trigger}
              </code>
            ))}
          </div>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-5">
        <div className="flex items-center gap-1" role="tablist">
          {workflow.hasFlowchart ? (
            <button
              aria-selected={effectiveTab === "flowchart"}
              className={tabClass(effectiveTab === "flowchart")}
              onClick={() => onTabChange("flowchart")}
              role="tab"
              type="button"
            >
              <NetworkIcon className="size-3.5" />
              <span>
                <T>Flowchart</T>
              </span>
            </button>
          ) : null}
          <button
            aria-selected={effectiveTab === "doc"}
            className={tabClass(effectiveTab === "doc")}
            onClick={() => onTabChange("doc")}
            role="tab"
            type="button"
          >
            <FileTextIcon className="size-3.5" />
            <span>
              <T>Documentation</T>
            </span>
          </button>
          <button
            aria-selected={effectiveTab === "meta"}
            className={tabClass(effectiveTab === "meta")}
            onClick={() => onTabChange("meta")}
            role="tab"
            type="button"
          >
            <WrenchIcon className="size-3.5" />
            <span>
              <T>Modules & metadata</T>
            </span>
            <Badge size="sm" variant="secondary">
              {workflow.modules.length + workflow.mcpTools.length}
            </Badge>
          </button>
        </div>

        {effectiveTab === "flowchart" && svgDataUrl ? (
          <div className="flex items-center gap-1 py-1.5">
            <Button
              aria-label={gt`Zoom out`}
              onClick={handleZoomOut}
              size="icon-xs"
              variant="ghost"
            >
              <ZoomOutIcon className="size-3.5" />
            </Button>
            <Button
              onClick={() => setZoomMode("fit")}
              size="xs"
              variant={zoomMode === "fit" ? "secondary" : "ghost"}
            >
              <T>Fit</T>
            </Button>
            <Button
              onClick={() => setZoomMode(100)}
              size="xs"
              variant={zoomMode === 100 ? "secondary" : "ghost"}
            >
              {"100%"}
            </Button>
            <Button aria-label={gt`Zoom in`} onClick={handleZoomIn} size="icon-xs" variant="ghost">
              <ZoomInIcon className="size-3.5" />
            </Button>
            {zoomMode !== "fit" && zoomMode !== 100 ? (
              <span className="min-w-10 text-center font-mono text-2xs text-muted-foreground">
                {`${currentZoomPercent}%`}
              </span>
            ) : null}
            <Button
              aria-label={gt`View full-screen flowchart`}
              onClick={() => setFullscreenOpen(true)}
              size="xs"
              variant="outline"
            >
              <Maximize2Icon className="size-3" />
              <span>
                <T>Expand</T>
              </span>
            </Button>
          </div>
        ) : null}

        {effectiveTab === "doc" && detail ? (
          <div className="flex items-center gap-1 py-1.5">
            <Button
              onClick={() => setRawDocMode(false)}
              size="xs"
              variant={!rawDocMode ? "secondary" : "ghost"}
            >
              <T>Rendered</T>
            </Button>
            <Button
              onClick={() => setRawDocMode(true)}
              size="xs"
              variant={rawDocMode ? "secondary" : "ghost"}
            >
              <Code2Icon className="size-3" />
              <span>
                <T>Raw</T>
              </span>
            </Button>
          </div>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both p-5">
        {detailLoading && !detail ? (
          <div className="flex h-48 items-center justify-center text-xs text-muted-foreground">
            <T>Loading workflow details...</T>
          </div>
        ) : effectiveTab === "flowchart" ? (
          svgDataUrl ? (
            <div className="space-y-3">
              <div className="overflow-auto scrollbar-gutter-both rounded-xl border border-border bg-zinc-25 p-3 shadow-xs">
                <img
                  alt={workflow.name}
                  className={
                    zoomMode === "fit"
                      ? "mx-auto block h-auto max-h-[calc(100dvh-260px)] w-full object-contain"
                      : "mx-auto block h-auto max-w-none"
                  }
                  src={svgDataUrl}
                  style={zoomMode === "fit" ? undefined : { width: `${zoomMode}%` }}
                />
              </div>
              {detail?.flowchartDesc ? (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {detail.flowchartDesc}
                </p>
              ) : null}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-border py-12 text-center text-xs text-muted-foreground">
              <T>No flowchart.svg found for this workflow.</T>
            </div>
          )
        ) : effectiveTab === "doc" ? (
          detail ? (
            rawDocMode ? (
              <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-muted/30 p-4 font-mono text-xs leading-relaxed text-foreground">
                {detail.rawMarkdown}
              </pre>
            ) : (
              <div className="mx-auto max-w-4xl rounded-xl border border-border bg-card p-6">
                <ChatMarkdown
                  cwd={workflow.dirPath}
                  environmentId={environmentId}
                  imageBaseDir={workflow.dirPath}
                  text={detail.markdown}
                />
              </div>
            )
          ) : (
            <div className="rounded-lg border border-dashed border-border py-12 text-center text-xs text-muted-foreground">
              <T>Could not load workflow documentation.</T>
            </div>
          )
        ) : (
          <div className="mx-auto max-w-4xl space-y-4">
            <section className="rounded-lg border border-border bg-card p-4">
              <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <T>FineCode modules</T>
              </h3>
              {workflow.modules.length > 0 ? (
                <div className="divide-y divide-border rounded-md border border-border">
                  {workflow.modules.map((modulePath) => {
                    const resolved = resolveModuleOpenPath(repoRootPath, modulePath);
                    return (
                      <div
                        className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                        key={modulePath}
                      >
                        <code className="truncate font-mono text-foreground">{modulePath}</code>
                        {resolved ? (
                          <Button onClick={() => onOpenPath(resolved)} size="xs" variant="ghost">
                            <ExternalLinkIcon className="size-3" />
                            <span>
                              <T>Open</T>
                            </span>
                          </Button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  <T>No modules mapped yet.</T>
                </p>
              )}
            </section>

            <section className="rounded-lg border border-border bg-card p-4">
              <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <T>MCP tools</T>
              </h3>
              {workflow.mcpTools.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {workflow.mcpTools.map((toolName) => (
                    <code
                      className="rounded border border-border bg-muted/50 px-2 py-1 font-mono text-xs text-foreground"
                      key={toolName}
                    >
                      {toolName}
                    </code>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  <T>No MCP tools declared yet.</T>
                </p>
              )}
            </section>

            {workflow.extraMeta.length > 0 ? (
              <section className="rounded-lg border border-border bg-card p-4">
                <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <T>Configuration metadata</T>
                </h3>
                <div className="divide-y divide-border rounded-md border border-border">
                  {workflow.extraMeta.map((entry) => (
                    <div
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                      key={entry.key}
                    >
                      <code className="font-mono text-muted-foreground">{entry.key}</code>
                      <code className="break-all font-mono text-foreground">{entry.value}</code>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            <section className="rounded-lg border border-border bg-card p-4">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <T>Directory files</T>
                </h3>
                <span className="truncate font-mono text-2xs text-muted-foreground">
                  {workflow.dirPath}
                </span>
              </div>
              {detail && detail.files.length > 0 ? (
                <div className="divide-y divide-border rounded-md border border-border">
                  {detail.files.map((file) => (
                    <div
                      className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                      key={file.relativePath}
                    >
                      <span className="truncate font-mono text-foreground">
                        {file.relativePath}
                      </span>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="font-mono text-2xs text-muted-foreground">
                          <Var>{formatFileSize(file.sizeBytes)}</Var>
                        </span>
                        <Button
                          onClick={() => onOpenPath(file.absolutePath)}
                          size="xs"
                          variant="ghost"
                        >
                          <ExternalLinkIcon className="size-3" />
                          <span>
                            <T>Open</T>
                          </span>
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  <T>No files listed.</T>
                </p>
              )}
            </section>
          </div>
        )}
      </div>

      <Dialog onOpenChange={setFullscreenOpen} open={fullscreenOpen}>
        <DialogPopup className="max-w-[92vw]">
          <DialogHeader>
            <DialogTitle>{workflow.name}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            {svgDataUrl ? (
              <div className="overflow-auto scrollbar-gutter-both rounded-lg border border-border bg-zinc-25 p-3">
                <img alt={workflow.name} className="mx-auto block h-auto w-full" src={svgDataUrl} />
              </div>
            ) : null}
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </div>
  );
}
