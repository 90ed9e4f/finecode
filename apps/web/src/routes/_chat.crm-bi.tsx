import { createFileRoute } from "@tanstack/react-router";

import { CrmBiConnectorPage } from "../components/finecode/CrmBiConnectorPage";

export const Route = createFileRoute("/_chat/crm-bi")({
  component: CrmBiConnectorPage,
});
