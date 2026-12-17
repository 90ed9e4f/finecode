import { createFileRoute } from "@tanstack/react-router";

import {
  DailyWorkflowsPage,
  type DailyWorkflowsPageSearch,
} from "../components/finecode/DailyWorkflowsPage";

export const Route = createFileRoute("/_chat/daily-workflows")({
  validateSearch: (raw: Record<string, unknown>): DailyWorkflowsPageSearch => ({
    ...(raw.view === "catalog" || raw.view === "self-iteration" ? { view: raw.view } : {}),
    ...(typeof raw.id === "string" && raw.id.trim() ? { id: raw.id.trim() } : {}),
    ...(raw.tab === "flowchart" || raw.tab === "doc" || raw.tab === "meta" ? { tab: raw.tab } : {}),
  }),
  component: DailyWorkflowsPage,
});
