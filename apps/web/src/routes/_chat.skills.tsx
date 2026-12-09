import { createFileRoute } from "@tanstack/react-router";

import { SkillsPage, type SkillsPageSearch } from "../components/finecode/SkillsPage";

export const Route = createFileRoute("/_chat/skills")({
  validateSearch: (raw: Record<string, unknown>): SkillsPageSearch => ({
    ...(raw.view === "doctor" || raw.view === "skills" ? { view: raw.view } : {}),
    ...(raw.adopt === true || raw.adopt === "true" ? { adopt: true } : {}),
  }),
  component: SkillsPage,
});
