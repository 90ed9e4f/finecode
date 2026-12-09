import { FineJiraRightPanel, type FineJiraRightPanelProps } from "./FineJiraRightPanel";

export type FineFeatureDevRightPanelProps = Omit<FineJiraRightPanelProps, "mode">;

export function FineFeatureDevRightPanel(props: FineFeatureDevRightPanelProps) {
  return <FineJiraRightPanel {...props} mode="feature" />;
}
