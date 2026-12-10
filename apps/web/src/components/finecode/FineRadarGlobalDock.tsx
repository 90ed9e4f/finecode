import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  useRef,
  useState,
} from "react";

import { usePrimaryEnvironmentId } from "~/state/environments";
import { FineRadarRightPanel } from "./FineRadarRightPanel";
import {
  closeRadarPanel,
  getRadarDockWidthCss,
  setRadarDockWidth,
  toggleRadarPanelMaximized,
  useRadarDockState,
} from "./finecodeBus";

const DEFAULT_DOCK_WIDTH = 520;
const MIN_DOCK_WIDTH = 360;
const MIN_MAIN_CONTENT_WIDTH = 360;
const HIDDEN_DOCK_OFFSET = -100_000;

function clampDockWidth(width: number): number {
  const maxWidth =
    typeof window !== "undefined"
      ? Math.max(MIN_DOCK_WIDTH, window.innerWidth - MIN_MAIN_CONTENT_WIDTH)
      : 1200;
  return Math.max(MIN_DOCK_WIDTH, Math.min(Math.round(width), maxWidth));
}

export function FineRadarGlobalDock({ hidden = false }: { readonly hidden?: boolean }) {
  const dock = useRadarDockState();
  const primaryEnvId = usePrimaryEnvironmentId();
  const [resizing, setResizing] = useState(false);
  const dragStartRef = useRef<{ readonly clientX: number; readonly startWidth: number } | null>(
    null,
  );

  // Lazy-mount on first open; once mounted, keep alive forever across thread switches and close/reopen.
  if (!dock.mounted) return null;

  const visible = dock.open && !hidden;
  const maximized = visible && dock.maximized;
  const width = clampDockWidth(dock.width);
  const widthCss = getRadarDockWidthCss(dock.width);

  const handleResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (maximized) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStartRef.current = { clientX: event.clientX, startWidth: width };
    setResizing(true);
  };

  const handleResizePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStartRef.current;
    if (!drag) return;
    const delta = drag.clientX - event.clientX;
    setRadarDockWidth(clampDockWidth(drag.startWidth + delta), false);
  };

  const finishResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const drag = dragStartRef.current;
    const finalWidth = clampDockWidth(drag.startWidth + (drag.clientX - event.clientX));
    dragStartRef.current = null;
    setResizing(false);
    setRadarDockWidth(finalWidth, true);
  };

  const resetWidth = () => {
    setRadarDockWidth(clampDockWidth(DEFAULT_DOCK_WIDTH), true);
  };

  // Park off-screen with visibility:visible when closed so Electron macOS webviews neither blank nor intercept clicks/drag regions.
  const containerStyle: CSSProperties = maximized
    ? {
        position: "fixed",
        inset: 0,
        width: "100vw",
        height: "100dvh",
        zIndex: 60,
        visibility: "visible",
        pointerEvents: "auto",
      }
    : visible
      ? {
          position: "relative",
          width: widthCss,
          height: "100dvh",
          flexShrink: 0,
          zIndex: 20,
          visibility: "visible",
          pointerEvents: "auto",
        }
      : {
          position: "fixed",
          left: HIDDEN_DOCK_OFFSET,
          top: HIDDEN_DOCK_OFFSET,
          width: widthCss,
          height: "100dvh",
          zIndex: -1,
          visibility: "visible",
          pointerEvents: "none",
        };

  return (
    <aside
      style={containerStyle}
      aria-hidden={!visible}
      className="flex min-h-0 flex-col border-l border-border bg-background"
    >
      {visible && !maximized ? (
        <div
          role="separator"
          aria-orientation="vertical"
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={finishResize}
          onPointerCancel={finishResize}
          onDoubleClick={resetWidth}
          className="absolute inset-y-0 left-0 z-30 w-1.5 cursor-col-resize transition-colors hover:bg-primary/25"
        />
      ) : null}

      {/* Prevent embedded webviews from swallowing pointer events during resize drags. */}
      {resizing ? <div className="fixed inset-0 z-70 cursor-col-resize" /> : null}

      <div className="min-h-0 flex-1 overflow-hidden">
        <FineRadarRightPanel
          environmentId={primaryEnvId}
          maximized={maximized}
          onToggleMaximized={toggleRadarPanelMaximized}
          onClose={closeRadarPanel}
        />
      </div>
    </aside>
  );
}
